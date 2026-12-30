"""从精读里取用：某一节的各段，连同它们的出处。

每节写什么见 ``insight_prompt``。早期的精读读入时已换成同样的小节，只是没有关键数字和
图表。精读只有中文的。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Final

from texlate.server.explore.grounding import without_lost
from texlate.server.paper_insight import plain
from texlate.server.schemas.blocks import PapersBlock, ProseBlock, StatsBlock

if TYPE_CHECKING:
    from collections.abc import Iterator, Sequence

    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.schemas.blocks import Block, Cite, PaperPick
    from texlate.server.schemas.insight import SectionName

_MARK = re.compile(r"\s?\[(\d{1,2})\]")
#: 列表符号；星号后面没有空格的是加粗
_BULLET = re.compile(r"^\s*(?:[-*]|\d+\.)\s+")
#: 去掉角标后留在中文标点后面的空格
_GAP = re.compile(r"(?<=[，。；：、！？])\s+")
#: 方法一节的小标题：方法论文与评测、分析类论文的写法不同
_PROBLEM: Final = ("卡在哪", "问什么")
_INSIGHT: Final = ("关键观察", "发现什么")
_HOW: Final = ("办法", "怎么比")
_CHARTS: Final = frozenset({"bars", "lines", "scatter", "heatmap"})
#: 一个中文句子，连同句号后面的角标
_SENTENCE = re.compile(r"[^。]+(?:。(?:\s?\[\d{1,2}\])*|$)")


@dataclass(frozen=True, slots=True)
class Note:
    """一段带出处的文字；``text`` 里的 ``[1]`` 对应 ``cites`` 第一项。"""

    text: str
    heading: str = ""
    cites: list[Cite] = field(default_factory=list)

    @property
    def plain(self) -> str:
        """去掉角标与加粗的文字。"""
        return _GAP.sub("", plain(self.text))

    def sentences(self) -> list[Note]:
        """逐句拆开，各句带着自己的出处。"""
        parts = (match[0].strip() for match in _SENTENCE.finditer(self.text))
        return [_note(part, self.heading, self.cites) for part in parts if part]

    def shorter(self, limit: int) -> Note:
        """开头几个完整的句子，合起来不超过 ``limit`` 字；第一句就超了的只取第一句。"""
        first, *rest = self.sentences() or [self]
        for sentence in rest:
            if len(first.plain) + len(sentence.plain) > limit:
                break
            first = joined(first, sentence)
        return first


@dataclass(frozen=True, slots=True)
class Method:
    """方法一节的三段：要解决什么，关键观察是什么，怎么做；没写的为空。"""

    problem: Note | None
    insight: Note | None
    how: Note | None


def cited(text: str, cites: Sequence[Cite] = ()) -> Note:
    """一段文字，出处的角标接在末尾。"""
    marks = "".join(f"[{number}]" for number in range(1, len(cites) + 1))
    return Note(f"{text}{marks}", cites=list(cites))


def joined(one: Note, other: Note, between: str = "") -> Note:
    """接成一段，后一段的出处接着前一段往下编号。"""
    shift = len(one.cites)
    text = _MARK.sub(lambda mark: f"[{int(mark[1]) + shift}]", other.text)
    return Note(f"{one.text}{between}{text}", one.heading, one.cites + other.cites)


def notes(paper: LibraryPaper, name: SectionName) -> list[Note]:
    """某一节的各段，按写下的次序；出处的编号从 1 重新排。"""
    found = []
    for block in _blocks(paper, name):
        if not isinstance(block, ProseBlock):
            continue
        heading = ""
        for line in block.text.splitlines():
            if line.startswith("#"):
                heading = plain(line.lstrip("# "))
            elif text := _BULLET.sub("", line).strip():
                found.append(_note(text, heading, block.cites))
    return found


def _note(text: str, heading: str, cites: list[Cite]) -> Note:
    marks = [int(mark) for mark in _MARK.findall(text)]
    used = [mark for mark in dict.fromkeys(marks) if 0 < mark <= len(cites)]
    place = {mark: number for number, mark in enumerate(used, start=1)}

    def renumbered(match: re.Match[str]) -> str:
        number = place.get(int(match[1]))
        return f"[{number}]" if number else ""

    return Note(
        _MARK.sub(renumbered, text), heading, [cites[mark - 1] for mark in used]
    )


def conclusion(paper: LibraryPaper) -> list[str]:
    """精读的结论：头一段是一句话，后面写和谁比、什么条件、代价多大。"""
    return [note.plain for note in notes(paper, "claim")]


def method_of(paper: LibraryPaper) -> Method:
    """要解决什么、关键观察、怎么做；一个小标题下写了几行的并成一段。"""
    found: dict[str, Note] = {}
    for note in notes(paper, "method"):
        before = found.get(note.heading)
        found[note.heading] = joined(before, note) if before else note

    def under(headings: tuple[str, ...]) -> Note | None:
        return next((found[name] for name in headings if name in found), None)

    return Method(under(_PROBLEM), under(_INSIGHT), under(_HOW))


def stats_of(paper: LibraryPaper) -> StatsBlock | None:
    """一排关键数字，最要紧的在前；没有出处的不算。早期的精读没有。"""
    for block in _blocks(paper, "numbers"):
        if isinstance(block, StatsBlock):
            items = [item for item in block.items if item.cite]
            return block.model_copy(update={"items": items}) if items else None
    return None


def charts_of(paper: LibraryPaper) -> list[Block]:
    """证据一节里画出来的图。"""
    return [block for block in _blocks(paper, "evidence") if block.type in _CHARTS]


def relations_of(paper: LibraryPaper) -> Iterator[PaperPick]:
    """精读写下的、和库里哪几篇有关，以及怎样有关；由模型归纳，不是论文的说法。"""
    for block in _blocks(paper, "related"):
        if isinstance(block, PapersBlock):
            yield from block.items


def _blocks(paper: LibraryPaper, name: SectionName) -> list[Block]:
    """一节里的各块；精读里标着没找到出处的引文，不带到别处去。"""
    sections = paper.reading.sections if paper.reading else []
    return [
        without_lost(block)
        for each in sections
        if each.name == name
        for block in each.blocks
    ]


__all__ = [
    "Method",
    "Note",
    "charts_of",
    "cited",
    "conclusion",
    "joined",
    "method_of",
    "notes",
    "relations_of",
    "stats_of",
]
