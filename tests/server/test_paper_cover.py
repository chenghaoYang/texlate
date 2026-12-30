"""封面端点：原文优先、按修订缓存、失败降级，并先鉴权再碰文件。"""

from __future__ import annotations

import shutil
from functools import partial
from http import HTTPStatus
from pathlib import Path
from unittest.mock import Mock

import pytest
from conftest import force_status, mk_task_row, reg_artifact, store_call
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from texlate.server.routers import cover

JPEG = b"\xff\xd8\xff\xe0cover\xff\xd9"
PDF = (
    b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
    b"2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
    b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n"
    b"trailer<</Root 1 0 R>>\n%%EOF\n"
)


def _task(client: TestClient, *kinds: str, rev: int = 1) -> str:
    store = client.app.state.store
    new = partial(mk_task_row, store, kind="upload_pdf", title="Example")
    tid = store_call(client, new)["id"]
    store_call(client, partial(store.tasks.update_fields, tid, published_rev=rev))
    force_status(client, tid, "done" if rev else "queued")
    for kind in kinds:
        name = kind.replace("_", ".")
        reg_artifact(client, tid, kind, f"builds/rev-1-babeldoc/{name}", PDF)
    return tid


def _stub_tool(monkeypatch: pytest.MonkeyPatch, code: int = 0) -> Mock:
    def run(cmd: list[str], **_: object) -> tuple[int, str, float, bool]:
        if code == 0:
            Path(f"{cmd[-1]}.jpg").write_bytes(JPEG)
        return code, "", 0.0, False

    process = Mock(side_effect=run)
    monkeypatch.setattr(cover, "find_tool", lambda _name: "pdftoppm")
    monkeypatch.setattr(cover, "run_process", process)
    return process


@pytest.mark.parametrize(
    ("kinds", "source"), [(("zh_pdf", "en_pdf"), "en.pdf"), (("zh_pdf",), "zh.pdf")]
)
def test_cover_prefers_original_and_caches_published_revision(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    kinds: tuple[str, ...],
    source: str,
) -> None:
    process = _stub_tool(monkeypatch)
    url = f"/api/task/{_task(client, *kinds)}/cover"
    current, other = client.get(f"{url}?rev=1"), client.get(f"{url}?rev=2")
    assert (current.status_code, current.content) == (200, JPEG)
    assert current.headers["content-type"] == "image/jpeg"
    assert current.headers["cache-control"].startswith("private, max-age=")
    assert other.headers["cache-control"] == "no-store"
    assert {Path(call.args[0][-2]).name for call in process.call_args_list} == {source}


def test_cover_renders_requested_side_and_size(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    process = _stub_tool(monkeypatch)
    url = f"/api/task/{_task(client, 'en_pdf', 'zh_pdf')}/cover?rev=1"
    for query in ("", "&side=en&px=1480", "&side=zh&px=1480"):
        assert client.get(url + query).status_code == HTTPStatus.OK
    calls = [call.args[0] for call in process.call_args_list]
    assert [Path(cmd[-2]).name for cmd in calls] == ["en.pdf", "en.pdf", "zh.pdf"]
    assert [cmd[cmd.index("-scale-to") + 1] for cmd in calls] == ["560", "1480", "1480"]


def test_cover_of_missing_side_is_not_replaced_by_the_other(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    process = _stub_tool(monkeypatch)
    url = f"/api/task/{_task(client, 'en_pdf')}/cover?rev=1"
    assert client.get(f"{url}&side=zh").status_code == HTTPStatus.NOT_FOUND
    assert process.call_count == 0


@pytest.mark.parametrize("px", [0, 199, 2401])
def test_cover_size_is_limited(client: TestClient, px: int) -> None:
    url = f"/api/task/{_task(client, 'en_pdf')}/cover?rev=1&px={px}"
    assert client.get(url).status_code == HTTPStatus.BAD_REQUEST


@pytest.mark.parametrize(
    "reason", ["unpublished", "no_pdf", "no_tool", "render_failed"]
)
def test_cover_degrades_to_404(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, reason: str
) -> None:
    process = _stub_tool(monkeypatch, code=int(reason == "render_failed"))
    if reason == "no_tool":
        monkeypatch.setattr(cover, "find_tool", lambda _name: None)
    kinds = () if reason == "no_pdf" else ("en_pdf",)
    tid = _task(client, *kinds, rev=int(reason != "unpublished"))
    assert (
        client.get(f"/api/task/{tid}/cover?rev=1").status_code == HTTPStatus.NOT_FOUND
    )
    assert process.call_count == int(reason == "render_failed")


def test_cover_checks_access_before_touching_files() -> None:
    # deps 上没有 store 和 task_dir，鉴权前读取文件会直接报错。
    app, deps = FastAPI(), Mock(spec=["get_task"])
    deps.get_task.side_effect = HTTPException(404)
    cover.register(app, deps)
    assert (
        TestClient(app).get("/api/task/other/cover?rev=1").status_code
        == HTTPStatus.NOT_FOUND
    )


@pytest.mark.skipif(shutil.which("pdftoppm") is None, reason="需要 pdftoppm")
def test_cover_renders_real_first_page(client: TestClient) -> None:
    response = client.get(f"/api/task/{_task(client, 'en_pdf')}/cover?rev=1")
    assert response.status_code == HTTPStatus.OK
    assert response.content.startswith(b"\xff\xd8\xff")
