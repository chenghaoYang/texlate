"""「最近删除」：删掉的论文能原样放回，三十天后才真正清理。"""

from __future__ import annotations

import time
from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

from conftest import force_status, mk_task_row, reg_artifact, store_call

from texlate.server import sweep

if TYPE_CHECKING:
    from starlette.testclient import TestClient


def _task(client: TestClient, status: str = "done", **fields: object) -> str:
    store = client.app.state.store
    row = store_call(client, partial(mk_task_row, store, **fields))
    force_status(client, row["id"], status)
    return row["id"]


def _trash(client: TestClient, *tasks: str, trashed: bool = True) -> int:
    payload = {"task_ids": list(tasks), "trashed": trashed}
    return client.post("/api/tasks/trash", json=payload).status_code


def _listed(client: TestClient, query: str = "") -> dict[str, Any]:
    view = client.get(f"/api/tasks{query}").json()
    assert view["total"] == len(view["tasks"])
    return {task["task_id"]: task for task in view["tasks"]}


def test_deleted_paper_leaves_the_library_and_returns_unchanged(
    client: TestClient,
) -> None:
    kept, gone = _task(client, title="Kept"), _task(client, title="Gone")
    reg_artifact(client, gone, "zh_pdf", "build/zh.pdf", b"%PDF")
    before = _listed(client)
    assert _trash(client, gone) == HTTPStatus.OK
    assert set(_listed(client)) == {kept}
    assert gone not in client.get("/api/library").json()["papers"]
    assert _listed(client, "?trashed=1")[gone]["trashed_at"] > 0
    assert _trash(client, gone, trashed=False) == HTTPStatus.OK
    assert _listed(client) == before
    assert not _listed(client, "?trashed=1")
    assert "zh_pdf" in client.get(f"/api/files/{gone}").json()["artifacts"]


def test_a_batch_with_a_running_task_is_left_alone(client: TestClient) -> None:
    done, running = _task(client), _task(client, "translating")
    assert _trash(client, done, running) == HTTPStatus.CONFLICT
    assert set(_listed(client)) == {done, running}


def test_deleted_translation_is_not_reused_for_a_new_request(
    client: TestClient,
) -> None:
    store = client.app.state.store
    task = _task(client, cache_key="same")
    assert store_call(client, store.tasks.find_reusable, "same")["id"] == task
    _trash(client, task)
    assert store_call(client, store.tasks.find_reusable, "same") is None


def test_only_expired_deletions_are_purged(client: TestClient) -> None:
    app = client.app.state
    old, recent, kept = (_task(client) for _ in range(3))
    _trash(client, old, recent)
    past = time.time() - sweep.TRASH_SECONDS - 60
    store_call(client, partial(app.store.tasks.update_fields, old, trashed_at=past))
    client.portal.call(
        partial(
            sweep.sweep_once,
            app.store,
            app.settings_store,
            app.runner,
            app.data_dir / "tasks",
        )
    )
    assert set(_listed(client, "?trashed=1")) == {recent}
    assert set(_listed(client)) == {kept}
