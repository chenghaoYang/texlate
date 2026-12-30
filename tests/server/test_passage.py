"""引文定位：在版面里找到引文，框出看得懂的一块，标出来，并先鉴权再碰文件。"""

from __future__ import annotations

import shutil
from functools import partial
from http import HTTPStatus
from pathlib import Path
from typing import TYPE_CHECKING
from unittest.mock import Mock

import pytest
from conftest import force_status, mk_task_row, reg_artifact, store_call
from dual_kit import write_dual
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from reading_kit import publish_paper

from texlate.server import passage
from texlate.server.reading import limits

if TYPE_CHECKING:
    from collections.abc import Callable

PDF = Path("paper.pdf")
type Row = tuple[float, list[tuple[float, str]]]


def _sheet(*rows: Row, size: float = 10) -> str:
    """按「行顶高度，各词左缘与文字」排出一页的词坐标，每个字宽 5 点。"""
    words = "".join(
        f'<word xMin="{x}" yMin="{y}" xMax="{x + 5 * len(text)}" yMax="{y + size}">'
        f"{text}</word>"
        for y, row in rows
        for x, text in row
    )
    return f'<doc><page width="600" height="800">{words}</page></doc>'


@pytest.fixture
def layout(monkeypatch: pytest.MonkeyPatch) -> Callable[..., None]:
    def use(*rows: Row, extra: str = "") -> None:
        text = _sheet(*rows).replace("</page>", f"{extra}</page>")
        run = Mock(return_value=(0, text, 0.0, False))
        monkeypatch.setattr(passage, "find_tool", lambda name: name)
        monkeypatch.setattr(passage, "run_process", run)

    return use


PROSE = [(x, "words" * 4) for x in range(60, 540, 110)]


def _prose(top: float) -> Row:
    return top, PROSE


def test_quote_is_found_across_lines_regardless_of_spacing(
    layout: Callable[..., None],
) -> None:
    layout(
        _prose(100),
        (120, [(60, "accuracy"), (400, "reaches"), (450, "91.3%")]),
        (134, [(60, "on"), (80, "all"), (100, "tasks")]),
    )
    found = passage.locate(PDF, 3, "reaches 91.3 %  on all")
    assert found
    assert [tuple(line) for line in found.lines] == [
        (400, 120, 475, 130),
        (60, 134, 95, 144),
    ]


def test_superscripts_stay_in_their_line(layout: Callable[..., None]) -> None:
    raised = (
        '<word xMin="106" yMin="119" xMax="112" yMax="124">th</word>'
        '<word xMin="116" yMin="120" xMax="146" yMax="130">blocks</word>'
    )
    layout((120, [(60, "after"), (90, "the"), (101, "4")]), extra=raised)
    found = passage.locate(PDF, 1, "the 4th blocks")
    assert found
    assert found.lines == [(90, 119, 146, 130)]


def test_a_table_row_is_found_without_its_overlong_cell(
    layout: Callable[..., None],
) -> None:
    layout(
        (100, [(60, "Banking77"), (110, "77"), (150, "Think"), (300, "0.700")]),
        (120, [(60, "Emotion"), (110, "6"), (150, "Can"), (300, "0.428")]),
    )
    found = passage.locate(PDF, 8, "Banking77  77  0.700")
    assert found
    assert found.lines == [(60, 100, 325, 110)]
    # 不能从别的行里凑
    assert passage.locate(PDF, 8, "Banking77  77  0.428") is None


def test_missing_quote_and_missing_text_layer_are_not_found(
    layout: Callable[..., None],
) -> None:
    layout(_prose(100))
    assert passage.locate(PDF, 1, "never written") is None
    assert passage.locate(PDF, 1, " \n ") is None
    layout()
    assert passage.locate(PDF, 1, "words") is None


