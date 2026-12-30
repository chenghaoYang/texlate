"""书架：一排一种理由，一篇只上一排，凑不够几篇的整排不要。"""

from __future__ import annotations

from time import tzset
from typing import TYPE_CHECKING, Any

import pytest
from explore_library import DAY, NOW, Shelf, library, outside, paper, reference

from texlate.server.explore.shelves import Row, shelves

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.explore.corpus import Corpus

_CITED = [f"2504.1000{i}" for i in range(5)]
_NEW = [f"2612.0000{i}" for i in range(4)]
_ALIKE = [f"2511.0000{i}" for i in range(4)]


def _library(**state: Any) -> Corpus:  # noqa: ANN401 -- 转交语料的可选字段
    refs = tuple(
        reference(f"DraftRoot{i}: Speculative Decoding", aid, mentions=9 - i)
        for i, aid in enumerate(_CITED)
    )
    return library(
        paper("a", "TreeDraft: Drafting Trees", "spec", refs=refs, opened=NOW - DAY),
        paper("b", "LineDraft: Drafting Lines", "spec", age=20),
        groups={},
        **state,
    )


def _shelf() -> Shelf:
    cards = [
        *(
            outside(x, f"DraftRoot{i}: Trees", "spec", days=500)
            for i, x in enumerate(_CITED)
        ),
        *(
            outside(x, f"NewDraft{i}: Trees", "spec", days=i)
            for i, x in enumerate(_NEW)
        ),
        *(
            outside(x, f"NearDraft{i}: Trees", "spec", days=60)
            for i, x in enumerate(_ALIKE)
        ),
    ]
    return Shelf(cards, fresh=_NEW, near={"task:a": [*_ALIKE, _NEW[0]]})


def _rows(
    corpus: Corpus | None = None,
    *taken: str,
    **options: Any,  # noqa: ANN401 -- 转交书架的可选项
) -> dict[str, Row]:
    rows = shelves(_shelf().desk(corpus or _library()), taken, **options)
    return {row.shelf.kind: row for row in rows}


def test_each_shelf_has_one_kind_of_reason_and_no_paper_twice() -> None:
    rows = _rows()
    assert list(rows) == ["fresh", "cocited", "similar"]
    for kind in ("cocited", "similar"):
        assert {why[0].kind for why in rows[kind].reasons.values()} == {kind}
    shown = [key for row in rows.values() for key in row.shelf.papers]
    assert len(shown) == len(set(shown))
    assert rows["cocited"].reasons["arxiv:2504.10000"][0].text == (
        "TreeDraft正文9次提到它"
    )


def test_what_a_story_already_tells_is_not_shelved_again() -> None:
    rows = _rows(None, "arxiv:2504.10000", *(f"arxiv:{aid}" for aid in _ALIKE[:2]))
    assert "arxiv:2504.10000" not in rows["cocited"].shelf.papers
    assert "similar" not in rows


def test_reading_on_names_the_paper_you_last_opened() -> None:
    shelf = _rows()["similar"].shelf
    assert (shelf.title, shelf.note) == ("接着TreeDraft往下读", "你昨天打开过它")
    english = _rows(_library(lang="en"))["similar"].shelf
    assert (english.title, english.note) == (
        "After TreeDraft",
        "You opened it yesterday",
    )


def test_new_paper_closest_to_a_wanted_one_says_it_is_because_of_that() -> None:
    corpus = _library()
    corpus.taste.react(outside("2611.00009", "LongReel: Videos", "video"), "more", "")
    cards = [
        outside("2612.00011", "Token Pruning for Long Videos", "video"),
        *(outside(aid, f"NewDraft{aid[-1]}: Trees", "spec") for aid in _NEW),
    ]
    (row,) = (
        row
        for row in shelves(Shelf(cards).desk(corpus), ())
        if row.shelf.kind == "fresh"
    )
    said = {key: why[0].text for key, why in row.reasons.items()}
    assert said.pop("arxiv:2612.00011") == "因为你想多看LongReel这样的"
    assert all("研究投机解码" in text for text in said.values())


def test_weekend_puts_new_papers_last() -> None:
    assert list(_rows(quiet=True)) == ["cocited", "similar", "fresh"]


@pytest.fixture
def zone(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch
) -> Iterator[None]:
    with monkeypatch.context() as patch:
        patch.setenv("TZ", request.param)
        tzset()
        yield
    tzset()


@pytest.mark.parametrize(
    ("zone", "day"),
    [("UTC", 23), ("America/New_York", 23), ("Asia/Shanghai", 24)],
    indirect=["zone"],
)
@pytest.mark.usefixtures("zone")
def test_shelf_says_when_the_last_check_was_long_ago(day: int) -> None:
    """日期按这台电脑的时区写，上海已经是第二天时别处还是前一天。"""
    assert _rows(checked=NOW - DAY)["fresh"].shelf.note.startswith("arXiv近14天")
    assert _rows(checked=NOW - 6 * DAY)["fresh"].shelf.note == (
        f"上次联网查到12月{day}日为止"
    )
