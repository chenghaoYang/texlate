"""从精读里取用：每段带着自己的出处，编号随取用的部分重排。"""

from __future__ import annotations

from typing import TYPE_CHECKING

from explore_library import paper

from texlate.server.explore.notes import (
    Note,
    cited,
    conclusion,
    joined,
    method_of,
    notes,
    stats_of,
)
from texlate.server.schemas.blocks import Cite, ProseBlock, Stat, StatsBlock
from texlate.server.schemas.insight import InsightReading, InsightSection, SectionName

if TYPE_CHECKING:
    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.schemas.blocks import Block

_CITES = [Cite(page=page, quote=f"quote {page}", found=True) for page in (3, 5, 8)]


def _read(name: SectionName, *blocks: Block) -> LibraryPaper:
    section = InsightSection(name=name, blocks=list(blocks))
    read = InsightReading(status="done", sections=[section], model="test")
    return paper("a", "TreeDraft", reading=read)


def _prose(text: str) -> ProseBlock:
    return ProseBlock(type="prose", text=text, cites=_CITES)


def _pages(note: Note) -> list[int | None]:
    return [cite.page for cite in note.cites]


def test_each_line_keeps_only_its_own_sources() -> None:
    text = "### 推断\n- 快了三倍[3]，也更省[1]\n- 没有出处的一条\n\n### 作者承认\n1. 只测了视频[9]"
    first, second, third = notes(_read("trust", _prose(text)), "trust")
    assert (first.text, _pages(first)) == ("快了三倍[1]，也更省[2]", [8, 3])
    assert (first.heading, third.heading) == ("推断", "作者承认")
    assert second.cites == []
    assert third.text == "只测了视频"


def test_a_source_that_was_not_found_goes_no_further() -> None:
    """精读里标着没找到出处的引文，别处取用时当作没有。"""
    lost = Cite(quote="nowhere in the paper")
    block = ProseBlock(
        type="prose", text="快了三倍[1]，也更省[2]", cites=[lost, *_CITES]
    )
    (note,) = notes(_read("trust", block), "trust")
    assert (note.text, _pages(note)) == ("快了三倍，也更省[1]", [3])
    assert block.cites[0] == lost
    items = [Stat(value="3×", label="提速", cite=cite) for cite in (lost, _CITES[0])]
    found = stats_of(_read("numbers", StatsBlock(type="stats", items=items)))
    assert found is not None
    assert [item.cite for item in found.items] == [_CITES[0]]


def test_shortened_note_is_whole_sentences_with_their_sources() -> None:
    note = Note("先看目标。[1] 再看代价。[2] 最后看边界。[3]", cites=_CITES)
    short = note.shorter(10)
    assert (short.plain, _pages(short)) == ("先看目标。再看代价。", [3, 5])
    assert note.shorter(1).plain == "先看目标。"


def test_joining_notes_renumbers_the_second() -> None:
    both = joined(cited("甲。", _CITES[:1]), cited("乙。", _CITES[1:]))
    assert (both.text, _pages(both)) == ("甲。[1]乙。[2][3]", [3, 5, 8])


def test_method_reads_both_ways_of_naming_its_steps() -> None:
    method = "### 卡在哪\n太慢。[1]\n\n### 办法\n- 先猜[2]\n- 再验[3]"
    found = method_of(_read("method", _prose(method)))
    assert found.problem is not None
    assert found.problem.plain == "太慢。"
    assert found.how is not None
    assert (found.how.text, _pages(found.how)) == (
        "先猜[1]再验[2]",
        [5, 8],
    )
    assert found.insight is None
    study = method_of(
        _read("method", _prose("### 问什么\n会不会忘。\n### 怎么比\n换题。"))
    )
    assert study.problem is not None
    assert study.how is not None
    assert (study.problem.plain, study.how.plain) == ("会不会忘。", "换题。")


def test_numbers_without_a_source_are_left_out() -> None:
    known = Stat(value="3.3", unit="×", label="加速", cite=_CITES[0])
    stats = StatsBlock(type="stats", items=[Stat(value="9", label="自评"), known])
    found = stats_of(_read("numbers", stats))
    assert found is not None
    assert [item.label for item in found.items] == ["加速"]
    unsourced = StatsBlock(type="stats", items=[Stat(value="9", label="自评")])
    assert stats_of(_read("numbers", unsourced)) is None


def test_paper_without_a_reading_has_nothing_to_take() -> None:
    bare = paper("a", "TreeDraft")
    assert (conclusion(bare), notes(bare, "trust"), stats_of(bare)) == ([], [], None)
