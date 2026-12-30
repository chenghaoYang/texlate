r"""校样：翻译途中按正文先后翻看原文与译文，进度落在每一页上。"""

from __future__ import annotations

from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

import pytest
from conftest import force_status, mk_chunk_row, mk_task_row, store_call
from reading_kit import mark, said, write_paper

from texlate.pipeline.tex.base import parse_base
from texlate.server.reading import limits
from texlate.server.reading.inline import plain
from texlate.server.reading.proof import read_proof
from texlate.server.schemas.explore import PaperCard

if TYPE_CHECKING:
    from pathlib import Path

    from fastapi.testclient import TestClient

#: 三百多个字符的一段话，五段左右凑满一页。
PARAGRAPH = "Every sentence in this paragraph is here only to take up room. " * 5


def _rows(folder: Path, done: int | None = None) -> list[dict[str, Any]]:
    """库里的译块行，前 ``done`` 块已经译好；不写就是一块都没译。"""
    rows = parse_base(folder / "base", "main.tex").chunk_rows
    for row in rows[:done] if done is not None else []:
        row |= {"status": "ok", "translation": mark(row["src_text"])}
    return rows


def _read(
    folder: Path, rows: list[dict[str, Any]], page: int | None = None
) -> dict[str, Any]:
    return read_proof(folder, {"main_tex": "main.tex"}, rows, page)


def _kinds(proof: dict[str, Any]) -> list[str]:
    return [part["kind"] for part in proof["parts"]]


def test_a_page_shows_the_original_next_to_what_is_translated(tmp_path: Path) -> None:
    write_paper(
        tmp_path,
        "\\title{A Small Model}\\author{Ada Lovelace}\\maketitle\n"
        "\\begin{abstract}The abstract has a formula $x^2$ inside it.\\end{abstract}\n"
        "\\section{Setup}\n"
        "We compare two things here:\n"
        "\\begin{itemize}\\item The first of them comes from earlier work.\\end{itemize}\n"
        "\\begin{figure}\\caption{What the figure is about.}\\end{figure}\n",
    )
    rows = _rows(tmp_path)
    for row in rows:
        if row["kind"] in {"abstract", "caption"}:
            row |= {"status": "ok", "translation": mark(row["src_text"])}
    proof = _read(tmp_path, rows)
    assert proof["title"] == "译A Small Model"
    assert _kinds(proof) == ["title", "abstract", "heading", "para", "item", "figure"]
    by_kind = {part["kind"]: part["text"] for part in proof["parts"]}
    assert said(by_kind["abstract"]) == "译The abstract has a formula $x^2$ inside it."
    assert by_kind["item"]["zh"] is None
    assert proof["sections"] == [{"page": 0, "title": "Setup"}]
    assert [part["number"] for part in proof["parts"]] == ["", "", "1", "", "", "1"]
    assert 0 < proof["pages"][0] < 1


def test_only_the_running_text_is_shown(tmp_path: Path) -> None:
    write_paper(
        tmp_path,
        "The text goes on\\footnote{A note that is set apart from it.} for a while.\n\n"
        "\\begin{table}\\caption{What the table is about.}\n"
        "\\begin{tabular}{ll}\\multicolumn{2}{l}{A cell with a whole sentence in it.}"
        "\\end{tabular}\\end{table}\n",
    )
    rows = _rows(tmp_path)
    assert {"A note", "A cell"} <= {row["src_text"][:6] for row in rows}
    proof = _read(tmp_path, rows)
    shown = [plain(part["text"]["en"]) for part in proof["parts"]]
    assert "What the table is about." in shown
    assert not any("A note" in text or "A cell" in text for text in shown)


def test_the_page_being_translated_comes_up_by_itself(tmp_path: Path) -> None:
    write_paper(tmp_path, "\n\n".join([PARAGRAPH] * 14))
    count = len(_read(tmp_path, _rows(tmp_path))["pages"])
    assert _read(tmp_path, _rows(tmp_path))["page"] == 0
    begun = _read(tmp_path, _rows(tmp_path, done=6))
    assert begun["pages"][0] == 1
    assert begun["page"] == next(i for i, s in enumerate(begun["pages"]) if s < 1)
    assert _read(tmp_path, _rows(tmp_path, done=6), page=0)["page"] == 0
    assert _read(tmp_path, _rows(tmp_path, done=14))["page"] == 0
    assert _read(tmp_path, _rows(tmp_path), page=99)["page"] == count - 1


def test_passages_settled_ahead_of_time_do_not_turn_the_page(tmp_path: Path) -> None:
    """附录里的代码不用译，一开始就算完成；这时该看的还是第一页。"""
    write_paper(tmp_path, "\n\n".join([PARAGRAPH] * 14))
    rows = _rows(tmp_path)
    rows[-1] |= {"status": "ok", "translation": rows[-1]["src_text"]}
    assert _read(tmp_path, rows)["pages"][-1] > 0
    assert _read(tmp_path, rows)["page"] == 0


