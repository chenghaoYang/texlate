"""磁盘写满时的提问：没开始的说明原因，正在答的停下、写好的都在，腾出空间就能接着答。"""

from __future__ import annotations

import errno
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

import pytest
from ask_kit import (
    ENDING,
    URL,
    Assistant,
    ask,
    post,
    read,
    settle,
    shelve,
    until,
)
from conftest import make_app
from starlette.testclient import TestClient

from texlate.server.explore import storage

if TYPE_CHECKING:
    from pathlib import Path

FIRST = {"type": "prose", "text": "看八倍的帧更快。[E1]"}
SECOND = {"type": "prose", "text": "多猜一次也更快。[E2]"}


class Disk:
    """探索文档所在的磁盘；``full`` 为真时什么都写不进去。"""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.full = False
        write = storage.atomic_json

        def checked(path: Path, data: object) -> None:
            if self.full:
                raise OSError(errno.ENOSPC, "No space left on device")
            write(path, data)

        monkeypatch.setattr(storage, "atomic_json", checked)


@pytest.fixture
def disk(monkeypatch: pytest.MonkeyPatch) -> Disk:
    return Disk(monkeypatch)


@pytest.fixture
def assistant(monkeypatch: pytest.MonkeyPatch) -> Assistant:
    """写完第一段就停住的助手，放行后再写第二段。"""
    found = Assistant(monkeypatch)
    found.blocks = [FIRST, None, SECOND, ENDING]
    return found


def _begin(client: TestClient) -> str:
    """问一句，等到写出第一段。"""
    thread_id = ask(client, "哪个更快？")["id"]
    until(client, thread_id, lambda turn: bool(turn["blocks"]))
    return thread_id


def _listed(client: TestClient) -> dict[str, str]:
    """列表里各段对话的状态。"""
    rows = client.get(URL).json()["threads"]
    return {row["id"]: row["status"] for row in rows}


def _outcome(turn: dict[str, Any]) -> tuple[str, int]:
    return turn["status"], len(turn["blocks"])


def test_nothing_is_asked_on_a_full_disk_and_the_reason_is_given(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    assistant: Assistant,
    disk: Disk,
) -> None:
    shelve(client, monkeypatch)
    assistant.release(client)
    disk.full = True
    refused = client.post(URL, json={"question": "哪个更快？"})
    assert refused.status_code == HTTPStatus.INSUFFICIENT_STORAGE
    assert "磁盘" in refused.json()["detail"]
    assert _listed(client) == {}
    disk.full = False
    assert settle(client, ask(client, "哪个更快？")["id"])["status"] == "done"


def test_a_follow_up_refused_on_a_full_disk_leaves_the_thread_as_it_was(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    assistant: Assistant,
    disk: Disk,
) -> None:
    shelve(client, monkeypatch)
    thread_id = _begin(client)
    disk.full = True
    body = {"question": "显存呢？", "thread_id": thread_id}
    assert client.post(URL, json=body).status_code == HTTPStatus.INSUFFICIENT_STORAGE
    (turn,) = read(client, thread_id)["turns"]
    assert _outcome(turn) == ("running", 1)
    disk.full = False
    assistant.release(client)
    assert _outcome(settle(client, thread_id)) == ("done", 2)


def test_an_answer_cut_short_by_a_full_disk_goes_on_once_there_is_room(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    assistant: Assistant,
    disk: Disk,
) -> None:
    shelve(client, monkeypatch)
    first = _begin(client)
    waiting = ask(client, "哪个更准？")["id"]
    disk.full = True
    assistant.release(client)
    turn = settle(client, first)
    assert turn["status"] == "error"
    assert "磁盘" in turn["error"]
    assert turn["blocks"][0]["text"] == "看八倍的帧更快[1]。"
    # 排在后面的也说明原因，不会一直等着；列表和对话里说的一样。
    assert "磁盘" in settle(client, waiting)["error"]
    assert _listed(client) == {first: "error", waiting: "error"}
    disk.full = False
    post(client, f"/{first}/resume")
    assert settle(client, first)["status"] == "done"
    texts = [block["text"] for block in read(client, first)["turns"][0]["blocks"]]
    assert texts[0] == "看八倍的帧更快[1]。"
    assert "多猜一次也更快[1]。" in texts


def test_stopping_works_on_a_full_disk(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    assistant: Assistant,
    disk: Disk,
) -> None:
    shelve(client, monkeypatch)
    thread_id = _begin(client)
    disk.full = True
    post(client, f"/{thread_id}/stop")
    assert _outcome(settle(client, thread_id)) == ("stopped", 1)
    assert _listed(client) == {thread_id: "stopped"}
    disk.full = False
    assistant.release(client)
    post(client, f"/{thread_id}/resume")
    assert settle(client, thread_id)["status"] == "done"


def test_an_ending_never_saved_reads_as_stopped_after_a_restart(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, assistant: Assistant, disk: Disk
) -> None:
    with TestClient(make_app(tmp_path)) as client:
        shelve(client, monkeypatch)
        thread_id = _begin(client)
        disk.full = True
        assistant.release(client)
        assert settle(client, thread_id)["status"] == "error"
    disk.full = False
    with TestClient(make_app(tmp_path)) as client:
        assert _listed(client) == {thread_id: "stopped"}
        assert _outcome(read(client, thread_id)["turns"][0]) == ("stopped", 1)
        post(client, f"/{thread_id}/resume")
        assert settle(client, thread_id)["status"] == "done"
