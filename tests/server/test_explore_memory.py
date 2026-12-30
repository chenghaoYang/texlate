"""用户对论文的反应：记得准、收得回，跟着论文走，坏了一条不连累别的。"""

from __future__ import annotations

import time
from typing import TYPE_CHECKING

import pytest
from explore_library import NOW, library, outside, paper

from texlate.server.explore import memory
from texlate.server.explore.memory import Taste
from texlate.server.explore.sources import Sources
from texlate.server.explore.storage import ExploreStore

if TYPE_CHECKING:
    from pathlib import Path

    from texlate.server.explore.memory import Signal

_CARD = outside("2612.00001", "Tree Drafts", "spec")


def _after(*signals: Signal) -> Taste:
    taste = Taste()
    for signal in signals:
        taste.react(_CARD, signal, "fast")
    return taste


@pytest.mark.parametrize(
    "signals",
    [
        ("save", "unsave"),
        ("hide", "unhide"),
        ("more", "undo"),
        ("less", "undo"),
        ("less", "less", "undo"),
        ("more", "less", "undo", "undo"),
        ("undo",),
        ("unsave",),
    ],
)
def test_taking_a_reaction_back_leaves_no_trace(signals: tuple[Signal, ...]) -> None:
    assert _after(*signals) == Taste()


def test_undo_returns_to_the_previous_word_on_the_paper() -> None:
    assert _after("more", "less").unwanted() == {_CARD.key}
    (mark,) = _after("more", "less", "undo").papers.values()
    assert mark.pull == 1


def test_undoing_an_opinion_keeps_the_paper_on_the_reading_list() -> None:
    assert _after("save", "less", "undo").saved() == [_CARD.key]


def test_latest_saved_paper_comes_first() -> None:
    taste = Taste()
    cards = [outside(f"2612.0000{i}", f"Paper {i}") for i in range(3)]
    for card in cards:
        taste.react(card, "save", "")
    assert taste.saved() == [card.key for card in reversed(cards)]


def test_reactions_survive_being_written_to_disk(tmp_path: Path) -> None:
    taste = _after("save", "more", "less")
    ExploreStore(tmp_path).write("taste", taste)
    read = ExploreStore(tmp_path).read(Taste, "taste")
    assert read == taste
    read.react(_CARD, "undo", "")
    assert read.papers[_CARD.key].pull == 1


# ---------- 论文换了键 ----------


def test_reaction_follows_a_paper_into_the_library_and_out_again() -> None:
    taste = _after("save")
    owned = paper("a", "Tree Drafts", "spec", aid="2612.00001")
    taste.settle(library(owned, groups={}))
    assert taste.saved() == ["task:a"]
    taste.react(owned.card, "more", "fast")
    taste.settle(library(groups={}))
    assert taste.saved() == [_CARD.key]
    assert taste.papers[_CARD.key].card.task_id == ""


def test_upload_without_an_arxiv_id_is_recognised_by_its_title() -> None:
    taste = _after("less")
    taste.settle(library(paper("a", "Tree  drafts", "spec"), groups={}))
    assert taste.unwanted() == {"task:a"}


def test_two_records_of_one_paper_become_one() -> None:
    owned = paper("a", "Tree Drafts", "spec", aid="2612.00001")
    taste = _after("open", "save", "more")
    taste.react(owned.card, "less", "fast")
    taste.settle(library(owned, groups={}))
    ((key, mark),) = taste.papers.items()
    assert key == "task:a"
    assert mark.opened_at
    assert (bool(mark.saved_at), mark.taste) == (True, -1)


def test_title_only_record_is_filled_in_once_the_paper_is_known() -> None:
    bare = outside("2612.00001", "Tree drafts.")
    taste = Taste()
    taste.react(bare, "save", "")
    sources = Sources()
    taste.recollect(sources)
    assert taste.papers[bare.key].card.title == "Tree drafts."
    sources._remember([_CARD])  # noqa: SLF001 -- 当作联网查到过
    taste.recollect(sources)
    assert taste.papers[bare.key].card.abstract == _CARD.abstract


# ---------- 存盘的文件 ----------


def test_one_damaged_record_does_not_take_the_others_with_it() -> None:
    good = _after("save").model_dump(mode="json")["papers"]
    broken = {
        "papers": good | {"arxiv:1": {"card": "?"}, "arxiv:2": None, "arxiv:3": {}}
    }
    assert Taste.model_validate(broken).saved() == [_CARD.key]


@pytest.mark.parametrize("stuck", [False, True])
def test_only_the_most_recent_glances_are_kept(
    monkeypatch: pytest.MonkeyPatch, *, stuck: bool
) -> None:
    """钟走得再粗，先后也不乱。"""
    if stuck:
        monkeypatch.setattr(time, "time", lambda: NOW)
    monkeypatch.setattr(memory, "_OPENED", 2)
    taste = _after("save")
    cards = [outside(f"2612.0001{i}", f"Paper {i}") for i in range(4)]
    for card in cards:
        taste.react(card, "open", "")
    assert set(taste.papers) == {_CARD.key, cards[2].key, cards[3].key}