def test_pages_stay_the_same_while_the_translation_arrives(tmp_path: Path) -> None:
    write_paper(tmp_path, "\n\n".join([PARAGRAPH, "A short one is here too."] * 8))

    def pages(done: int) -> list[list[int]]:
        rows = _rows(tmp_path, done)
        return [
            [part["text"]["seq"] for part in _read(tmp_path, rows, index)["parts"]]
            for index in range(len(_read(tmp_path, rows)["pages"]))
        ]

    assert pages(0) == pages(5) == pages(16)


def test_a_heading_moves_to_the_page_its_text_is_on(tmp_path: Path) -> None:
    write_paper(
        tmp_path,
        "\n\n".join([PARAGRAPH] * 3) + f"\n\\section{{Next}}\n{PARAGRAPH}{PARAGRAPH}",
    )
    rows = _rows(tmp_path)
    assert _kinds(_read(tmp_path, rows, 0)) == ["para"] * 3
    following = _read(tmp_path, rows, 1)
    assert _kinds(following) == ["heading", "para"]
    assert following["sections"] == [{"page": 1, "title": "Next"}]


def test_a_part_opening_the_appendix_does_not_hide_the_sections(tmp_path: Path) -> None:
    write_paper(
        tmp_path,
        f"\\section{{Setup}}\\subsection{{Data}}\n{PARAGRAPH}\n"
        f"\\appendix\\part{{Appendix}}\\section{{Proofs}}\n{PARAGRAPH}",
    )
    sections = _read(tmp_path, _rows(tmp_path))["sections"]
    assert [each["title"] for each in sections] == ["Setup", "Appendix", "Proofs"]


def test_formulas_without_a_source_leave_a_mark(tmp_path: Path) -> None:
    row = mk_chunk_row(
        0,
        kind="para",
        src_text="The value [[MATH_1]] is small.",
        status="pending",
        translation=None,
    )
    proof = read_proof(tmp_path, {"main_tex": ""}, [row])
    assert plain(proof["parts"][0]["text"]["en"]) == r"The value $\cdots$ is small."


# ---------------------------------------------------------------- 接口


def test_a_paper_that_takes_too_long_to_read_still_has_a_proof(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    write_paper(tmp_path, f"\\section{{Setup}}\n{PARAGRAPH}\n\n{PARAGRAPH}")
    rows = _rows(tmp_path, done=2)
    monkeypatch.setattr(limits, "SECONDS", 0)
    shown = [said(part["text"])[:8] for part in _read(tmp_path, rows)["parts"]]
    assert shown == ["译Setup", "译Every s", "EN Every"]


@pytest.fixture
def running(client: TestClient) -> str:
    """一篇正在翻译的 LaTeX 论文，第一段已经译好。"""
    store = client.app.state.store
    new = partial(mk_task_row, store, kind="upload_tex", title="Example")
    tid = store_call(client, new)["id"]
    folder = client.app.state.data_dir / "tasks" / tid
    write_paper(folder, f"{PARAGRAPH}\n\nA second paragraph with $y$ in it.")
    store_call(client, partial(store.tasks.update_fields, tid, main_tex="main.tex"))
    rows = _rows(folder)
    store_call(client, store.chunks.insert_chunks, tid, rows)
    done = {"status": "ok", "translation": "第一段译好了。"}
    store_call(
        client,
        partial(store.flush_chunk_batch, tid, [(rows[0]["chunk_id"], done)], [], {}),
    )
    force_status(client, tid, "translating")
    return str(tid)


def test_the_proof_of_a_running_task(client: TestClient, running: str) -> None:
    found = client.get(f"/api/task/{running}/proof").json()
    first, second = (part["text"] for part in found["parts"])
    assert first["zh"] == ["第一段译好了。"]
    assert second["zh"] is None
    assert {"type": "math", "tex": "y"} in second["en"]
    assert client.get("/api/task/t_none/proof").status_code == HTTPStatus.NOT_FOUND


def test_translating_again_has_no_proof_until_it_is_accepted(
    client: TestClient, running: str
) -> None:
    store = client.app.state.store
    store_call(client, partial(store.tasks.update_fields, running, published_rev=1))
    assert client.get(f"/api/task/{running}/proof").json()["pages"] == []


def test_papers_that_cannot_be_found_are_left_out(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    card = PaperCard(key="arxiv:2612.00001", arxiv_id="2612.00001", title="Draft")
    client.app.state.explore_sources.cache.put("card", "2612.00001", card.model_dump())
    monkeypatch.setenv("TEXLATE_OFFLINE", "1")
    asked = {"ids": ["not-a-paper", "2612.00001v2", "2612.00002"]}
    found = client.get("/api/arxiv", params=asked)
    assert found.status_code == HTTPStatus.OK
    assert [*found.json()["papers"]] == ["2612.00001v2"]
    assert found.json()["papers"]["2612.00001v2"]["title"] == "Draft"
