"""引文里的数在原表的哪一格，连同表头和前后几行。

引文照抄自 PDF 页面，表格读自 LaTeX 源码：空白、断行和引用编号两边都不一样，数却是一样
的。所以按数来对：一行里的数挨个对得上，旁边的词也都写在这张表里，才算找到。几张表都对
得上时，看哪一张印在这一页；还分不清就当没有找到：宁可不标，也不能标错。
"""

from __future__ import annotations

import re
from collections import Counter
from itertools import islice
from typing import TYPE_CHECKING, Final, NamedTuple

from texlate.server.explore.tabulated import numbers
from texlate.server.reading.grid import excerpt
from texlate.server.reading.inline import plain
from texlate.server.reading.pages import letters
from texlate.server.schemas.passage import (
    PassageGap,
    PassageNumber,
    PassagePlace,
    PassageTable,
)

if TYPE_CHECKING:
    from collections.abc import Callable, Container, Iterator, Sequence

    from texlate.server.explore.numerals import Numeral
    from texlate.server.explore.tabulated import Printed, Table
    from texlate.server.reading.grid import Excerpt, Place

#: 连同表头最多给这么多行；引文自己占得更多时照给
_MOST: Final = 7
#: 引文的词有这么大一部分写在表里才算；正文转述表格时，用词总有不同
_SHARE: Final = 0.9
#: 一句引文在一张表里有这么多种对法，就说明不了是哪一处
_MANY: Final = 20
#: 用题注开头这么多个字母和数字认它在不在页上；一共还不到下限的认不准
_TITLE: Final = 32
_SHORTEST: Final = 8
#: 引用编号“[3, 5–7]”和作者年份“(Radford et al., 2019)”，表格的数据里没有
_CITED: Final = re.compile(
    r"\[\s*\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*\s*\]"
    r"|\((?:[^()]*?\bet al\.?|[A-Z][\w-]+(?: (?:and|&) [A-Z][\w-]+)?),?"
    r"\s*\d{4}[a-z]?(?:;[^()]*)?\)"
)
_WORD: Final = re.compile(r"[^\W\d_]{2,}")


type _Key = tuple[float, float]


class _Quote(NamedTuple):
    """一句引文里的数和词。"""

    numbers: list[Numeral]
    words: list[str]


class _Fit(NamedTuple):
    """引文在一张表里的一种对法：占了哪几行，每个数写在哪一格，说不准的为空。"""

    rows: frozenset[int]
    places: list[Place | None]


def table_of(
    tables: Sequence[Table], quotes: Sequence[str], page: Callable[[], Sequence[str]]
) -> PassageTable | None:
    """这几句引文所在的那张表，只留表头、引文所在的行和前后几行。

    ``page`` 给出那一页上印着的字母和数字，有表对得上时才去读。引文不全在一张表里、分不
    清是哪张表或哪一行时为空。
    """
    asked = [_asked(quote) for quote in quotes]
    found: list[tuple[Table, list[_Fit]]] = []
    for table in tables:
        fits = [fit for quote in asked if (fit := _settled(table, quote))]
        if len(fits) == len(asked):
            found.append((table, fits))
    if not found:
        return None
    printed = page()
    sure = [_sureness(table, fits, printed) for table, fits in found]
    if not max(sure) or sure.count(max(sure)) > 1:
        return None
    return _shown(*found[sure.index(max(sure))], asked)


# ---------- 找引文 ----------


def _asked(quote: str) -> _Quote:
    text = _CITED.sub(" ", quote)
    return _Quote(numbers(text), [letters(word) for word in _WORD.findall(text)])


def _settled(table: Table, quote: _Quote) -> _Fit | None:
    """引文在这张表里的位置；一行行地读对不上时，再一列列地读。

    有几种对法时，取其中都有的那几行，对到不同格子里的数不算；行各不相同就分不清了。
    """
    across = [*islice(_fits(table, table.values, quote), _MANY)]
    fits = across or [*islice(_fits(table, table.down, quote), _MANY)]
    rows = min((fit.rows for fit in fits), key=len, default=frozenset())
    if len(fits) in {0, _MANY} or not all(rows <= fit.rows for fit in fits):
        return None
    places = zip(*(fit.places for fit in fits), strict=True)
    return _Fit(rows, [place[0] if len({*place}) == 1 else None for place in places])


def _fits(table: Table, values: Sequence[Printed], quote: _Quote) -> Iterator[_Fit]:
    """从每个数值起各对一遍，再看引文里的词是不是也写在旁边。"""
    wanted = {_key(number) for number in quote.numbers}
    others = {_key(other.number) for row in table.others.values() for other in row}
    for start, value in enumerate(values):
        if _key(value.number) not in wanted:
            continue
        fit = _fit(table, values[start:], quote.numbers, others)
        if fit and _worded(table, quote.words, fit.rows):
            yield fit


def _fit(
    table: Table,
    values: Sequence[Printed],
    wanted: Sequence[Numeral],
    others: Container[_Key],
) -> _Fit | None:
    """数值格里的数从头起要一个接一个；其余的数写在旁边的行名、说明或表头里就行。"""
    places: list[Place | None] = []
    taken = 0
    for number in wanted:
        if taken < len(values) and _same(values[taken].number, number):
            places.append(values[taken].place)
            taken += 1
        elif _key(number) in others:
            places.append(None)
        else:
            return None
    rows = frozenset(value.place[0] for value in values[:taken])
    if not rows:
        return None
    near = [other for row in table.near(rows) for other in table.others.get(row, ())]
    for index, place in enumerate(places):
        if place is None:
            same = {o.place for o in near if _same(o.number, wanted[index])}
            if not same:
                return None
            places[index] = same.pop() if len(same) == 1 else None
    return _Fit(rows, places)


