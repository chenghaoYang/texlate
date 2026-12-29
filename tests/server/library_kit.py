"""论文库测试的共用件：执行一次编辑，并核对答复与重新读到的一致。"""

from __future__ import annotations

from http import HTTPStatus
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from starlette.testclient import TestClient


def _suggestions(view: dict[str, Any]) -> dict[str, Any]:
    papers = view["papers"].items()
    return {task: paper["suggestion"] for task, paper in papers if paper["suggestion"]}


def read_library(client: TestClient) -> dict[str, Any]:
    """整座论文库。"""
    return client.get("/api/library").json()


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
