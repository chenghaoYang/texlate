"""图上要画的一组数：太多时挑哪几个，每个数各印在哪一行，画成台阶还是柱。

每个数都按各处一样的口径核对过出处才成一组，有一个对不上就整组不要。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Final, Literal

from texlate.server.explore.blockio import Sources, read_block
from texlate.server.explore.excerpt import width
from texlate.server.explore.stories.finding import NUMBER
from texlate.server.explore.stories.labels import readable_name
from texlate.server.explore.stories.measures import better
from texlate.server.explore.stories.printed import printed_rows
from texlate.server.schemas.blocks import Bar, BarsBlock, ProseBlock, iter_cites
from texlate.server.schemas.explore import CoverValue

if TYPE_CHECKING:
    from texlate.server.evidence import Pages
    from texlate.server.explore.numerals import Numeral
    from texlate.server.explore.stories.series import Series
    from texlate.server.schemas.blocks import Block, Cite

_TEXT: Final = {
    "column": "数取自表{number}的“{head}”。",
    "table": "数取自表{number}。",
    "best": "表{number}里有这个数的一共{count}个，这里画的是最{side}的{most}个。",
    "best_and": "表{number}里有这个数的一共{count}个，这里画的是最{side}的{most}个，"
    "和标题说的这个。",
    "near": "表{number}里有这个数的一共{count}个，这里画的是和标题说的这个最接近的{most}个。",
    "sizes": "表{number}里一共测了{count}档，这里画了其中{most}档。",
    "high": "高",
    "low": "低",
}
#: 最多画几个
_MOST: Final = 6
#: 最矮的一级不超过最高的几成，才看得出高低
_LEVEL: Final = 0.8
#: 封面上一级台阶的名字最宽这么多，以汉字计
_LABEL: Final = 14

#: 一个数的数字部分；``.512`` 省了前面的零
DIGITS = re.compile(rf"{NUMBER}|\.\d+")
_ARROWS = re.compile(r"\s*[↑↓]")
#: 表头末尾括号里的单位，另外写着
_ASIDE = re.compile(r"\s*[(\[（][^()\[\]（）]*[)\]）]\s*$")


@dataclass(frozen=True, slots=True)
class Quantity:
    """一组数量的是什么：论点里的叫法、单位的写法，和单位的种类。"""

    name: str
    unit: str
    kind: str

    def better(self, head: str) -> Literal["", "higher", "lower"]:
        """越高还是越低好；看不出来时为空。"""
        return better(self.name, head, self.kind)


@dataclass(frozen=True, slots=True)
class Choice:
    """``series`` 里要画的几项，各叫什么；``fewer`` 说明为什么没有全画。"""

    series: Series
    labels: list[str]
    fewer: str = ""


@dataclass(frozen=True, slots=True)
class Group:
    """核对过的一组数，都取第 ``at`` 格；``block`` 是把它们画成柱的样子。"""

    choice: Choice
    at: int
    what: Quantity
    block: BarsBlock

    @property
    def cites(self) -> list[Cite]:
        """各项的出处。"""
        return [bar.cite for bar in self.block.items if bar.cite]

    @property
    def steep(self) -> bool:
        """高低分明、名字也不长，摆得上封面。"""
        values = [bar.value for bar in self.block.items]
        return min(values) <= max(values) * _LEVEL and all(
            width(label) <= _LABEL for label in self.choice.labels
        )

    def values(self, headline: str) -> list[CoverValue]:
        """封面上的几级台阶，写法照 ``headline``。"""
        numbers = numbers_at(self.choice.series, self.at)
        return [
            CoverValue(
                label=bar.label,
                value=bar.value,
                shown=shown_as(headline, number),
                lead=bar.highlight,
                cite=cite,
            )
            for bar, number, cite in zip(
                self.block.items, numbers, self.cites, strict=True
            )
        ]


def numbers_at(series: Series, at: int) -> list[Numeral]:
    """这几项的第 ``at`` 格各写着什么数。"""
    return [cell.number for cell in series.cells(at) if cell.number]


def shown_as(headline: str, number: Numeral) -> str:
    """照标题的写法写另一个数：「728×」换成「9×」。"""
    found = DIGITS.search(number.text)
    digits = found[0] if found else ""
    whole = f"0{digits}" if digits.startswith(".") else digits
    return DIGITS.sub(whole, headline, count=1)


# ---------- 挑哪几个 ----------


def chosen(series: Series, labels: list[str], what: Quantity) -> Choice | None:
    """太多时，规模均匀地取，做法取最好的几个，标题说的那个总在；名字分不清时为空。

    看不出越高还是越低好的，取和标题那个最接近的：说成最好的，留下的可能正是最差的。
    """
    count = len(series.picked)
    if not all(labels) or len({*labels}) != count:
        return None
    if count <= _MOST:
        return Choice(series, labels)
    kept, note = _evenly(series) if series.scale else _best(series, what)
    places = sorted({*kept, series.lead})
    fewer = replace(
        series,
        picked=tuple(series.picked[n] for n in places),
        labels=tuple(series.labels[n] for n in places),
        lead=places.index(series.lead),
    )
    text = note.format(number=series.sheet.table.number, count=count, most=len(kept))
    return Choice(fewer, [labels[n] for n in places], text)


def _evenly(series: Series) -> tuple[set[int], str]:
    last = len(series.picked) - 1
    kept = {round(n * last / (_MOST - 1)) for n in range(_MOST)}
    if series.lead not in kept:
        # 两头留着，让离它最近的一档让位。
        near = min(kept - {0, last}, key=lambda n: abs(n - series.lead))
        kept = kept - {near} | {series.lead}
    return kept, _TEXT["sizes"]


def _best(series: Series, what: Quantity) -> tuple[set[int], str]:
    side = what.better(series.about(series.at))
    values = [number.value for number in numbers_at(series, series.at)]
    if not side:
        lead = series.lead
        near = sorted(
            range(len(values)), key=lambda n: (n != lead, abs(values[n] - values[lead]))
        )
        return {*near[:_MOST]}, _TEXT["near"].replace("{most}", str(_MOST - 1))
    low = side == "lower"
    order = sorted(range(len(values)), key=values.__getitem__, reverse=not low)
    inside = series.lead in order[:_MOST]
    note = _TEXT["best" if inside else "best_and"]
    side = _TEXT["low" if low else "high"]
    return {*order[: _MOST - (not inside)]}, note.replace("{side}", side)


# ---------- 核对 ----------


@dataclass(frozen=True, slots=True)
class Source:
    """一篇论文的原文；``near`` 是论点引的那一页。"""

    paper: str
    pages: Pages
    near: int

    def group(self, choice: Choice, at: int, what: Quantity) -> Group | None:
        """``choice`` 的第 ``at`` 格画成一组；有一个数没有印着，或说不清量的是什么时为空。"""
        series, head = choice.series, choice.series.about(at)
        cells, numbers = series.cells(at), numbers_at(series, at)
        title = what.name or _titled(series, at)
        if not title or any(number.part for number in numbers):
            return None
        table = series.sheet.table
        rows = {cell.row for cell in cells}
        cites = printed_rows(self.paper, self.pages, table, rows, self.near)
        if cites is None:
            return None
        note = _TEXT["column" if head else "table"].format(
            number=table.number, head=_ARROWS.sub("", head)
        )
        block = BarsBlock(
            type="bars",
            title=title,
            unit=what.unit,
            better=what.better(head),
            items=[
                Bar(
                    label=label,
                    value=number.value,
                    highlight=n == series.lead,
                    cite=cites[cell.row].model_copy(),
                )
                for n, (label, cell, number) in enumerate(
                    zip(choice.labels, cells, numbers, strict=True)
                )
            ],
            note=note + choice.fewer,
        )
        good = self.checked(block)
        return Group(choice, at, what, good) if isinstance(good, BarsBlock) else None

    def checked(self, block: Block) -> Block | None:
        """按各处一样的口径再核对一遍；有一处引文找不到，或数对不上时为空。"""
        sources = Sources(papers={self.paper: self.pages})
        found = read_block(block.model_dump(), sources)
        cites = iter_cites(found)
        # 正文里的表号、规模不在引文里，不算对不上；图里的每个数都要在。
        strict = not isinstance(block, ProseBlock)
        sound = len(cites) == len(iter_cites(block)) and all(
            cite.found
            and cite.page
            and (cite.numbers or not strict)
            and not any(said.why for said in cite.said)
            for cite in cites
        )
        return found if sound else None


def _titled(series: Series, at: int) -> str:
    """论点没说这一列叫什么时，照表头写；在哪一组里也写上。"""
    if not series.head(at):
        return ""
    entries = (*series.shared(at), *series.sheet.heads[at])
    names = (readable_name(entry, "") for entry in entries)
    plain = (_ASIDE.sub("", _ARROWS.sub("", name)).strip() for name in names)
    return " · ".join(dict.fromkeys(filter(None, plain)))


__all__ = [
    "DIGITS",
    "Choice",
    "Group",
    "Quantity",
    "Source",
    "chosen",
    "numbers_at",
    "shown_as",
]
