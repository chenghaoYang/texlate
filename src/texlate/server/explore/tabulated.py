"""一篇论文里的全部表格：里面的数和字先读好，供引文来对。

表格读自 LaTeX 源码，形状与重排阅读里的相同。卡片离开了论文，引文、脚注和交叉引用点了
也没有地方可去，所以这里只留文字；行名就是一处引文时，留下作者和年份。
"""

from __future__ import annotations

import asyncio
import re
from collections import OrderedDict, defaultdict
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final, NamedTuple

from texlate.server._common import task_file_path
from texlate.server.explore.numerals import is_value, numerals
from texlate.server.explore.passages import readable
from texlate.server.reading.document import build_document, walk
from texlate.server.reading.grid import grid_of
from texlate.server.reading.inline import plain, trim
from texlate.server.reading.pages import letters
from texlate.server.reading.paper import open_paper, read_translations, spans_of

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator, Mapping
    from pathlib import Path

    from texlate.server.explore.numerals import Numeral
    from texlate.server.reading.blocks import Block
    from texlate.server.reading.fragments import Inline
    from texlate.server.reading.grid import Place, Spot
    from texlate.server.reading.paper import Paper
    from texlate.server.routers.deps import AppDeps

#: 参考文献，按键名查。
type _Works = Mapping[str, Mapping[str, Any]]

_CACHED_PAPERS: Final = 32
_DIGIT: Final = re.compile(r"\d")


class Printed(NamedTuple):
    """表里印着的一个数，写在第几行第几格。"""

    number: Numeral
    place: Place


@dataclass(frozen=True, slots=True)
class Table:
    """一张表。

    ``owner`` 是带着题注的浮动体，散在正文里的表为空；``letters`` 是每一格的字母和数字。
    """

    block: Block
    owner: Block
    grid: list[list[Spot]]
    letters: Mapping[Place, str]
    #: 数值格里的数，照印出来的先后。抄一行时，它们一个也不会漏。
    values: list[Printed]
    #: 同样这些数，一列一列地排：分栏的页提取文字时常把表格读成这样。
    down: list[Printed]
    #: 每行其余的数，写在行名、说明或合并的格子里：抄的时候可能略去，先后也说不准。
    others: Mapping[int, list[Printed]]

    @property
    def head(self) -> int:
        """表头行数。"""
        return self.block["head"]

    def near(self, rows: frozenset[int]) -> list[int]:
        """这几行，连同表头和紧挨着的、没有数值的行，那多半是组名。"""
        valued = {value.place[0] for value in self.values}
        first, last = min(rows), max(rows)
        while first > 0 and first - 1 not in valued:
            first -= 1
        while last + 1 < len(self.grid) and last + 1 not in valued:
            last += 1
        return [*range(min(self.head, first)), *range(first, last + 1)]

    def is_title(self, row: int) -> bool:
        """整行只写着一组的名字。"""
        spots = self.grid[row]
        return (
            sum(self._written(spot) for spot in spots) == 1
            and all(spot.row == row for spot in spots)
            and len(self.block["align"]) > 1
            and all(value.place[0] != row for value in self.values)
        )

    def named(self, row: int) -> int:
        """这一行的名字写在哪一行：第一格空着时，说的还是上面那一行。"""
        above = (r for r in range(row, -1, -1) if self._written(self.grid[r][0]))
        return next(above, row)

    def _written(self, spot: Spot) -> bool:
        return "en" in self.block["rows"][spot.row]["cells"][spot.cell]


_tables: OrderedDict[tuple[str, int], list[Table]] = OrderedDict()


async def load_tables(deps: AppDeps, row: dict[str, Any]) -> list[Table]:
    """一篇论文里的全部表格，按发布修订复用。

    没有 LaTeX 源码时为空，源码读不完时抛 ``TooComplexError``。
    """
    task_id, rev = str(row["id"]), int(row.get("published_rev") or 0)
    key = (task_id, rev)
    if key not in _tables:
        spans = spans_of(deps.store.chunks.all_chunks(task_id))
        dual = task_file_path(deps, task_id, "dual_json")
        paper = await asyncio.to_thread(open_paper, deps.task_dir(task_id), row, spans)
        _tables[key] = (
            await asyncio.to_thread(read_tables, paper, dual) if paper else []
        )
        while len(_tables) > _CACHED_PAPERS:
            _tables.popitem(last=False)
    _tables.move_to_end(key)
    return _tables[key]


def read_tables(paper: Paper, dual: Path | None) -> list[Table]:
    """按正文顺序读出每张表；``dual`` 是译本，题注和格子的译文从那里来。"""
    document = build_document(paper, read_translations(dual), {})
    works = {work["key"]: work for work in document["references"]}
    owners: dict[str, Block] = {}
    for block in walk(document["blocks"]):
        if block["type"] == "float":  # 一层套一层时，以最里面的为准
            owners |= {inner["id"]: block for inner in walk(block["blocks"])}
    return [
        _read(block, owners.get(block["id"], {}), works)
        for block in walk(document["blocks"])
        if block["type"] == "table"
    ]


