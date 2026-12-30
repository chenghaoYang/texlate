"""排一期：每种版式至多一则，主角不重样，引文对不上的换下一则。"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from time import tzset
from typing import TYPE_CHECKING, Any

import pytest
from explore_library import Shelf, library, paper
from plot_kit import PAGE, story, table, tables_of, told
from story_kit import desk_of

from texlate.server.evidence import Pages
from texlate.server.explore import compose as compose_mod
from texlate.server.explore.arrivals import announcement, latest
from texlate.server.explore.compose import compose, running_order
from texlate.server.explore.originals import Originals
from texlate.server.explore.stories.desk import Draft
from texlate.server.explore.stories.proof import proven
from texlate.server.schemas.blocks import Cite, ProseBlock, QuoteBlock

if TYPE_CHECKING:
    from collections.abc import Iterator
    from pathlib import Path

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.stories.desk import Desk, Format

    type Newsroom = dict[Format, list[Draft]]

_PAGE = "We find that tree drafts accept 3.3 tokens per step, which is far more than lines do."
_QUOTE = "tree drafts accept 3.3 tokens per step"
#: 美国夏令时期间早一个小时
_SUMMER = 8


def _draft(kind: Format, about: str, *leads: str, quote: str = _QUOTE) -> Draft:
    cite = Cite(paper="task:a", page=1, quote=quote)
    return Draft(
        format=kind,
        title=about,
        dek="",
        papers=["task:a"],
        blocks=[ProseBlock(type="prose", text="每步收 3.3 个。[1]", cites=[cite])],
        about=about,
        teaser=f"读{about}",
        leads=list(leads),
    )


def _corpus() -> Corpus:
    return library(paper("a", "TreeDraft", "spec"), groups={})


@pytest.fixture
def newsroom(monkeypatch: pytest.MonkeyPatch) -> Newsroom:
    """各版式待选的草稿；原文只有一页。"""
    waiting: Newsroom = {}

    def source(kind: Format) -> Any:  # noqa: ANN401 -- 与真的来源一样，收下编辑台给出草稿
        return lambda _desk: iter(waiting.get(kind, []))

    async def pages(*_args: object) -> Pages:
        return Pages({1: _PAGE})

    sources = {kind: source(kind) for kind in running_order(quiet=False)}
    monkeypatch.setattr(compose_mod, "_SOURCES", sources)
    monkeypatch.setattr(Originals, "pages", pages)
    return waiting


async def _compose(corpus: Corpus | None = None, **before: list[str]) -> list[str]:
    desk: Desk = Shelf([]).desk(corpus or _corpus())
    kinds = running_order(quiet=False)
    originals = Originals(None)  # ty: ignore[invalid-argument-type] -- 原文由夹具给出
    drafts = await compose(originals, desk, kinds, **before)
    return [draft.about for draft in drafts]


# ---------- 取舍 ----------


@pytest.mark.asyncio
async def test_each_format_appears_once_in_running_order(newsroom: Newsroom) -> None:
    newsroom["gap"] = [_draft("gap", "空白")]
    newsroom["cover"] = [_draft("cover", "封面一"), _draft("cover", "封面二")]
    assert await _compose() == ["封面一", "空白"]


@pytest.mark.asyncio
async def test_a_paper_leads_only_one_story(newsroom: Newsroom) -> None:
    newsroom["cover"] = [_draft("cover", "封面", "task:a")]
    newsroom["number"] = [
        _draft("number", "同一篇的数字", "task:a"),
        _draft("number", "另一篇的数字", "task:b"),
    ]
    assert await _compose() == ["封面", "另一篇的数字"]
    assert await _compose(leads=["task:a"]) == ["另一篇的数字"]


@pytest.mark.asyncio
async def test_told_and_unwanted_stories_give_way_to_the_next(
    newsroom: Newsroom,
) -> None:
    corpus = _corpus()
    card = corpus.papers["task:a"].card
    corpus.taste.react(card, "less", "")
    newsroom["cover"] = [
        _draft("cover", "昨天讲过"),
        _draft("cover", "不想看", "task:a"),
        _draft("cover", "新的一则"),
    ]
    assert await _compose(corpus, told=["昨天讲过"]) == ["新的一则"]


@pytest.mark.asyncio
async def test_story_whose_quote_is_not_in_the_paper_is_replaced(
    newsroom: Newsroom,
) -> None:
    wrong = "a sentence that the paper never contained anywhere"
    newsroom["number"] = [
        _draft("number", "引文对不上", quote=wrong),
        _draft("number", "引文对得上"),
    ]
    newsroom["cover"] = [_draft("cover", "全都对不上", quote=wrong)]
    assert await _compose() == ["引文对得上"]


# ---------- 配图 ----------


@pytest.mark.asyncio
async def test_a_number_goes_out_with_its_table_or_else_without(
    newsroom: Newsroom, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    claim, quote = "准确率达到 81.2%，时延只有 95 ms。", "TreeDraft 81.2 95"
    rows = ("Alpha & 61.2 & 412", "Beta & 70.4 & 388", "TreeDraft & 81.2 & 95")
    body = "\n".join(rf"{row}\\" for row in rows)
    found = tables_of(tmp_path, table("lcc", r"Method & Acc. (\%) & ms\\", body))
    printed = "\n".join(row.replace(" & ", "   ") for row in rows)
    broken = False

    async def pages(*_args: object) -> Pages:
        return Pages({PAGE: printed})

    async def tables(*_args: object) -> object:
        if broken:
            raise RuntimeError
        return found

    monkeypatch.setattr(Originals, "pages", pages)
    monkeypatch.setattr(Originals, "tables", tables)
    desk = desk_of(told(claim, quote))
    originals = Originals(None)  # ty: ignore[invalid-argument-type] -- 原文由替身给出

    newsroom["number"] = [story(claim, quote)]
    (draft,) = await compose(originals, desk, ["number"])
    assert [value.shown for value in draft.values] == ["61.2%", "70.4%", "81.2%"]
    broken = True
    newsroom["number"] = [story(claim, quote)]
    (draft,) = await compose(originals, desk, ["number"])
    assert (draft.title, draft.values) == ("81.2%", [])


# ---------- 核对引文 ----------


def test_quote_is_trimmed_to_the_part_the_paper_really_says() -> None:
    draft = _draft("number", "数字", quote=f"{_QUOTE} on every benchmark")
    found = proven(draft, {"task:a": Pages({1: _PAGE})})
    assert found is not None
    (block,) = found.blocks
    assert isinstance(block, ProseBlock)
    assert (block.cites[0].quote, block.cites[0].found) == (_QUOTE, True)


def test_quoted_sentence_is_shown_whole_when_part_of_it_checks_out() -> None:
    cite = Cite(paper="task:a", page=1, quote=_QUOTE)
    shown = f"We find that {_QUOTE} [1]."
    draft = _draft("versus", "对比")
    draft.blocks = [QuoteBlock(type="quote", text=shown, cite=cite)]
    pages = {"task:a": Pages({1: _PAGE})}
    found = proven(draft, pages)
    assert found is not None
    (block,) = found.blocks
    assert isinstance(block, QuoteBlock)
    assert block.text == shown
    cite.quote = "nothing of the kind is written in this paper"
    assert proven(draft, pages) is None


def test_story_without_quotes_needs_no_proof() -> None:
    draft = _draft("gap", "空白")
    draft.blocks = [ProseBlock(type="prose", text="两边都没有谈到。")]
    assert proven(draft, {}) == draft


# ---------- 什么时候有新论文 ----------


@pytest.fixture
def _beijing(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("TZ", "Asia/Shanghai")
    tzset()
    yield
    monkeypatch.undo()
    tzset()


@pytest.mark.usefixtures("_beijing")
def test_new_papers_come_out_on_weekday_mornings() -> None:
    monday = date(2026, 12, 28)
    week = [announcement(monday + timedelta(days=n)) for n in range(7)]
    assert [found and found.hour for found in week] == [9, 9, 9, 9, 9, None, None]
    summer = announcement(date(2026, 7, 1))
    assert summer is not None
    assert summer.hour == _SUMMER


@pytest.mark.usefixtures("_beijing")
def test_last_announcement_before_the_weekend_holds_until_monday_morning() -> None:
    friday = announcement(date(2026, 12, 25))
    assert friday is not None
    early = datetime(2026, 12, 28, 8, 59).astimezone()
    assert latest(early) == friday
    assert latest(early + timedelta(minutes=1)) == friday + timedelta(days=3)


def test_weekend_leads_with_gaps_and_primers() -> None:
    assert running_order(quiet=True)[:3] == ("cover", "gap", "primer")
    assert set(running_order(quiet=True)) == set(running_order(quiet=False))
