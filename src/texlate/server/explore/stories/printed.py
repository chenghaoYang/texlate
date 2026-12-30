"""表格里的一行印在原文 PDF 的哪里：图上的每个数都要指得回那一行。

表读自源码，读者点开的是 PDF。两边对上了才算数：行名印着，这一行的数也一个不少、先后不乱。
同一张表的几行要在同一页上，免得有几行指到别处的另一张表去。
"""

from __future__ import annotations

import re
import unicodedata
from typing import TYPE_CHECKING, Final

from texlate.server.explore.numerals import numerals, stated
from texlate.server.explore.stories.series import main_number
from texlate.server.explore.widening import is_row
from texlate.server.schemas.blocks import Cite

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator, Sequence

    from texlate.server.evidence import Pages
    from texlate.server.explore.numerals import Numeral
    from texlate.server.explore.tables import Entry, Line, Table

#: 版式文字里两格之间至少空两格
_GAP = re.compile(r"\s{2,}")
_WORD = re.compile(r"[^\W_]+")
#: 只印着一个数的行，行名要整个对上；数多一些，行名开头对上就行：后面的常是引文编号
_SURE: Final = 2


def printed_rows(
    paper: str, pages: Pages, table: Table, rows: Iterable[int], near: int
) -> dict[int, Cite] | None:
    """这几行各自的出处；有一行找不到，或者不在同一页上时为空。

    ``near`` 是论点引的那一页，几页都有时取它，其次取印着这张表题注的一页。
    """
    wanted = {n: _Row(table.rows, n) for n in rows}
    titled = re.compile(
        rf"\btab(?:le|\.)\s*{re.escape(table.number)}(?!\.?\w)", re.IGNORECASE
    )

    def order(page: int) -> tuple[bool, bool, int]:
        return page != near, not titled.search(pages.pages[page]), abs(page - near)

    for page in sorted(pages.pages, key=order):
        lines = [line for line in pages.pages[page].splitlines() if is_row(line)]
        quotes = {n: row.found_in(lines) for n, row in wanted.items()}
        if all(quotes.values()) and len({*quotes.values()}) == len(quotes):
            return {
                n: Cite(paper=paper, page=page, quote=quote)
                for n, quote in quotes.items()
            }
    return None


class _Row:
    """表里的一行：行名里的词，和该依次印着的数。合并的格子只印在其中一行，不要求。"""

    def __init__(self, rows: Sequence[Line], at: int) -> None:
        own = [*_own(rows, at)]
        name = next((entry.text for entry in own if entry.text), "")
        self._name = _words(name)
        self._numbers = [number for entry in own if (number := main_number(entry.text))]

    def found_in(self, lines: Iterable[str]) -> str:
        """印着这一行的那一截文字，两边别的栏去掉；没有时为空。"""
        for line in lines:
            if self._holds(line):
                return self._cut(line)
        return ""

    def _cut(self, line: str) -> str:
        cells = _GAP.split(line.strip())
        while len(cells) > 1 and self._holds("  ".join(cells[1:])):
            del cells[0]
        while len(cells) > 1 and self._holds("  ".join(cells[:-1])):
            del cells[-1]
        return "  ".join(cells)

    def _holds(self, text: str) -> bool:
        sure, words = len(self._numbers) >= _SURE, {*_words(text)}
        name = self._name[:1] if sure else self._name
        return (
            bool(self._numbers)
            and (sure or bool(name))
            and words.issuperset(name)
            and _in_order(self._numbers, numerals(text))
        )


def _own(rows: Sequence[Line], at: int) -> Iterator[Entry]:
    """只写在这一行里的格子。跨几行、跨几列的格子，摊开时放的是同一个 ``Entry``。"""
    row = rows[at]
    beside = [rows[n] for n in (at - 1, at + 1) if 0 <= n < len(rows)]
    for col, entry in enumerate(row):
        spread = any(other[col] is entry for other in beside)
        if not spread and not (col and row[col - 1] is entry):
            yield entry


def _in_order(numbers: Iterable[Numeral], written: Iterable[Numeral]) -> bool:
    """每个数都写着，先后也一样；中间可以夹着误差和别的数。"""
    rest = iter(written)
    return all(any(stated([number], [each]) for each in rest) for number in numbers)


def _words(text: str) -> list[str]:
    return _WORD.findall(unicodedata.normalize("NFKC", text).casefold())


__all__ = ["printed_rows"]
