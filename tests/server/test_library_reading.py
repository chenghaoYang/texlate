"""一篇论文算没读、在读还是读完了：打开看一眼不算，停留满一分钟或往下读了一些才算。"""

from __future__ import annotations

import time
from http import HTTPStatus
from typing import TYPE_CHECKING

import pytest
from library_kit import add_paper, edit_library, read_until, view_paper

if TYPE_CHECKING:
    from starlette.testclient import TestClient


def _report(client: TestClient, task: str, **state: object) -> None:
    """阅读页送来位置或停留的时长。"""
    response = client.put(f"/api/task/{task}/reader/position", json=state)
    assert response.status_code == HTTPStatus.OK, response.text


def _state(client: TestClient, task: str) -> str:
    return view_paper(client, task)["reading"]


def test_opening_a_paper_is_not_yet_reading_it(client: TestClient) -> None:
    task = add_paper(client, "Opened", "2412.1", pages=20)
    assert _state(client, task) == "unopened"
    _report(client, task, mode="split")
    assert _state(client, task) == "glanced"
    assert view_paper(client, task)["place"] is None
    _report(client, task, positions={"translated": {"page": 1, "fraction": 0.4}})
    paper = view_paper(client, task)
    assert (paper["reading"], paper["place"]["page"]) == ("glanced", 1)


def test_a_minute_on_the_page_counts_as_reading(client: TestClient) -> None:
    task = add_paper(client, "Stayed", "2412.2", pages=20)
    _report(client, task, seconds=30)
    _report(client, task, seconds=29)
    assert _state(client, task) == "glanced"
    _report(client, task, seconds=1)
    assert _state(client, task) == "reading"


@pytest.mark.parametrize(
    ("pages", "page", "fraction", "state"),
    [
        (20, 1, 0.75, "glanced"),
        (20, 1, 0.85, "reading"),
        # 篇幅短时，刚打开就停在 3% 以后，要真的往下读了才算
        (4, 1, 0.2, "glanced"),
        (4, 1, 0.35, "reading"),
        # 不分页的文档，页内的位置就是全文的位置
        (1, 1, 0.02, "glanced"),
        (1, 1, 0.04, "reading"),
    ],
)
def test_reading_on_counts_as_reading(
    client: TestClient, pages: int, page: int, fraction: float, state: str
) -> None:
    task = add_paper(client, "Read On", "2412.3", pages=pages)
    read_until(client, task, page, fraction)
    assert _state(client, task) == state


def test_the_edition_read_furthest_speaks_for_the_paper(client: TestClient) -> None:
    old = add_paper(client, "Twice", "2412.4", pages=10)
    new = add_paper(client, "Twice", "2412.4", pages=10)
    read_until(client, old, 6)
    _report(client, new, mode="split")
    assert (_state(client, old), _state(client, new)) == ("reading", "reading")
    assert view_paper(client, old)["place"]["page"] == 6  # noqa: PLR2004 -- 旧译本读到第 6 页
    assert view_paper(client, new)["place"] is None


def test_reading_to_the_end_finishes_a_paper_unless_the_user_disagrees(
    client: TestClient,
) -> None:
    task = add_paper(client, "Read Me", "2412.7", pages=4)
    read_until(client, task, 3)
    assert _state(client, task) == "reading"
    read_until(client, task, 5)
    assert _state(client, task) == "finished"
    read_until(client, task, 5, at=time.time() - 60)
    paper = edit_library(client, "unread", task_ids=[task])["papers"][task]
    assert (paper["reading"], paper["place"]) == ("unopened", None)
    assert paper["marked"]
    # 标为未读之后又读到末尾，重新算读完
    read_until(client, task, 5, at=time.time() + 60)
    assert _state(client, task) == "finished"
    read_until(client, task, 1)
    paper = edit_library(client, "read", task_ids=[task])["papers"][task]
    assert paper["reading"] == "finished"
    # 撤回标记后，回到按阅读记录判断
    paper = edit_library(client, "unmark", task_ids=[task])["papers"][task]
    assert (paper["reading"], paper["marked"]) == ("glanced", False)
    assert paper["place"]["page"] == 1


def test_a_damaged_record_still_says_the_paper_was_opened(client: TestClient) -> None:
    task = add_paper(client, "Damaged", "2412.8", pages=4)
    read_until(client, task, 3)
    record = client.app.state.data_dir / "tasks" / task / "reading.json"
    record.write_text("{", encoding="utf-8")
    assert _state(client, task) == "glanced"
