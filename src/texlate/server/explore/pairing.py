"""图表里的数配没配对：柱子写着 Student，引的却是表格里 Teacher 那一行。

数和引文都查得到，只有对象是反的。两个名字、两行数据都出现在同一块里才看得出来，其余的
程序判断不了，所以界面只说这个数印在引文里，不说这句话对。
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Final

from texlate.server.explore.widening import is_row
from texlate.server.schemas.blocks import (
    BarsBlock,
    ScatterBlock,
    StatsBlock,
    TableBlock,
)

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.schemas.blocks import Block, Cite

#: 名字里的词，连同紧跟着的数字；连字符后面多是型号，两边常写得不一样
_WORD: Final = re.compile(r"[^\W\d_]{3,}\d*")
#: 表格一行的行名：到第一个单独的数为止
_NAME: Final = re.compile(r"(?:(?!\s[^\w\s(\[]*\d).)*")


def mispaired(block: Block) -> Iterator[Cite]:
    """引错了行的出处：引的那一行写着别人的名字，自己的名字在别人引的那一行上。"""
    rows = [
        (_words(label), _words(_row_name(cite.quote)), cite)
        for label, cite in _labelled(block)
        if cite and cite.found and is_row(cite.quote)
    ]
    for mine, row, cite in rows:
        if mine & _words(cite.quote):
            continue
        near = [each for each in rows if each[2].paper == cite.paper]
        if any(row & label for label, _, _ in near) and any(
            mine & name for _, name, _ in near
        ):
            yield cite


def _labelled(block: Block) -> Iterator[tuple[str, Cite | None]]:
    """块里带名字的数，和它们的出处。"""
    if isinstance(block, BarsBlock):
        yield from ((f"{bar.label} {bar.group}", bar.cite) for bar in block.items)
    elif isinstance(block, StatsBlock):
        yield from ((stat.label, stat.cite) for stat in block.items)
    elif isinstance(block, ScatterBlock):
        yield from ((point.label, point.cite) for point in block.points)
    elif isinstance(block, TableBlock):
        for row in block.rows:
            for column, cell in zip(block.columns, row.cells, strict=False):
                yield f"{row.label} {column.label}", cell.cite


def _row_name(quote: str) -> str:
    found = _NAME.match(quote)
    return found[0] if found else ""


def _words(name: str) -> set[str]:
    return set(_WORD.findall(name.lower()))


__all__ = ["mispaired"]
