"""PDF 上的高亮：标一处存一处，下次打开还在；随论文一起删掉，别的用户看不到。"""

from __future__ import annotations

from http import HTTPStatus
from typing import TYPE_CHECKING, Any

import pytest
from conftest import force_status, mk_api_task, mk_task_row, store_call

if TYPE_CHECKING:
    from starlette.testclient import TestClient

ARXIV = "2401.00004"


def _mark(name: str, **kw: object) -> dict[str, Any]:
    """一处盖住一行字的高亮。"""
    return {
        "id": name,
        "side": "translated",
        "version": "v1",
        "page": 3,
        "rect": [72.0, 500.0, 300.0, 512.0],
        "rotation": 0,
        "color": "#fff066",
        "outline": [[72.0, 500.0, 72.0, 512.0, 300.0, 512.0, 300.0, 500.0]],
        "boxes": [72.0, 500.0, 300.0, 512.0],
        "text": "视觉语言模型",
        "before": "我们提出",
        "after": "的评测",
    } | kw


@pytest.fixture
def path(client: TestClient) -> str:
    """一篇论文的高亮接口。"""
    store = client.app.state.store
    row = store_call(client, lambda: mk_task_row(store, arxiv_id=ARXIV))
    return f"/api/task/{row['id']}/highlights"


def _marks(client: TestClient, path: str) -> list[dict[str, Any]]:
    return client.get(path).json()["highlights"]


def test_marks_come_back_as_they_were(client: TestClient, path: str) -> None:
    drawn = _mark(
        "b",
        side="original",
        outline=[[None, None, None, None, 10.5, 20.0, 11.0, 21.0]],
        stroke=[10.0, 20.0, 11.0, 21.0],
        width=12.0,
        text="",
        before="",
        after="",
    )
    drawn.pop("boxes")
    assert _marks(client, path) == []
    said = client.put(path, json={"put": [_mark("a"), drawn]})
    assert said.status_code == HTTPStatus.OK
    # 手画的轮廓里，空值标的是直线段，不能丢
    assert _marks(client, path) == [_mark("a"), drawn]


def test_a_change_touches_only_what_it_names(client: TestClient, path: str) -> None:
    """两个窗口各标各的：谁也不会把对方的冲掉。"""
    client.put(path, json={"put": [_mark("a"), _mark("b"), _mark("c")]})
    moved = _mark("b", version="v2", page=4)
    client.put(path, json={"put": [moved], "drop": ["a", "从来没有过"]})
    assert _marks(client, path) == [moved, _mark("c")]


@pytest.mark.parametrize(
    "bad",
    [
        {"color": "red"},
        {"page": 0},
        {"rect": [1.0, 2.0]},
        {"side": "both"},
        {"text": "长" * 100_000},
    ],
)
def test_a_bad_mark_is_refused_and_the_rest_stays(
    client: TestClient, path: str, bad: dict[str, Any]
) -> None:
    client.put(path, json={"put": [_mark("a")]})
    said = client.put(path, json={"put": [_mark("b"), _mark("c", **bad)]})
    assert said.status_code == HTTPStatus.BAD_REQUEST
    assert _marks(client, path) == [_mark("a")]


def test_marks_go_with_the_paper(client: TestClient, path: str) -> None:
    client.put(path, json={"put": [_mark("a")]})
    tid = path.split("/")[3]
    force_status(client, tid, "done")
    client.post("/api/tasks/trash", json={"task_ids": [tid], "trashed": True})
    assert len(_marks(client, path)) == 1  # 在「最近删除」里时还在
    assert client.delete(f"/api/task/{tid}").status_code == HTTPStatus.OK
    assert client.get(path).status_code == HTTPStatus.NOT_FOUND
    store = client.app.state.store
    assert store_call(client, store.highlights.of, tid) == []


def test_other_users_cannot_see_them(server_client: TestClient) -> None:
    mine, theirs = {"X-Texlate-Key": "k-A"}, {"X-Texlate-Key": "k-B"}
    tid = mk_api_task(server_client, ARXIV, model="m", headers=mine)
    path = f"/api/task/{tid}/highlights"
    change = {"put": [_mark("a")]}
    assert server_client.put(path, json=change, headers=mine).is_success
    for said in (
        server_client.get(path, headers=theirs),
        server_client.put(path, json={"drop": ["a"]}, headers=theirs),
    ):
        assert said.status_code == HTTPStatus.NOT_FOUND
    assert len(server_client.get(path, headers=mine).json()["highlights"]) == 1