def test_frame_keeps_a_table_row_together_with_its_header(
    layout: Callable[..., None],
) -> None:
    def cells(top: float, *texts: str) -> Row:
        return top, [(60 + 120 * i, text) for i, text in enumerate(texts)]

    layout(
        _prose(100),
        (130, [(60, "Table"), (90, "2:"), (105, "Main"), (130, "results")]),
        cells(150, "Method", "Params", "Latency", "Score"),
        *(cells(164 + 14 * i, f"Base{i}", "304M", "814", "65.3") for i in range(8)),
        cells(276, "Ours", "87M", "532", "65.7"),
        _prose(310),
        _prose(324),
        _prose(338),
    )
    found = passage.locate(PDF, 1, "Ours 87M 532 65.7")
    assert found
    # 从题注开始，表格上方的正文不要；下方只带两行
    assert (found.frame.top, found.frame.bottom) == (124, 337.5)


def test_frame_covers_only_the_column_of_the_quote(
    layout: Callable[..., None],
) -> None:
    left, right = [(60, "left" * 11)], [(320, "right" * 9)]
    layout(*((100 + 14 * i, left + right) for i in range(12)))
    found = passage.locate(PDF, 1, "right" * 9)
    assert found
    assert (found.frame.left, found.frame.right) == (300, 551)


# ---------- 接口 ----------


def _task(client: TestClient, blob: bytes = b"%PDF-1.4 fake") -> str:
    store = client.app.state.store
    new = partial(mk_task_row, store, kind="upload_pdf", title="Example")
    tid = store_call(client, new)["id"]
    store_call(client, partial(store.tasks.update_fields, tid, published_rev=1))
    force_status(client, tid, "done")
    reg_artifact(client, tid, "en_pdf", "builds/rev-1/en.pdf", blob)
    return tid


def test_position_is_given_as_a_share_of_the_page(
    client: TestClient, layout: Callable[..., None]
) -> None:
    layout((200, [(60, "exact"), (90, "quote")]))
    url = f"/api/task/{_task(client)}/passage"
    found = client.get(url, params={"page": 2, "quote": "exact quote"})
    line = {"left": 0.1, "top": 0.25, "width": 55 / 600, "height": 10 / 800}
    assert found.json() == {"page": 2, "lines": [line]}
    assert found.headers["cache-control"].startswith("private, max-age=")

    lost = client.get(url, params={"page": 2, "quote": "another quote"})
    assert lost.status_code == HTTPStatus.NOT_FOUND
    assert lost.headers["cache-control"] == "no-store"
    assert client.get(url, params={"page": 0, "quote": "x"}).status_code in {400, 422}


def test_context_comes_from_the_published_translation(
    client: TestClient, tmp_path: Path
) -> None:
    tid = _task(client)
    url = f"/api/task/{tid}/passage/context"
    asked = {"page": 1, "quote": "It reaches 91.3% on all tasks."}
    assert client.get(url, params=asked).status_code == HTTPStatus.NOT_FOUND

    chunk = {"en": f"{asked['quote']} More follows.", "zh": "它达到 91.3%。还有更多。"}
    dual = write_dual(tmp_path, [chunk]).read_bytes()
    reg_artifact(client, tid, "dual_json", "builds/rev-1/dual.json", dual)
    found = client.get(url, params=asked)
    assert found.json() == {
        "before": "",
        "quote": asked["quote"],
        "after": " More follows.",
        "translation": "它达到91.3%。",
    }
    assert found.headers["cache-control"].startswith("private, max-age=")
    lost = client.get(url, params=asked | {"quote": "Nothing of the kind."})
    assert lost.status_code == HTTPStatus.NOT_FOUND


TABLE = r"""\begin{table}\caption{Accuracy of both models}
\begin{tabular}{lc}Model & Accuracy\\\midrule Base & 71.5\\Ours & 82.5\\\end{tabular}
\end{table}
"""