def _key(number: Numeral) -> _Key:
    """数的大小，和写到了哪一位。"""
    return number.value, number.step


def _same(one: Numeral, other: Numeral) -> bool:
    """写法一样的数，正负号不相反。"""
    return _key(one) == _key(other) and {one.sign, other.sign} != {"+", "-"}


def _worded(table: Table, words: Sequence[str], rows: frozenset[int]) -> bool:
    spots = (spot for row in table.near(rows) for spot in table.grid[row])
    there = " ".join(table.letters[spot.place] for spot in spots)
    known = sum(len(word) for word in words if word in there)
    return known >= _SHARE * sum(map(len, words))


def _sureness(table: Table, fits: Sequence[_Fit], page: Sequence[str]) -> int:
    """有多大把握这张表印在这一页：见到题注是 2，只见到引文以外的一行是 1，都没有是 0。

    几张表里可能有一模一样的行，图里画的数也常和别处的表相同。
    """
    owner = table.owner
    caption = plain(owner["caption"]["en"]) if "caption" in owner else ""
    title = letters(f"{owner.get('number', '')}{caption}")[:_TITLE]
    # 前面还有数字的是另一张表：表 13 的题注里也有“3”
    if len(title) >= _SHORTEST and any(re.search(rf"(?<!\d){title}", t) for t in page):
        return 2
    others = {value.place[0] for value in table.values} - _rows(fits)
    rows = (
        "".join(
            table.letters[spot.place] for spot in table.grid[row] if spot.row == row
        )
        for row in others
    )
    return int(any(len(r) >= _SHORTEST and r in text for r in rows for text in page))


def _rows(fits: Sequence[_Fit]) -> frozenset[int]:
    return frozenset(row for fit in fits for row in fit.rows)


# ---------- 给出的那几行 ----------


def _shown(
    table: Table, fits: Sequence[_Fit], quotes: Sequence[_Quote]
) -> PassageTable:
    owner = table.owner
    quoted = sorted(_rows(fits))
    part = excerpt(table.block, table.grid, _kept(table, quoted))
    return PassageTable(
        kind=owner.get("kind", "table"),
        name=owner.get("name"),
        number=owner.get("number", ""),
        caption=owner.get("caption"),
        table=part.table,
        gaps=[PassageGap(before=before, rows=rows) for before, rows in part.gaps],
        quoted=[part.rows[row] for row in quoted],
        cells=[
            cell
            for index, (quote, fit) in enumerate(zip(quotes, fits, strict=True))
            for cell in _cells(table, part, index, quote, fit)
        ],
    )


def _cells(
    table: Table, part: Excerpt, index: int, quote: _Quote, fit: _Fit
) -> Iterator[PassageNumber]:
    """第 ``index`` 句引文里的数各在哪一格；写了不止一遍的，分不清说的是哪一个。"""
    times = Counter(map(_key, quote.numbers))
    for number, place in zip(quote.numbers, fit.places, strict=True):
        if place is None or times[_key(number)] > 1:
            continue
        # 合并的格子写了几遍时，取引文那几行旁边的
        last = part.rows[max(fit.rows)]
        copies = [copy for copy in part.places.get(place, ()) if copy[0] <= last]
        if not copies:
            continue
        spot = next(spot for spot in table.grid[place[0]] if spot.place == place)
        heads = {
            head.place
            for row in table.grid[: table.head]
            for head in row
            if head.above(spot) and table.letters[head.place]
        }
        yield PassageNumber(
            quote=index,
            number=number.text,
            row=copies[-1][0],
            cell=copies[-1][1],
            heads=[PassagePlace(row=row, cell=cell) for row, cell in sorted(heads)],
        )


def _kept(table: Table, quoted: Sequence[int]) -> list[int]:
    """留下哪几行：表头、引文所在的行和它们的名字，再由近到远补上同一组里的行。"""
    total = len(table.grid)
    if total <= _MOST:
        return [*range(total)]
    titles = [row for row in range(table.head, total) if table.is_title(row)]
    names = {table.named(row) for row in quoted}
    keep, group = {*range(table.head), *names, *quoted}, set[int]()
    for row in quoted:
        above = max((title for title in titles if title <= row), default=None)
        below = min((title for title in titles if title > row), default=total)
        if above is not None:
            keep.add(above)
        group |= {*range(table.head if above is None else above + 1, below)}
    joined = {
        spot for row in quoted for spot in table.grid[row] if spot.last > spot.row
    }

    def far(row: int) -> tuple[bool, bool, int, int]:
        # 与引文同在一个合并的行名之下的，最可以对照；名字写在别处、又没给出来的排在最后
        apart = joined.isdisjoint(table.grid[row])
        nameless = table.named(row) not in {row, *names}
        return apart, nameless, min(abs(row - each) for each in quoted), row

    spare = max(0, _MOST - len(keep))
    return sorted(keep | {*sorted(group - keep, key=far)[:spare]})


__all__ = ["table_of"]
