"""「最近删除」：删掉的论文能原样放回，三十天后才真正清理；别的情况都不会丢论文。"""

from __future__ import annotations

import time
from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

from conftest import force_status, mk_task_row, reg_artifact, store_call

from texlate.server import sweep

if TYPE_CHECKING:
    import pytest
    from starlette.testclient import TestClient

_ARXIV = "/api/arxiv/2412.00001/translate"
_KEY = {"x-texlate-key": "k"}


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


def _sweep(client: TestClient) -> None:
    app = client.app.state
    tasks = app.data_dir / "tasks"
    once = partial(sweep.sweep_once, app.store, app.settings_store, app.runner, tasks)
    client.portal.call(once)


def _submit(client: TestClient) -> str:
    response = client.post(_ARXIV, json={}, headers=_KEY)
    assert response.status_code == HTTPStatus.ACCEPTED, response.text
    return response.json()["task_id"]


def _deleted_since(client: TestClient, task: str, *, days: int) -> None:
    store = client.app.state.store
    past = time.time() - days * 86400
    store_call(client, partial(store.tasks.update_fields, task, trashed_at=past))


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
    old, recent, kept = (_task(client) for _ in range(3))
    _trash(client, old, recent)
    _deleted_since(client, old, days=31)
    _sweep(client)
    assert set(_listed(client, "?trashed=1")) == {recent}
    assert set(_listed(client)) == {kept}


def test_a_paper_put_back_while_others_are_purged_is_kept(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = client.app.state.store
    gone, back = _task(client), _task(client)
    _trash(client, gone, back)
    monkeypatch.setattr(store.tasks, "expired_trash", lambda _cutoff: [gone, back])
    _trash(client, back, trashed=False)
    _sweep(client)
    assert not _listed(client, "?trashed=1")
    assert set(_listed(client)) == {back}


def test_a_paper_deleted_halfway_can_be_translated_again(client: TestClient) -> None:
    first = _submit(client)
    force_status(client, first, "interrupted")
    assert _trash(client, first) == HTTPStatus.OK
    again = _submit(client)
    assert again != first
    assert set(_listed(client)) == {again}
    # 新的那次没有丢掉查重：再交一次会指向它，而不是又建一个
    repeat = client.post(_ARXIV, json={}, headers=_KEY)
    assert repeat.status_code == HTTPStatus.CONFLICT
    assert repeat.json()["task_id"] == again
    # 两个都能放回，互不相撞
    assert _trash(client, first, trashed=False) == HTTPStatus.OK
    assert set(_listed(client)) == {first, again}


def test_continuing_a_deleted_paper_puts_it_back_for_good(client: TestClient) -> None:
    task = _submit(client)
    force_status(client, task, "interrupted")
    _trash(client, task)
    _deleted_since(client, task, days=29)
    retry = client.post(f"/api/task/{task}/retry", json={}, headers=_KEY)
    assert retry.status_code == HTTPStatus.ACCEPTED, retry.text
    assert set(_listed(client)) == {task}
    force_status(client, task, "done")
    # 测试里没有工人来取，真跑完时排队记录已经清空
    client.app.state.runner._queued_counts.clear()  # noqa: SLF001 -- 替工人收尾
    assert not _listed(client, "?trashed=1")
    _sweep(client)
    assert set(_listed(client)) == {task}


def test_retrying_a_paper_that_is_already_being_translated_says_so(
    client: TestClient,
) -> None:
    failed = _submit(client)
    force_status(client, failed, "fault")
    running = _submit(client)
    retry = client.post(f"/api/task/{failed}/retry", json={}, headers=_KEY)
    assert retry.status_code == HTTPStatus.CONFLICT
    assert retry.json()["code"] == "duplicate_active"
    assert retry.json()["task_id"] == running
    assert _listed(client)[failed]["status"] == "fault"


def test_only_papers_in_recently_deleted_can_be_erased(client: TestClient) -> None:
    kept, back, gone = (_task(client) for _ in range(3))
    _trash(client, back, gone)
    _trash(client, back, trashed=False)
    for task in (kept, back):
        response = client.delete(f"/api/task/{task}")
        assert response.status_code == HTTPStatus.CONFLICT
    assert client.delete(f"/api/task/{gone}").status_code == HTTPStatus.OK
    assert set(_listed(client)) == {kept, back}
    assert not _listed(client, "?trashed=1")


def test_a_batch_skips_papers_that_no_longer_exist(client: TestClient) -> None:
    here, gone = _task(client), _task(client)
    _trash(client, here, gone)
    assert client.delete(f"/api/task/{gone}").status_code == HTTPStatus.OK
    assert _trash(client, here, gone, trashed=False) == HTTPStatus.OK
    assert set(_listed(client)) == {here}
    assert _trash(client, gone, trashed=False) == HTTPStatus.NOT_FOUND


def test_the_size_limit_clears_recently_deleted_papers_first(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = client.app.state.store
    kept, gone = _task(client), _task(client)
    for age, task in enumerate((kept, gone)):
        reg_artifact(client, task, "zh_pdf", "build/zh.pdf", b"x")
        finished = partial(store.tasks.update_fields, task, finished_at=1000.0 + age)
        store_call(client, finished)
    _trash(client, gone)
    client.put("/api/settings", json={"retention_max_gb": 1})
    # 不真写 1 GB：每篇按 0.6 GB 报给容量判断
    each = int(0.6 * (1 << 30))
    sizes = {"tasks": 2 * each, kept: each, gone: each}
    monkeypatch.setattr(sweep, "dir_size", lambda folder: sizes[folder.name])
    _sweep(client)
    assert set(_listed(client)) == {kept}
    assert not _listed(client, "?trashed=1")