def test_the_table_of_a_quoted_number_is_given(
    client: TestClient, layout: Callable[..., None]
) -> None:
    layout((90, [(60, "Table"), (90, "1:"), (105, "Accuracy of both models")]))
    tid = publish_paper(client, TABLE)
    url = f"/api/task/{tid}/passage/table"
    asked = {"page": 1, "quote": ["Ours 82.5", "Base 71.5"]}
    reg_artifact(client, tid, "en_pdf", "builds/rev-1/en.pdf", b"%PDF-1.4 fake")
    found = client.get(url, params=asked)
    assert found.status_code == HTTPStatus.OK
    head = [{"row": 0, "cell": 1}]
    assert found.json() == {
        "kind": "table",
        "name": None,
        "number": "1",
        "caption": {
            "seq": None,
            "en": ["Accuracy of both models"],
            "zh": ["译Accuracy of both models"],
        },
        "table": found.json()["table"],
        "gaps": [],
        "quoted": [1, 2],
        "cells": [
            {"quote": 0, "number": "82.5", "row": 2, "cell": 1, "heads": head},
            {"quote": 1, "number": "71.5", "row": 1, "cell": 1, "heads": head},
        ],
    }
    assert found.json()["table"]["head"] == 1
    assert found.json()["table"]["rows"][2]["cells"][1] == {"en": ["82.5"]}
    assert found.headers["cache-control"].startswith("private, max-age=")

    lost = client.get(url, params=asked | {"quote": "Ours reaches 82.5"})
    assert lost.status_code == HTTPStatus.NOT_FOUND
    assert client.get(url, params={"page": 1}).status_code in {400, 422}


def test_papers_without_a_readable_source_give_no_table(
    client: TestClient, layout: Callable[..., None], monkeypatch: pytest.MonkeyPatch
) -> None:
    layout((90, [(60, "Table"), (90, "1:"), (105, "Accuracy of both models")]))
    asked = {"page": 1, "quote": "Ours 82.5"}
    scan = client.get(f"/api/task/{_task(client)}/passage/table", params=asked)
    assert scan.status_code == HTTPStatus.NOT_FOUND
    tid = publish_paper(client, TABLE)
    reg_artifact(client, tid, "en_pdf", "builds/rev-1/en.pdf", b"%PDF-1.4 fake")
    monkeypatch.setattr(limits, "SECONDS", 0)
    late = client.get(f"/api/task/{tid}/passage/table", params=asked)
    assert late.status_code == HTTPStatus.NOT_FOUND


def test_access_is_checked_before_touching_files() -> None:
    # deps 上没有 store 和 task_dir，鉴权前读取文件会直接报错。
    from texlate.server.routers import passage as router  # noqa: PLC0415

    app, deps = FastAPI(), Mock(spec=["get_task"])
    deps.get_task.side_effect = HTTPException(404)
    router.register(app, deps)
    for kind in ("", "/image", "/context", "/table"):
        url = f"/api/task/other/passage{kind}"
        reply = TestClient(app).get(url, params={"page": 1, "quote": "x"})
        assert reply.status_code == HTTPStatus.NOT_FOUND


REAL = (
    b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
    b"2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
    b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R"
    b"/Resources<</Font<</F 5 0 R>>>>>>endobj\n"
    b"4 0 obj<</Length 60>>stream\n"
    b"BT /F 12 Tf 72 700 Td (Accuracy reaches 91.3 percent) Tj ET  \n"
    b"endstream endobj\n"
    b"5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n"
    b"trailer<</Root 1 0 R>>\n%%EOF\n"
)


@pytest.mark.skipif(shutil.which("pdftoppm") is None, reason="需要 poppler")
def test_picture_marks_the_quote_on_a_real_page(client: TestClient) -> None:
    url = f"/api/task/{_task(client, REAL)}/passage/image"
    picture = client.get(url, params={"page": 1, "quote": "reaches 91.3 percent"})
    assert picture.status_code == HTTPStatus.OK
    assert picture.headers["content-type"] == "image/svg+xml"
    assert 'href="data:image/png;base64,iVBOR' in picture.text
    assert picture.text.count('rx="2"') == 1
    lost = client.get(url, params={"page": 9, "quote": "reaches 91.3 percent"})
    assert lost.status_code == HTTPStatus.NOT_FOUND