def numbers(text: str) -> list[Numeral]:
    """用数字写的数；英文写出的 one、two 不算。"""
    return [number for number in numerals(text) if _DIGIT.search(number.text)]


def _read(block: Block, owner: Block, works: _Works) -> Table:
    rows = [
        row | {"cells": [_cell(cell, works) for cell in row["cells"]]}
        for row in block["rows"]
    ]
    if caption := owner.get("caption"):
        empty = {"seq": None, "en": [], "zh": None}
        owner = {**owner, "caption": empty | _bare(caption, works)}
    grid = grid_of(rows)
    lines = {
        (at, number): _lines(cell.get("en", []))
        for at, row in enumerate(rows)
        for number, cell in enumerate(row["cells"])
    }
    values: list[tuple[Spot, Printed]] = []
    others: dict[int, list[Printed]] = defaultdict(list)
    for at, spots in enumerate(grid):
        own = [spot for spot in spots if spot.row == at]
        # 合并的格子印在它那几行的中间，一格两行而旁边一行时也对不齐：先后都说不准
        valued = [
            spot
            for spot in own
            if at >= block["head"]
            and spot.last == at
            and all(map(is_value, lines[spot.place]))
        ]
        tall = max((len(lines[spot.place]) for spot in valued), default=0)
        steady = [spot for spot in valued if len(lines[spot.place]) == tall]
        values += [
            (spot, Printed(number, spot.place))
            for depth in range(tall)
            for spot in steady
            for number in numbers(lines[spot.place][depth])
        ]
        for spot in own:
            if spot in steady:
                continue
            marks = [
                Printed(number, spot.place)
                for line in lines[spot.place]
                for number in numbers(line)
            ]
            for covered in range(at, spot.last + 1):
                others[covered] += marks
    down = sorted(values, key=lambda value: (value[0].column, value[0].row))
    return Table(
        block=block | {"rows": rows},
        owner=owner,
        grid=grid,
        letters={place: letters(" ".join(text)) for place, text in lines.items()},
        values=[printed for _, printed in values],
        down=[printed for _, printed in down],
        others=others,
    )


def _cell(cell: Mapping[str, Any], works: _Works) -> dict[str, Any]:
    """一格的两种文字和外观；空的一侧不写。"""
    kept = {key: value for key, value in cell.items() if key not in {"en", "zh", "seq"}}
    return kept | _bare(cell, works)


def _bare(text: Mapping[str, Any], works: _Works) -> dict[str, list[Inline]]:
    """两种文字各自去掉引文和脚注；空的一侧不写。"""
    sides = {
        side: trim(_bared(text[side], works, side))
        for side in ("en", "zh")
        if text.get(side)
    }
    return {side: parts for side, parts in sides.items() if parts}


def _bared(parts: Iterable[Inline], works: _Works, side: str) -> list[Inline]:
    out: list[Inline] = []
    for part in parts:
        if isinstance(part, str):
            out.append(part)
            continue
        match part["type"]:
            case "cite" if text := _credit(part, works, side):
                out.append(text)
            case "cite" | "note":
                if out and isinstance(out[-1], str):  # 与前面的词隔开的那个空格
                    out[-1] = out[-1].rstrip()
            case "chunk":
                out += _bared(part["children"], works, side)
            case "ref":
                shown = part.get("children") or [part.get("text", "")]
                out += _bared(shown, works, side)
            case _ if "children" in part:
                if inner := _bared(part["children"], works, side):
                    out.append(part | {"children": inner})
            case _:
                out.append(part)
    return out


def _credit(cite: Mapping[str, Any], works: _Works, side: str) -> str:
    """写在句子里的引文说的是谁；放在括号里的不算句子的一部分，为空。"""
    shown = []
    for work in (works[key] for key in cite["keys"] if key in works):
        name, year = work["name"][side] or work["name"]["en"], work["year"]
        match cite["style"]:
            case "text":
                shown.append(f"{name} ({year})" if name and year else name)
            case "author":
                shown.append(name)
            case "year":
                shown.append(year)
    return ", ".join(filter(None, shown))


def _lines(parts: Iterable[Inline]) -> list[str]:
    """一格的文字，印成几行就有几段。"""
    lines: list[list[Inline]] = [[]]
    for part in _opened(parts):
        if isinstance(part, dict) and part["type"] == "break":
            lines.append([])
        else:
            lines[-1].append(part)
    return [readable(plain(line), {}) for line in lines]


def _opened(parts: Iterable[Inline]) -> Iterator[Inline]:
    """拆开里面有换行的样式，换行就都在最外层。"""
    for part in parts:
        inner = part.get("children") if isinstance(part, dict) else None
        if inner and any(isinstance(p, dict) and p["type"] == "break" for p in inner):
            yield from _opened(inner)
        else:
            yield part


__all__ = ["Printed", "Table", "load_tables", "numbers", "read_tables"]
