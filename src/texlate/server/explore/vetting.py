"""图表里写的数都要查得到：查不到的柱子、点和格子去掉，名称、附注和标题去掉写着它的那一句。

主要的数应当写在所配的引文里，不在时至少要印在同一页。名称、附注和标题里多是条件，常印在
别的页，所引论文的任何地方都算；由图里的数四舍五入来的也算。
"""

from __future__ import annotations

import re
from functools import lru_cache
from typing import TYPE_CHECKING, Any, Final

from texlate.server.explore.backing import claims, placed
from texlate.server.explore.numerals import (
    claimed,
    drawn,
    numerals,
    printed,
    rounded,
    stated,
    telling,
)
from texlate.server.schemas.blocks import (
    BarsBlock,
    HeatmapBlock,
    LinesBlock,
    ScatterBlock,
    StatsBlock,
    TableBlock,
    TableCell,
    iter_cites,
)

if TYPE_CHECKING:
    from collections.abc import Callable, Collection, Iterator

    from texlate.server.explore.grounding import Sources
    from texlate.server.explore.numerals import Numeral
    from texlate.server.schemas.blocks import Block, Cite

#: 一项一项的内容放在哪个字段
_ROWS: Final = {
    StatsBlock: "items",
    BarsBlock: "items",
    ScatterBlock: "points",
    LinesBlock: "series",
    TableBlock: "rows",
}
#: 名称；去掉一句后什么也不剩的，整项去掉
_NAMES: Final = ("label", "name", "group")
_WORDS: Final = ("unit", "note")
_LETTER: Final = re.compile(r"[^\W\d_]")
_DIGIT: Final = re.compile(r"\d")
#: 一个分句连同后面的标点，括号里的自成一句；1,536 和 0.5 不断开
_CLAUSE: Final = re.compile(
    r"[（(][^（()）]*[）)]"
    r"|(?:[^，。；！？;（(\n,.]|[,.](?=\S))+(?:[，。；！？;\n]|[,.](?=\s|$))?\s*"
)
_EDGES: Final = " ,，、;；:：·\n"
#: 自己说明了是算出来的
_INFERRED: Final = re.compile(
    r"推断|推算|估算|换算|折算|estimated|inferred|extrapolated", re.IGNORECASE
)
#: 标题整个去掉时，用这么多项的名称代替
_TITLED: Final = 3


def vet(block: Block, sources: Sources) -> int:
    """去掉一张图表里没有依据的数和话，返回去掉了几处；不是图表的不动。"""
    if type(block) not in {*_ROWS, HeatmapBlock}:
        return 0
    chart = _Chart(block, sources)
    chart.check_numbers()
    chart.check_words()
    return chart.lost


@lru_cache(maxsize=128)
def _on_page(page: str) -> tuple[Numeral, ...]:
    """一页上的数；同一页常要查好几遍。"""
    return tuple(numerals(page))


