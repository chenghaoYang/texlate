r"""``tabular`` → 行与单元格：合并单元格、表头、横线与对齐方式都还原成数据。

单元格的文字仍按源码区间读取，已经翻译的部分用译文。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from itertools import accumulate
from typing import TYPE_CHECKING, Any, Final

from texlate.latex.chars import ws_skip
from texlate.server.reading.brackets import match_brace
from texlate.server.reading.environments import read_arguments, spec_of
from texlate.server.reading.inline import plain

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping

    from texlate.server.reading.environments import EnvSpec, Span
    from texlate.server.reading.outline import Env
    from texlate.server.reading.texts import TextReader

type Cell = dict[str, Any]

_TOKEN: Final = re.compile(
    r"\\\\(?:\*)?(?:[ \t]*\[[^\]\n]*\])?|\\tabularnewline(?![A-Za-z@])"
    r"|\\(begin|end)\s*\{[^{}]*\}|\\.|[{}&]",
    re.DOTALL,
)
#: 行首的横线与底色命令 → 参数形式。
_RULES: Final[Mapping[str, str]] = {
    **dict.fromkeys(("toprule", "midrule", "bottomrule", "hdashline"), "o"),
    **dict.fromkeys(("rowcolor", "arrayrulecolor"), "omoo"),
    "hline": "",
    "Xhline": "m",
    "specialrule": "mmm",
    "cdashline": "mo",
    "addlinespace": "o",
    "noalign": "m",
    "rowcolors": "ommm",
    **dict.fromkeys(
        ("endhead", "endfirsthead", "endfoot", "endlastfoot", "morecmidrules"), ""
    ),
}
#: 只跨几列的横线 → 列数之后还有哪些参数。
_PARTIAL: Final[Mapping[str, str]] = {"cmidrule": "", "cline": "", "Xcline": "m"}
_RULE: Final = re.compile(r"\s*\\([A-Za-z@]+)\*?")
_FULL: Final = frozenset({"midrule", "hline", "Xhline", "specialrule", "hdashline"})
_SPAN: Final = re.compile(r"(\d{1,9})\s*(?:-+\s*(\d{1,9}))?")
_TRIM: Final = re.compile(r"\s*\([^()]*\)")
#: 单元格开头只影响外观的命令；底色另外记下。
_DRESS: Final = re.compile(
    r"\\(?:(cellcolor)\s*(?:\[[^\]]*\])?\s*\{[^{}]*\}(?:\[[^\]]*\])*"
    r"|centering|raggedright|raggedleft|small|footnotesize|scriptsize|tiny"
    r")(?![A-Za-z@])\s*"
)
_COLUMN: Final = re.compile(r"[lcrpmbXSJLCRYZ]")
_ALIGN: Final = {"l": "l", "L": "l", "c": "c", "C": "c", "S": "c", "r": "r", "R": "r"}
#: ``*{个数}{列}`` 一次重复的上限，防止恶意源码撑大内存。
_MAX_COLUMNS: Final = 60
_NESTED: Final = re.compile(r"\*\s*\{(\d{1,9})\}\s*")
#: 表头最多这么多行；第一条横线来得更晚时，它只是正文里的分隔。
_MAX_HEAD: Final = 4


@dataclass(slots=True)
class _Row:
    """一行：``rule`` 表示上方有一条贯通的横线，``under`` 是下方只跨几列的短线。"""

    cells: list[Cell] = field(default_factory=list)
    rule: bool = False
    tint: bool = False
    under: list[list[int]] = field(default_factory=list)


def read_table(
    env: Env, view: str, texts: TextReader, custom: Mapping[str, EnvSpec]
) -> dict[str, Any] | None:
    """读取一个表格环境；没有任何内容时返回 ``None``。

    ``head`` 是表头行数；``rows`` 每行有 ``cells``，单元格里 ``span``、``rows`` 是
    横向与纵向合并的格数，``align`` 只在与所在列不同时给出。
    """
    spans, start = read_arguments(view, env.inner, spec_of(env.name, custom).signature)
    given = [span for span in spans if span]
    align = _columns(view[slice(*given[-1])]) if given else []
    reader = _TableReader(view, texts, align)
    rows, head = reader.read(start, env.inner_end)
    if not rows:
        return None
    width = max(sum(cell.get("span", 1) for cell in row.cells) for row in rows)
    align += ["l"] * (width - len(align))
    return {
        "type": "table",
        "at": env.start,
        "align": align[:width],
        "head": head,
        "rows": [_shown(row) for row in rows],
    }


def _shown(row: _Row) -> dict[str, Any]:
    out: dict[str, Any] = {"cells": row.cells}
    if row.rule:
        out["rule"] = True
    if row.tint:
        out["tint"] = True
    if row.under:
        out["under"] = row.under
    return out


def _columns(spec: str) -> list[str]:
    """列格式 → 每列的对齐方式，``@{…}``、``>{…}`` 与竖线略去。"""
    out: list[str] = []
    pos = 0
    while pos < len(spec) and len(out) < _MAX_COLUMNS:
        if repeat := _NESTED.match(spec, pos):
            end = match_brace(spec, repeat.end()) or len(spec)
            times = min(int(repeat[1]), _MAX_COLUMNS)
            out += _columns(spec[repeat.end() + 1 : end - 1]) * times
            pos = end
            continue
        char = spec[pos]
        pos += 1
        if char in "@!><":
            pos = match_brace(spec, ws_skip(spec, pos)) or pos
        elif char == "[":  # siunitx 的列选项
            pos = spec.find("]", pos) + 1 or len(spec)
        elif _COLUMN.match(char):
            out.append(_ALIGN.get(char, "l"))
            at = ws_skip(spec, pos)
            if spec[at : at + 1] == "{":
                pos = match_brace(spec, at) or pos
    return out[:_MAX_COLUMNS]


class _TableReader:
    """逐行读取一个表格的内容。"""

    def __init__(self, view: str, texts: TextReader, align: list[str]) -> None:
        self.view = view
        self.texts = texts
        self.align = align
        self.rows: list[_Row] = []
        #: 表头行数；还没遇到分隔表头的横线时为 ``None``。
        self.head: int | None = None
        #: 跨页长表各页的表头与页脚：``\endhead`` 一类命令名 → 它前面的几行。
        self.parts: dict[str, list[_Row]] = {}

    def read(self, start: int, end: int) -> tuple[list[_Row], int]:
        """返回全部行与表头行数。"""
        for spans in self._split(start, end):
            row = _Row()
            first = self._prefix(row, *spans[0])
            if row.rule and self.rows and (self.head is None or self._panel_header()):
                self.head = len(self.rows)
                row.rule = False
            row.cells = self._cells([(first, spans[0][1]), *spans[1:]])
            # 只有一格又没有字的，是调间距的空行，或者题注占的那一行
            if len(row.cells) > 1 or "en" in row.cells[0]:
                self.rows.append(row)
        self.rows = [*self._part("head"), *self.rows, *self._part("foot")]
        head = self.head if self.head is not None and self.head < len(self.rows) else 0
        if head > _MAX_HEAD:
            self.rows[head].rule, head = True, 0
        for index in range(len(self.rows)):
            self._join_rows(index, head)
        return self._close_up(head)

    def _panel_header(self) -> bool:
        """通栏标题与列名之间也可能画线。标题后直接跟数据时，第一行数据仍属正文。"""
        if self.head != 1 or len(self.rows) != self.head + 1:
            return False
        title, names = self.rows
        return (
            title.cells[0].get("span") == len(self.align)
            and len(names.cells) > 1
            and not any(
                re.match(r"^\$?[+−-]?\d", plain(cell.get("en", [])))
                for cell in names.cells[1:]
            )
        )

    def _split(self, start: int, end: int) -> Iterator[list[Span]]:
        """按最外层的换行与 ``&`` 切成行和单元格。"""
        cells: list[Span] = []
        begin, depth = start, 0
        for match in _TOKEN.finditer(self.view, start, end):
            piece = match[0]
            if match[1] == "begin" or piece == "{":
                depth += 1
            elif match[1] == "end" or piece == "}":
                depth -= 1
            elif depth > 0:
                continue
            elif piece == "&":
                cells.append((begin, match.start()))
                begin = match.end()
            elif piece.startswith(("\\\\", "\\tabularnewline")):
                yield [*cells, (begin, match.start())]
                cells, begin = [], match.end()
        yield [*cells, (begin, end)]

    def _prefix(self, row: _Row, start: int, end: int) -> int:
        """读完行首的横线与底色命令，返回第一格内容的起点。"""
        pos = start
        while (match := _RULE.match(self.view, pos)) and match.end() <= end:
            name = match[1]
            if name in _PARTIAL:
                pos = self._partial(row, match.end())
                _, pos = read_arguments(self.view, pos, _PARTIAL[name])
                continue
            if name not in _RULES:
                # 自定义横线和定位记号都可能包在 \noalign 里；仅横线分隔表头。
                macro = self.texts.paper.macros.get(name)
                if not macro or not re.fullmatch(
                    r"\\noalign\s*\{.*\}", macro.body.strip(), re.DOTALL
                ):
                    break
                _, pos = read_arguments(self.view, match.end(), "m" * macro.args)
                row.rule = row.rule or r"\hrule" in macro.body
                continue
            _, pos = read_arguments(self.view, match.end(), _RULES[name])
            row.rule = row.rule or name in _FULL
            row.tint = row.tint or name == "rowcolor"
            if name.startswith("end"):
                self._page_part(name)
        return pos

    def _partial(self, row: _Row, pos: int) -> int:
        r"""``\cmidrule(lr){2-4}`` 画在上一行的下面。"""
        _, pos = read_arguments(self.view, pos, "o")
        if trim := _TRIM.match(self.view, pos):
            pos = trim.end()
        spans, pos = read_arguments(self.view, pos, "m")
        found = _SPAN.search(self.view, *spans[0]) if spans[0] else None
        if found and self.rows:
            last = int(found[2] or found[1])
            first = int(found[1])
            self.rows[-1].under.append([first - 1, last - 1])
            if first == 1 and last == len(self.align) and self.head is None:
                row.rule = True
        return pos

    def _page_part(self, name: str) -> None:
        """跨页长表：这条命令前面的几行是某些页的表头或页脚，先从正文里拿出来。"""
        self.parts[name], self.rows = self.rows, []
        self.head = len(self._part("head")) or None

    def _part(self, name: str) -> list[_Row]:
        """不分页时该有的表头或页脚：首页的表头、末页的页脚，没有另写时各页都一样。"""
        special = {"head": "endfirsthead", "foot": "endlastfoot"}[name]
        return self.parts.get(special, self.parts.get(f"end{name}", []))

    # ---------------------------------------------------------- 单元格

    def _cells(self, spans: list[Span]) -> list[Cell]:
        cells: list[Cell] = []
        column = 0
        for start, end in spans:
            cell = self._cell(start, end, column)
            cells.append(cell)
            column += cell.get("span", 1)
        return cells

    def _cell(self, start: int, end: int, column: int) -> Cell:
        cell: Cell = {"column": column}
        begin, inner = start, (start, end)
        while inner:
            start, end = self._undress(cell, *inner)
            inner = self._merged(cell, start, column)
        # 译块可以从刚才越过的命令开始，它自己写着这些命令，要整块读取
        chunk = next(iter(self.texts.paper.chunks_in(begin, start)), None)
        if text := self.texts.pair(chunk.start if chunk else start, end):
            cell.update({key: value for key, value in text.items() if value})
            if text["seq"] is not None:
                cell["seq"] = text["seq"]
        return cell

    def _merged(self, cell: Cell, start: int, column: int) -> Span | None:
        """读取合并单元格的命令，返回里面内容的区间；不是合并单元格时为 ``None``。"""
        if self.view.startswith("\\multicolumn", start):
            spans, _ = read_arguments(self.view, start + 12, "mmm")
            count, shape, inner = spans
            if count is None or shape is None:
                return None
            cell["span"] = max(1, min(self._integer(count), _MAX_COLUMNS))
            align = _columns(self.view[slice(*shape)])
            usual = self.align[column] if column < len(self.align) else "l"
            if align and align[0] != usual:
                cell["align"] = align[0]
            return inner
        if self.view.startswith("\\multirow", start):
            spans, _ = read_arguments(self.view, start + 9, "omomom")
            if spans[1] and spans[5]:
                cell["rows"] = self._integer(spans[1])
                return spans[5]
        return None

    def _integer(self, span: Span) -> int:
        found = re.search(r"-?\d{1,9}", self.view[slice(*span)])
        return int(found[0]) if found else 1

    def _undress(self, cell: Cell, start: int, end: int) -> Span:
        """越过单元格开头的底色与字号命令。"""
        start = ws_skip(self.view, start)
        while (match := _DRESS.match(self.view, start)) and match.end() <= end:
            if match[1]:
                cell["tint"] = True
            start = match.end()
        return min(start, end), end

    # ---------------------------------------------------------- 纵向合并

    def _join_rows(self, index: int, head: int) -> None:
        """落实一行里的纵向合并：只盖住确实空着的格子，也不越过表头。"""
        for cell in list(self.rows[index].cells):
            count = cell.pop("rows", 1)
            top = index
            if count < -1:  # 写在最后一行、向上合并
                top = self._lift(cell, index, max(index + count + 1, 0))
            limit = head if top < head else len(self.rows)
            covered = 0
            for row in self.rows[top + 1 : min(top + abs(count), limit)]:
                if not _vacate(row, cell):
                    break
                covered += 1
            if covered:
                cell["rows"] = covered + 1

    def _lift(self, cell: Cell, index: int, top: int) -> int:
        """把单元格挪到它要盖住的第一行，返回新的行号；那里有内容就留在原处。"""
        if top == index or not _vacate(self.rows[top], cell):
            return index
        self.rows[index].cells.remove(cell)
        self.rows[index].cells.append({"column": cell["column"]})
        self.rows[index].cells.sort(key=_column)
        self.rows[top].cells.append(cell)
        self.rows[top].cells.sort(key=_column)
        return top

    def _close_up(self, head: int) -> tuple[list[_Row], int]:
        """整行都被上面合并的格子盖住时不留这一行，那些格子也少跨一行。

        返回余下的行与表头行数。
        """
        kept = [0, *accumulate(1 if row.cells else 0 for row in self.rows)]
        rows: list[_Row] = []
        for top, row in enumerate(self.rows):
            if not row.cells:
                rows[-1].under += row.under
                continue
            rows.append(row)
            for cell in row.cells:
                del cell["column"]
                height = kept[top + cell.pop("rows", 1)] - kept[top]
                if height > 1:
                    cell["rows"] = height
        return rows, kept[head]


def _column(cell: Cell) -> int:
    return cell["column"]


def _vacate(row: _Row, cell: Cell) -> bool:
    """腾出 ``cell`` 在这一行要占的格子；里面有内容时不动，返回 ``False``。"""
    columns = range(cell["column"], cell["column"] + cell.get("span", 1))
    inside = [c for c in row.cells if c["column"] in columns]
    if any("en" in c for c in inside):
        return False
    row.cells = [c for c in row.cells if c["column"] not in columns]
    return True
