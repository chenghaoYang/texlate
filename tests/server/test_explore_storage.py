"""探索的本机存放：没有、读不懂和一时读不出来是三回事，后一种不能当成没有。"""

from __future__ import annotations

import sqlite3
from typing import TYPE_CHECKING

import pytest
from _locked import lock, unlock
from explore_library import outside

from texlate.core.fs import UnreadableError
from texlate.server.explore.cache import Cache
from texlate.server.explore.memory import Taste
from texlate.server.explore.storage import ExploreStore

if TYPE_CHECKING:
    from pathlib import Path


def _liked() -> Taste:
    taste = Taste()
    taste.react(outside("2612.00001", "Tree Drafts"), "save", "")
    return taste


def test_a_document_that_cannot_be_read_right_now_is_not_missing(
    tmp_path: Path,
) -> None:
    store, path = ExploreStore(tmp_path), tmp_path / "explore" / "taste.json"
    store.write("taste", _liked())
    lock(path)
    for read in (store.read, store.kept):
        with pytest.raises(UnreadableError, match="一时读不出来，请再试一次"):
            read(Taste, "taste")
    unlock(path)
    assert store.kept(Taste, "taste").saved() == ["arxiv:2612.00001"]


def test_files_left_by_other_programs_are_not_listed(tmp_path: Path) -> None:
    """访达拷贝出的副本、外置盘上多出来的 ``._`` 文件，都不是这里存下的。"""
    store = ExploreStore(tmp_path)
    store.write("asks/one", _liked())
    for name in ("one 2.json", "._one.json", "one.json.bak"):
        (store.root / "asks" / name).write_text("{}", encoding="utf-8")
    assert store.names("asks") == ["asks/one"]


def test_own_records_start_empty_and_leave_nothing_behind(tmp_path: Path) -> None:
    assert ExploreStore(tmp_path).kept(Taste, "taste") == Taste()
    assert not [*tmp_path.rglob("*.json")]


@pytest.mark.parametrize("content", ["", '{"papers": 3}'], ids=["cut", "other"])
def test_own_records_that_make_no_sense_are_put_aside_not_overwritten(
    tmp_path: Path, content: str
) -> None:
    store, path = ExploreStore(tmp_path), tmp_path / "explore" / "taste.json"
    store.write("taste", _liked())
    path.write_text(content, encoding="utf-8")
    assert store.kept(Taste, "taste") == Taste()
    store.write("taste", _liked())
    (aside,) = path.parent.glob("taste-invalid-*.json")
    assert aside.read_text(encoding="utf-8") == content
    assert store.kept(Taste, "taste").saved() == ["arxiv:2612.00001"]


def test_a_cache_that_cannot_be_opened_right_now_is_kept(tmp_path: Path) -> None:
    path = tmp_path / "cache.sqlite"
    cache = Cache(path)
    cache.put("card", "2612.00001", {"title": "x"})
    cache.close()
    lock(path)
    with pytest.raises(sqlite3.OperationalError):
        cache.get("card", "2612.00001")
    unlock(path)
    assert cache.get("card", "2612.00001") == {"title": "x"}


def test_a_cache_laid_out_differently_is_started_over(tmp_path: Path) -> None:
    path = tmp_path / "cache.sqlite"
    with sqlite3.connect(path) as old:
        old.execute("CREATE TABLE entry (something, else_)")
    old.close()
    cache = Cache(path)
    cache.put("card", "2612.00001", {"title": "x"})
    assert cache.get("card", "2612.00001") == {"title": "x"}