class _Chart:
    """一张图表和它所引的原文；``lost`` 是去掉了几处。"""

    def __init__(self, block: Any, sources: Sources) -> None:  # noqa: ANN401 -- 几种图表共用
        self.lost = 0
        self._block, self._sources = block, sources

    # ---- 图上画的数 ----

    def check_numbers(self) -> None:
        """去掉没有依据的数。"""
        block = self._block
        if isinstance(block, TableBlock):
            for cell in self._parts():
                self._check_cell(cell)
        elif isinstance(block, HeatmapBlock):
            self._check_grid(block)
        elif isinstance(block, LinesBlock):
            self._check_lines(block)
        else:
            self._keep(
                block,
                _ROWS[type(block)],
                lambda item: self._backed(item.cite, claims(item, block)),
            )

    def _parts(self) -> list[Any]:
        """写着数的各个构件；折线和网格整张算一个。"""
        block = self._block
        if isinstance(block, TableBlock):
            return [cell for row in block.rows for cell in row.cells]
        if isinstance(block, LinesBlock | HeatmapBlock):
            return [block]
        return getattr(block, _ROWS[type(block)])

    def _check_cell(self, cell: TableCell) -> None:
        """数值格的每个数、文字格里的实测值，查不到就清空。"""
        said = claimed(cell.text)
        digits, letters = _DIGIT.findall(cell.text), _LETTER.findall(cell.text)
        numeric = len(digits) >= len(letters)
        wanted = telling(cell.text) or (said if numeric else [])
        if wanted and not self._backed(cell.cite, wanted, anywhere=not numeric):
            cell.text, cell.cite = "", None
            self.lost += 1

    def _check_lines(self, block: LinesBlock) -> None:
        """整图只有一处出处，每个点的横纵坐标都要印在那一页上。"""
        written = self._beside(block.cite)
        for line in block.series:
            self._keep(
                line, "points", lambda at: stated([*placed(at.x), drawn(at.y)], written)
            )
        block.series = [line for line in block.series if len(line.points) > 1]

    def _check_grid(self, block: HeatmapBlock) -> None:
        """每格都要印在那一页上；大半查不到时整张作废。"""
        written, filled, lost = self._beside(block.cite), 0, 0
        for row in block.values:
            for index, cell in enumerate(row):
                filled += cell is not None
                if cell is not None and not stated([drawn(cell, block.unit)], written):
                    row[index] = None
                    lost += 1
        if lost * 2 > filled:
            block.values = []
        self.lost += lost

    def _beside(self, cite: Cite | None) -> tuple[Numeral, ...]:
        """引文那一页上的数；出处没找到时没有。"""
        return _on_page(self._sources.around(cite)) if cite and cite.found else ()

    def _backed(
        self, cite: Cite | None, wanted: list[Numeral], *, anywhere: bool = False
    ) -> bool:
        """这些数写在引文里，或印在同一页上；``anywhere`` 为真时同一篇的别处也算。"""
        if cite is None or not cite.found:
            return False
        quoted = numerals(cite.quote)
        return all(
            stated([claim], quoted) or self._printed(claim, [cite], anywhere=anywhere)
            for claim in wanted
        )

    def _printed(
        self, claim: Numeral, cites: Collection[Cite], *, anywhere: bool
    ) -> bool:
        return any(
            printed(claim, page) for page in self._pages(cites, anywhere=anywhere)
        )

    def _pages(
        self, cites: Collection[Cite], *, anywhere: bool
    ) -> Iterator[tuple[Numeral, ...]]:
        """所引的各页上的数，``anywhere`` 为真时接着是所引各篇的其余各页。"""
        yield from map(self._beside, cites)
        for key in {cite.paper for cite in cites} if anywhere else ():
            if pages := self._sources.papers.get(key):
                yield from map(_on_page, pages.pages.values())

    # ---- 图上写的话 ----

    def check_words(self) -> None:
        """去掉名称、附注和标题里写着查不到的数的那几句。"""
        block = self._block
        self._cites = [cite for cite in iter_cites(block) if cite.found]
        self._quoted = [each for cite in self._cites for each in numerals(cite.quote)]
        self._drawn = [each for part in self._parts() for each in claims(part, block)]
        if isinstance(block, HeatmapBlock):
            if not all(map(self._proven, [*block.x_labels, *block.y_labels])):
                self._drop(block, "values")
        else:
            self._keep(block, _ROWS[type(block)], self._tidy)
        if isinstance(block, TableBlock) and not all(map(self._tidy, block.columns)):
            self._drop(block, "rows")
        self._tidy(block)
        title = self._proven(block.title)
        if title != block.title:
            block.title = title or self._subject()
            self.lost += 1

    def _tidy(self, part: Any) -> bool:  # noqa: ANN401 -- 几种构件共用
        """一项的名称和说明；名称去掉后什么也不剩时返回假。"""
        for field in (*_NAMES, *_WORDS):
            text = getattr(part, field, "")
            kept = self._proven(text)
            if text and not kept and field in _NAMES:
                return False
            if kept != text:
                setattr(part, field, kept)
                self.lost += 1
        return True

    def _proven(self, text: str) -> str:
        """去掉写着查不到的数的分句；自己说明是推算的照留。"""
        if _INFERRED.search(text) or all(map(self._known, telling(text))):
            return text
        kept = (
            part
            for part in _CLAUSE.findall(text)
            if all(map(self._known, telling(part)))
        )
        return "".join(kept).strip(_EDGES)

    def _known(self, claim: Numeral) -> bool:
        return (
            stated([claim], self._quoted)
            or rounded(claim, self._drawn)
            or self._printed(claim, self._cites, anywhere=True)
        )

    def _subject(self) -> str:
        """前几项的名称，用来代替去掉的标题。"""
        block = self._block
        names = (
            block.y_labels
            if isinstance(block, HeatmapBlock)
            else [
                getattr(item, "name", "") or item.label
                for item in getattr(block, _ROWS[type(block)])
            ]
        )
        return " · ".join(dict.fromkeys(names[:_TITLED]))

    def _drop(self, block: HeatmapBlock | TableBlock, field: str) -> None:
        """行名或列名都说不清的，整张作废。"""
        setattr(block, field, [])
        self.lost += 1

    def _keep(self, part: Any, field: str, good: Callable[[Any], bool]) -> None:  # noqa: ANN401 -- 几种构件共用
        """只留下说得过去的几项。"""
        items = getattr(part, field)
        kept = [item for item in items if good(item)]
        setattr(part, field, kept)
        self.lost += len(items) - len(kept)


__all__ = ["vet"]
