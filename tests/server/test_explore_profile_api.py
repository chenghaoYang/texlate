"""画像接口：方向直接来自论文库，用户的编辑当场生效并记得住。"""

from __future__ import annotations

from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

from _locked import lock, unlock
from conftest import force_status, mk_task_row, store_call

if TYPE_CHECKING:
    from starlette.testclient import TestClient


def _paper(client: TestClient, title: str, aid: str) -> str:
    store = client.app.state.store
    row = store_call(client, partial(mk_task_row, store, title=title, arxiv_id=aid))
    store_call(client, partial(store.tasks.update_fields, row["id"], published_rev=1))
    force_status(client, row["id"], "done")
    return row["id"]


def _profile(client: TestClient) -> dict[str, Any]:
    response = client.get("/api/explore/profile")
    assert response.status_code == HTTPStatus.OK, response.text
    return response.json()


def _edit(client: TestClient, action: str, **fields: object) -> dict[str, Any]:
    response = client.post("/api/explore/profile", json={"action": action, **fields})
    assert response.status_code == HTTPStatus.OK, response.text
    return response.json()


def test_directions_come_straight_from_the_library(client: TestClient) -> None:
    task = _paper(client, "Faster Speculative Decoding for LLMs", "2412.00001")
    profile = _profile(client)
    (theme,) = profile["themes"]
    assert theme["papers"] == [f"task:{task}"]
    assert theme["keywords"]
    assert theme["queries"]
    assert profile["papers"][f"task:{task}"]["title"].startswith("Faster")
    assert profile["signals"]["papers"] == 1
    assert profile["job"]["status"] == "idle"


def test_empty_library_has_no_directions(client: TestClient) -> None:
    assert _profile(client)["themes"] == []


def test_edits_take_effect_at_once_and_are_remembered(client: TestClient) -> None:
    _paper(client, "Faster Speculative Decoding for LLMs", "2412.00001")
    tid = _profile(client)["themes"][0]["id"]
    assert _edit(client, "pin", theme_id=tid)["themes"][0]["pinned"]
    _edit(client, "rename", theme_id=tid, name="解码加速")
    (theme,) = _profile(client)["themes"]
    assert (theme["name"], theme["pinned"]) == ("解码加速", True)
    assert _edit(client, "remove", theme_id=tid)["themes"] == []


def test_settings_that_cannot_be_read_right_now_are_not_reset(
    client: TestClient,
) -> None:
    _paper(client, "Faster Speculative Decoding for LLMs", "2412.00001")
    tid = _profile(client)["themes"][0]["id"]
    _edit(client, "rename", theme_id=tid, name="解码加速")
    path = client.app.state.data_dir / "explore" / "profile.json"
    lock(path)
    failed = client.get("/api/explore/profile")
    assert failed.status_code == HTTPStatus.INTERNAL_SERVER_ERROR
    unlock(path)
    assert [theme["name"] for theme in _profile(client)["themes"]] == ["解码加速"]


def test_editing_an_unknown_direction_is_refused(client: TestClient) -> None:
    body = {"action": "pin", "theme_id": "nope"}
    response = client.post("/api/explore/profile", json=body)
    assert response.status_code == HTTPStatus.NOT_FOUND
