"""论文库测试的共用件：摆论文和阅读记录；执行一次编辑，并核对答复与重新读到的一致。"""

from __future__ import annotations

import json
import os
from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

from conftest import force_status, mk_task_row, reg_artifact, store_call

if TYPE_CHECKING:
    from starlette.testclient import TestClient


def _suggestions(view: dict[str, Any]) -> dict[str, Any]:
    papers = view["papers"].items()
    return {task: paper["suggestion"] for task, paper in papers if paper["suggestion"]}


def add_paper(client: TestClient, title: str, arxiv_id: str, pages: int = 0) -> str:
    """译好并发布的一篇；给了 ``pages`` 才知道有几页。"""
    store = client.app.state.store
    make = partial(mk_task_row, store, title=title, arxiv_id=arxiv_id)
    tid = store_call(client, make)["id"]
    store_call(client, partial(store.tasks.update_fields, tid, published_rev=1))
    force_status(client, tid, "done")
    if pages:
        dual = {"documents": {"translated": {"pages": pages}}}
        reg_artifact(client, tid, "dual_json", "b/dual.json", json.dumps(dual).encode())
    return tid


def read_until(
    client: TestClient, task: str, page: int, fraction: float = 0.0, at: float = 0.0
) -> None:
    """译文读到第几页的什么地方；``at`` 是读的时间，缺省是现在。"""
    path = client.app.state.data_dir / "tasks" / task / "reading.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    point = {"page": page, "fraction": fraction}
    path.write_text(
        json.dumps({"active": "translated", "positions": {"translated": point}}),
        encoding="utf-8",
    )
    if at:
        os.utime(path, (at, at))


def published_pdf(client: TestClient) -> str:
    """上传的 PDF，译完已经发布；原文是 ``builds/rev-1-babeldoc/en.pdf``。"""
    store = client.app.state.store
    row = store_call(
        client, partial(mk_task_row, store, kind="upload_pdf", title="LUMEN")
    )
    tid = row["id"]
    store_call(client, partial(store.tasks.update_fields, tid, published_rev=1))
    force_status(client, tid, "done")
    folder = "builds/rev-1-babeldoc"
    reg_artifact(client, tid, "dual_json", f"{folder}/dual.json", b'{"chunks":[]}')
    reg_artifact(client, tid, "en_pdf", f"{folder}/en.pdf")
    return tid


def read_library(client: TestClient) -> dict[str, Any]:
    """整座论文库。"""
    return client.get("/api/library").json()


def view_paper(client: TestClient, task: str) -> dict[str, Any]:
    """论文库里的这一篇。"""
    return read_library(client)["papers"][task]


def edit_library(client: TestClient, action: str, **fields: object) -> dict[str, Any]:
    """执行一次编辑，返回之后的整座论文库。

    界面只按答复更新，因此答复里没有提到的，重新读到时也不该有变化。
    """
    before = read_library(client)
    response = client.post("/api/library", json={"action": action, **fields})
    assert response.status_code == HTTPStatus.OK, response.text
    change, after = response.json(), read_library(client)
    assert change["groups"] == after["groups"]
    given = change["suggestions"]
    assert _suggestions(after) == (_suggestions(before) if given is None else given)
    for task, paper in after["papers"].items():
        if task in change["papers"]:
            assert change["papers"][task].items() <= paper.items()
        elif action != "enrich":
            same = before["papers"][task] | {"suggestion": paper["suggestion"]}
            assert paper == same
    return after
