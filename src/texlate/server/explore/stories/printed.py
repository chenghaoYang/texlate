"""表格里的一行印在原文 PDF 的哪里：图上的每个数都要指得回那一行。

表读自源码，读者点开的是 PDF。两边对上了才算数：行名印着，这一行的数也一个不少、先后不乱。
同一张表的几行要在同一页上，免得有几行指到别处的另一张表去。
"""

from __future__ import annotations

import re
import unicodedata
from typing import TYPE_CHECKING, Final

from texlate.server.explore.numerals import numerals, stated
from texlate.server.explore.stories.sheets import main_number, shows
from texlate.server.explore.widening import is_row
from texlate.server.schemas.blocks import Cite

if TYPE_CHECKING:
    from collections.abc import Collection, Iterable, Iterator, Sequence

    from texlate.server.evidence import Pages
    from texlate.server.explore.numerals import Numeral
    from texlate.server.explore.tables import Entry, Line, Table

#: 版式文字里两格之间至少空两格
_GAP = re.compile(r"\s{2,}")
_WORD = re.compile(r"[^\W_]+")
_TOKEN = re.compile(r"\S+")
#: 上下标的记号不会印出来：``CO_2`` 印成 CO2
_LOWERED = re.compile(r"(?<=\w)[_^](?=\w)")
#: 至少印着这么多个数的行，行名开头对上就行；只有一个数的要整个对上
_SURE: Final = 2
#: 比这还长的一行不是表格，逐格去试要很久
_LONGEST: Final = 600


def printed_rows(
    paper: str, pages: Pages, table: Table, rows: Iterable[int], near: int
) -> dict[int, Cite] | None:
    """这几行各自的出处；有一行找不到，或者不在同一页上时为空。

    ``near`` 是论点引的那一页，几页都有时取它，其次取印着这张表题注的一页。
    """
    # 「10,000」这样的名字和格子里的数分不开，不算。
    names = [x for row in table.rows for x in _name_of(row)[:1] if not x[0].isdigit()]
    wanted = {n: _Row(table.rows, n, names) for n in rows}
    titled = re.compile(
        rf"\btab(?:le|\.)\s*{re.escape(table.number)}(?!\.?\w)", re.IGNORECASE
    )

    def order(page: int) -> tuple[bool, bool, int]:
        return page != near, not titled.search(pages.pages[page]), abs(page - near)

    for page in sorted(pages.pages, key=order):
        lines = [
            line.strip()
            for line in pages.pages[page].splitlines()
            if len(line) <= _LONGEST and is_row(line)
        ]
        quotes = {n: row.found_in(lines) for n, row in wanted.items()}
        if all(quotes.values()) and len({*quotes.values()}) == len(quotes):
            return {
                n: Cite(paper=paper, page=page, quote=quote)
                for n, quote in quotes.items()
            }
    return None


class _Row:
    """表里的一行：行名里的词，和该依次印着的数。合并的格子只印在其中一行，不要求。"""

    def __init__(self, rows: Sequence[Line], at: int, names: Collection[str]) -> None:
        own = [*_own(rows, at)]
        numbers = [number for entry in own if (number := main_number(entry.text))]
        # 数多一些，行名开头对上就行：后面的常是引文编号。
        words = _name_of(own)
        self._name = words[:1] if len(numbers) >= _SURE else words
        self._numbers = numbers
        #: 表里别的行名开头的词
        self._others = {*names} - {*words[:1]}

    def found_in(self, lines: Iterable[str]) -> str:
        """印着这一行的那一截文字，两边别的栏去掉；没有时为空。"""
        if not self._numbers or not (self._name or len(self._numbers) >= _SURE):
            return ""
        near = (x for x in lines if all(shows(x, each) for each in self._numbers))
        return next(filter(None, map(self._cut, near)), "")

    def _cut(self, line: str) -> str:
        """行名印在数的左边：从最靠右的一处行名起，到最后一个数为止。

        两张表并排时，右边那张表的行名就挨在左边这一行的后面，不能算到这一行头上；行名和数
        之间也不能隔着另一行的名字。
        """
        cells = _GAP.split(line)
        for first in reversed(range(len(cells))):
            if self._starts(cells[first]) and self._holds("  ".join(cells[first:])):
                ends = range(first + 1, len(cells) + 1)
                last = next(n for n in ends if self._holds("  ".join(cells[first:n])))
                words = {
                    word for x in cells[first + 1 : last] for word in _words(x)[:1]
                }
                if words.isdisjoint(self._others):
                    return "  ".join(cells[first:last])
        return ""

    def _starts(self, cell: str) -> bool:
        return not self._name or self._name[0] in _words(cell)

    def _holds(self, text: str) -> bool:
        """行名的词先后不乱，每个数都写在它后面；中间可以夹着误差和引文编号。"""
        for start in _TOKEN.finditer(text):
            words = _words(text[start.start() :])
            if self._name and words[:1] != self._name[:1]:
                continue
            rest = iter(words)
            if all(word in rest for word in self._name) and _in_order(
                self._numbers, numerals(text[start.start() :])
            ):
                return True
        return False


def _name_of(row: Iterable[Entry]) -> list[str]:
    """一行最左边写着的名字，拆成词。"""
    name = next((entry.text for entry in row if entry.text), "")
    return _words(_LOWERED.sub("", name))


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
