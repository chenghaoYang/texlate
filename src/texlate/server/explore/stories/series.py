"""标题里的那个数在论文的哪张表里，表里还有哪几个可以和它放在一起看。

只认两种排法：各行是同一个量的不同大小（1万行、10万行……），看它怎样随规模变；各行是
不同的方法，看它和别人比怎么样。方法排成一横排的，转过来一样读。各行是不同数据集、不同
指标的，放在一起没有可比的意思，不取。

悄悄少画一项，读者会以为没有它，最强的对手可能就这样不见了；多画一项不相干的，更是把别的
数算到方法头上。所以一组里有一项说不准，整组都不取。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from itertools import pairwise
from typing import TYPE_CHECKING, Final

from texlate.server.explore.numerals import Numeral, numerals, stated
from texlate.server.explore.stories.derived import is_summary, methods_only
from texlate.server.explore.stories.measures import besides
from texlate.server.explore.stories.naming import OURS, Own
from texlate.server.explore.stories.rivals import KINDS, rivals
from texlate.server.explore.stories.sheets import (
    METHODS,
    METRIC,
    THINGS,
    filled,
    main_number,
    sheets_of,
    shows,
    without_extras,
)

if TYPE_CHECKING:
    from collections.abc import Collection, Iterable, Iterator

    from texlate.server.explore.stories.sheets import Cell, Sheet
    from texlate.server.explore.tables import Entry, Line, Table

#: 至少这么多个数才成一组
_LEAST: Final = 3
#: 同样说得通的有这么多处，就分不清是哪一处了；一处处去试也要很久
_TIED: Final = 6
#: 几张表加起来最多读这么多格，一秒左右读得完
_LARGEST: Final = 10_000
#: 通栏的表头比这还长，多半是一句说明，不是条件
_BRIEF: Final = 24
#: 各层名字不同也不要紧的：训练用了什么，不影响在哪里测
_HARMLESS = re.compile(r"\b(?:pre-?|extra )?train\w*\b", re.IGNORECASE)
#: 名字里这样的数是指标的一部分，p50 和 p99 不是一个量的两档
_CUTOFF = re.compile(
    r"\btop-?\d|@\s?\d|\bp\d+\b|\b(?:hits?|recall|precision|acc|f1)\b", re.IGNORECASE
)
#: 这些后面的数只是编号
_NUMBERED = re.compile(
    r"\b(?:seeds?|folds?|runs?|trials?|ranks?|ids?|index|stages?|phases?|splits?"
    r"|subjects?|scenes?|tasks?|questions?|classes|class|versions?)\b|#",
    re.IGNORECASE,
)
#: 「CIFAR-100」「GPT-4」里的数是名字的一部分，不是大小
_NAMED = re.compile(r"[A-Za-z]-?$")
#: 表头里的单位和箭头，不是条件的一部分
_UNIT = re.compile(r"\s*[(\[（][^()\[\]（）]*[)\]）]\s*$|[↑↓]")
#: 同一个量取的是平均还是 p99，也要说明
_SUMMED = re.compile(r"\b(?:avg|average|mean|overall|p\d+)\b", re.IGNORECASE)
_WORD = re.compile(r"[^\W\d_]{2}")
_SENTENCE = re.compile(r"[。；]")


@dataclass(frozen=True, slots=True)
class Series:
    """放在一起看的一组数：``picked`` 是 ``sheet`` 里的哪几项，都取第 ``at`` 格。

    ``lead`` 是其中标题说的那一项；``scale`` 为真时各项是同一个量从小到大；``over`` 是
    ``labels`` 上方的表头。``fixed`` 是各项都一样的那几层名字。``peers`` 是和它们并列的
    全部几项，连同这一格空着的。
    """

    sheet: Sheet
    picked: tuple[int, ...]
    labels: Line
    over: str
    at: int
    lead: int
    scale: bool
    fixed: Line = ()
    peers: tuple[int, ...] = ()

    def left_out(self, at: int) -> int:
        """第 ``at`` 格也有数、却不在 ``picked`` 里的还有几项。"""
        rest = (n for n in self.peers if n not in self.picked)
        return sum(self.sheet.items[n].cells[at].number is not None for n in rest)

    def head(self, at: int) -> str:
        """第 ``at`` 格量的是什么：表头各层合起来写，重复的和空着的不写。"""
        return _joined(entry.text for entry in self.sheet.heads[at])

    def shared(self, at: int) -> Line:
        """表头以外还说着第 ``at`` 格的：小标题，和各项都一样的那几层名字。"""
        sheet, title = self.sheet, self.sheet.items[self.picked[0]].title
        common = [sheet.common] if len(sheet.common.text) <= _BRIEF else []
        found = (*common, title, sheet.titles[at], *self.fixed)
        return tuple(dict.fromkeys(entry for entry in found if entry.text))

    def about(self, at: int) -> str:
        """第 ``at`` 格的来历写全：在哪一组、哪一栏。"""
        return _joined([*(entry.text for entry in self.shared(at)), self.head(at)])

    def where(self, at: int) -> str:
        """第 ``at`` 格是在什么条件下量的，如 MMLU、Dev；表里没有分条件的为空。"""
        found = (*self.shared(at), *self.sheet.heads[at])
        plain = (_condition(entry) for entry in found if not _spoken(entry.text))
        return " · ".join(dict.fromkeys(filter(None, plain)))

    def cells(self, at: int | None = None) -> list[Cell]:
        """各项的这一格；``at`` 换成量别的东西的一格。"""
        place = self.at if at is None else at
        return [self.sheet.items[i].cells[place] for i in self.picked]

    def full(self, at: int) -> bool:
        """这一格各项都有数，单位也相同。"""
        cells = self.cells(at)
        return all(
            self.sheet.level(cell) and _comparable(cell.number, cells[0].number)
            for cell in cells
        )

    def sibling(self, at: int) -> int | None:
        """换一种条件量的同一个量在第几格，恰有一处时才算。

        表头只差一层，差的不是指标，相同的那几层里写着指标，才看得出量的是同一件事。
        """
        found = [
            n
            for n in range(len(self.sheet.heads))
            if self._differs(at, n)
            and self.full(n)
            and _comparable(self.cells(n)[0].number, self.cells(at)[0].number)
        ]
        return found[0] if len(found) == 1 else None

    def condition(self, at: int, other: int) -> Entry:
        """第 ``at`` 格和第 ``other`` 格相比，表头里不同的那一层。"""
        pairs = zip(self.sheet.heads[at], self.sheet.heads[other], strict=True)
        return next(own for own, its in pairs if own.text != its.text)

    def _differs(self, at: int, other: int) -> bool:
        pairs = zip(self.sheet.heads[at], self.sheet.heads[other], strict=True)
        layers = [(own.text, its.text) for own, its in pairs]
        apart = [pair for pair in layers if pair[0] != pair[1]]
        return (
            len(apart) == 1
            and self.sheet.titles[at] == self.sheet.titles[other]
            and all(text and not METRIC.search(text) for text in apart[0])
            and any(METRIC.search(own) for own, its in layers if own == its)
        )


def _joined(texts: Iterable[str]) -> str:
    return " ".join(dict.fromkeys(filter(None, texts)))


def _spoken(text: str) -> bool:
    """说的是论文自己的方法，或「Decoding methods」这样只说各项是什么，不是条件。"""
    return bool(OURS.search(text) or KINDS.fullmatch(text))


def _condition(entry: Entry) -> str:
    """一层表头或小标题说的条件，有中文的用中文；只说量了什么、只写着「Method」的为空。"""
    bare = _UNIT.sub("", entry.text).strip()
    rest = besides(METRIC.sub(" ", bare))
    if METHODS.fullmatch(bare) or not (_WORD.search(rest) or _SUMMED.search(bare)):
        return ""
    return _UNIT.sub("", entry.zh).strip() or bare


def series_with(
    tables: Iterable[Table], headline: str, claim: str, quote: str, name: str
) -> Series | None:
    """标题里那个数所在的一组；找不到，或说不准是哪一格时为空。

    ``claim`` 和 ``quote`` 是说出这个数的论点和引文：同一行、同一列里还有别的数也写在
    里面，才认定是那一格。``name`` 是论文给自己的方法起的名字，没有时为空。
    """
    wanted = numerals(headline)
    if len(wanted) != 1 or not wanted[0].telling:
        return None
    told = _Told(claim, quote, name)
    sheets = [
        sheet
        for table in _holding(tables, wanted[0])
        for sheet in sheets_of(table, is_summary)
    ]
    places = [
        (backing, sheet, i, at)
        for sheet in sheets
        for backing, i, at in told.places(sheet, wanted[0])
    ]
    most = max((backing for backing, *_ in places), default=0)
    best = [place for place in places if place[0] == most]
    if not most or len(best) > _TIED:
        return None
    found = [_best(sheet, i, at, told) for _, sheet, i, at in best]
    if len({_figures(series) for series in found}) != 1:
        return None
    # 两项的数一样大时，标题说的是论文自己的那一项；看不出是哪一项就不取。
    leads = {series.lead: series for series in found if series}
    mine = [
        each for each in leads.values() if told.own.owns(each.labels[each.lead].text)
    ]
    chosen = [*leads.values()] if len(leads) == 1 else mine
    return chosen[0] if len(chosen) == 1 and told.meant(chosen[0]) else None


def _holding(tables: Iterable[Table], wanted: Numeral) -> list[Table]:
    """写着标题那个数的几张表。逐格读很慢，先按字面筛一遍；要读的格子还是太多时不读。"""
    found = [
        table
        for table in tables
        if any(shows(entry.text, wanted) for row in table.rows for entry in row)
    ]
    size = sum(len(table.rows) * len(table.rows[0]) for table in found)
    return found if size <= _LARGEST else []


def _figures(series: Series | None) -> tuple[float, ...]:
    return tuple(c.number.full for c in series.cells() if c.number) if series else ()


# ---------- 找那一组 ----------


class _Told:
    """论点和引文里写着的数，和论文自己的方法叫什么。"""

    def __init__(self, claim: str, quote: str, name: str) -> None:
        self.claim = claim
        self.own = Own(name, f"{claim}\n{quote}")
        self._sizes = numerals(claim)
        self._numbers = [*self._sizes, *numerals(quote)]

    def says(self, number: Numeral | None) -> bool:
        """写着这个数；一位数到处都有，单位也一样才算。"""
        if number is None:
            return False
        digits = sum(ch.isdigit() for ch in number.text)
        return any(
            stated([number], [each])
            and (digits > 1 or (number.kind != "" and number.kind == each.kind))
            for each in self._numbers
        )

    def places(self, sheet: Sheet, wanted: Numeral) -> Iterator[tuple[int, int, int]]:
        """写着 ``wanted`` 的各格：同一行、同一列里另有几个数也写着，和它在第几项第几格。"""
        said = [[self.says(cell.number) for cell in item.cells] for item in sheet.items]
        columns = [sum(column) for column in zip(*said, strict=True)]
        for i, item in enumerate(sheet.items):
            row = sum(said[i])
            row += sum(self.says(main_number(entry.text)) for entry in item.names)
            for at, cell in enumerate(item.cells):
                if cell.number and stated([wanted], [cell.number]):
                    yield row + columns[at] - 2 * said[i][at], i, at

    def sized(self, label: str) -> bool:
        """论点说的就是这么大的那一档。"""
        return stated(numerals(label)[-1:], self._sizes)

    def meant(self, series: Series) -> bool:
        """标题说的是不是 ``lead`` 这一项。

        几项里有论文自己的方法，数却落在别人那一行，多半是碰巧一样大；论点点了那个名字才算。
        没有论文自己的方法时，论点或引文里也要有它的名字。
        """
        labels, owns = [label.text for label in series.labels], self.own.owns
        lead = labels[series.lead]
        if series.scale or owns(lead):
            return True
        said = without_extras(lead)
        if not any(map(owns, labels)):
            return _named(said, self.own.said)
        before = self._until(series.cells()[series.lead].number)
        return _named(said, before) and not owns(before)

    def elsewhere(self, series: Series) -> bool:
        """论点说的是另一个数据集、另一种条件下的数。"""
        sheet, at = series.sheet, series.at
        before = self._until(series.cells()[series.lead].number)
        mine = _conditions((*series.shared(at), *sheet.heads[at]))
        others = [*sheet.titles, *(item.title for item in sheet.items)]
        others += [entry for line in sheet.heads for entry in line]
        if series.fixed:
            beyond = (x for n, x in enumerate(sheet.items) if n not in series.peers)
            others += [entry for item in beyond for entry in item.names]
        theirs = _conditions(others) - mine - {label.text for label in series.labels}
        return any(_named(text, before) for text in theirs) and not any(
            _named(text, before) for text in mine
        )

    def _until(self, number: Numeral | None) -> str:
        """论点里说出这个数的那一句，到这个数为止；没有时为空。"""
        for sentence in _SENTENCE.split(self.claim):
            for each in numerals(sentence):
                if number and stated([number], [each]):
                    return sentence[: sentence.rfind(each.text)]
        return ""


def _conditions(entries: Iterable[Entry]) -> set[str]:
    """这些表头和小标题说的条件，中英文的写法都算。"""
    found = {entry for entry in entries if _condition(entry)}
    texts = {_UNIT.sub("", text).strip() for x in found for text in (x.text, x.zh)}
    return texts - {""}


def _named(label: str, text: str) -> bool:
    """一段话里整个写着这个名字。"""
    words = re.escape(label.strip())
    pattern = rf"(?<![A-Za-z0-9]){words}(?![A-Za-z0-9])"
    return bool(words) and bool(re.search(pattern, text, re.IGNORECASE))


@dataclass(frozen=True, slots=True)
class _Row:
    """可能放在一起的几项，各叫什么；``over`` 是这些名字上方的表头。"""

    names: dict[int, Entry]
    over: str
    fixed: Line = ()


def _best(sheet: Sheet, i: int, at: int, told: _Told) -> Series | None:
    """过这一格的几组里，论点提到得最多的一组；一样多时先看论文自己和别的方法比的。"""

    def order(series: Series) -> tuple[int, bool, bool, int]:
        numbers = [cell.number for cell in series.cells()]
        own = told.own.owns(series.labels[series.lead].text)
        return sum(map(told.says, numbers)), own, not series.scale, len(numbers)

    if not sheet.sound:
        return None
    ways = ((sheet, i, at), (sheet.turned(), at, i))
    for alike in (_one_layer, _two_layers):
        found = [
            series
            for way, mine, place in ways
            for row in alike(way, mine)
            if (series := _series(way, row, mine, place, told))
        ]
        if found:
            return max(found, key=order)
    return None


def _series(sheet: Sheet, row: _Row, i: int, at: int, told: _Told) -> Series | None:
    """这几项的第 ``at`` 格能不能成一组。"""
    texts = {n: label.text for n, label in row.names.items()}
    peers = methods_only(sheet, texts, i, at, told.own)
    if peers is None or len({texts[n] for n in peers}) != len(peers):
        return None
    lead = sheet.items[i].cells[at]
    if any(_misfit(sheet, sheet.items[n].cells[at], lead) for n in peers):
        return None
    picked = [n for n in peers if sheet.items[n].cells[at].number is not None]
    if len(picked) < _LEAST or _repeated(sheet, at):
        return None
    labels = [row.names[n] for n in picked]
    names, head = [label.text for label in labels], sheet.heads[at]
    # 横着排的，列名上面跨着几列的那一层，说的才是各项是什么。
    over = [x.text for x in row.fixed] if sheet.across else [row.over]
    sizes = _sizes(names, over)
    if sizes and told.sized(texts[i]):
        if sizes[0] > sizes[-1]:
            picked, labels = picked[::-1], labels[::-1]
    elif sizes or not rivals(
        sheet, names, over, _joined(entry.text for entry in head), told.own
    ):
        return None
    series = Series(
        sheet,
        tuple(picked),
        tuple(labels),
        row.over,
        at,
        picked.index(i),
        scale=bool(sizes),
        fixed=row.fixed,
        peers=tuple(peers),
    )
    return None if told.elsewhere(series) else series


def _comparable(number: Numeral | None, lead: Numeral | None) -> bool:
    """单位和写法都与标题那个数一样，也不是负数。"""
    return (
        number is not None
        and lead is not None
        and number.sign == lead.sign != "-"
        and (number.kind, number.size) == (lead.kind, lead.size)
    )


def _misfit(sheet: Sheet, cell: Cell, lead: Cell) -> bool:
    """这一格写着数，却和标题那个数单位不同、读不准，或者写的是变了多少。空着的不算。"""
    if cell.number is None:
        return any(map(str.isdigit, sheet.text(cell)))
    return not (sheet.level(cell) and _comparable(cell.number, lead.number))


def _repeated(sheet: Sheet, at: int) -> bool:
    """另有一格的表头一字不差：说不清这一格是在什么条件下量的。"""
    own = (sheet.titles[at], *sheet.heads[at])
    same = [
        n
        for n, line in enumerate(sheet.heads)
        if (sheet.titles[n], *line) == own
        and any(item.cells[n].number for item in sheet.items)
    ]
    return len(same) > 1


def _names_beside(sheet: Sheet, i: int) -> dict[int, Line]:
    """和第 ``i`` 项在同一个小标题下的各项叫什么，空着的名字补齐。"""
    names: dict[int, Line] = {}
    above: Line = ()
    for n, item in enumerate(sheet.items):
        if item.group == sheet.items[i].group:
            above = names[n] = filled(item.names, above)
    return names


def _one_layer(sheet: Sheet, i: int) -> Iterator[_Row]:
    """只差一层名字的各项。"""
    names = _names_beside(sheet, i)
    own = names.get(i, ())
    for layer in reversed(range(len(own))):
        rest = [k for k in range(len(own)) if k != layer]
        same = {
            n: each[layer]
            for n, each in names.items()
            if all(each[k].text == own[k].text for k in rest)
        }
        fixed = tuple(_said(sheet.over[k], own[k]) for k in rest)
        yield _Row(same, sheet.over[layer], fixed)
    # 第一层写着的各项，别的几层只是附带说明。空着的是上一项的另一行，不能悄悄丢掉。
    first = {n: each[0] for n, each in names.items()}
    if own and all(_aside(sheet, names, layer) for layer in range(1, len(own))):
        yield _Row(first, sheet.over[0])


def _aside(sheet: Sheet, names: dict[int, Line], layer: int) -> bool:
    """这一层名字各项都一样，或者只是附带说明（骨干、出处），不是换了数据集。"""
    over = sheet.over[layer]
    if len({each[layer].text for each in names.values()}) == 1:
        return True
    return bool(over) and bool(_HARMLESS.search(over) or not THINGS.search(over))


def _said(over: str, name: Entry) -> Entry:
    """一层共有的名字怎么说；只写着数的带上表头：「Frames 8」。"""
    if _WORD.search(name.text) or not name.text:
        return name
    return replace(name, text=f"{over} {name.text}".strip(), zh="")


def _two_layers(sheet: Sheet, i: int) -> Iterator[_Row]:
    """各项都算，两层名字合成一个：第一层分得清就只写它，否则第二层写在括号里。"""
    names = _names_beside(sheet, i)
    if (
        len(names.get(i, ())) != 2  # noqa: PLR2004 -- 就是两层
        or sheet.across
        or not METHODS.search(sheet.over[0])
        or not sheet.over[1]
        or THINGS.search(" ".join(sheet.over))
    ):
        return
    firsts = [first.text for first, _ in names.values()]
    labels = {
        n: first
        if firsts.count(first.text) == 1
        else replace(first, text=f"{first.text} ({second.text})", zh="")
        for n, (first, second) in names.items()
    }
    yield _Row(labels, sheet.over[0])


def _sizes(labels: Collection[str], over: Collection[str]) -> list[float]:
    """名字除了一个数都一样、那个数依次变大或变小时，各是多少；否则为空。"""
    if any(map(_CUTOFF.search, labels)) or any(map(_NUMBERED.search, (*over, *labels))):
        return []
    sizes, frames = [], set()
    for label in labels:
        rest = without_extras(label)
        found = numerals(rest)
        if not found:
            return []
        head, _, tail = rest.rpartition(found[-1].text)
        if _NAMED.search(head) and not found[-1].kind:
            return []
        sizes.append(found[-1].full)
        frames.add((head.strip(), tail.strip()))
    steps = {
        (later > earlier) - (later < earlier) for earlier, later in pairwise(sizes)
    }
    return sizes if len(frames) == 1 and steps in ({1}, {-1}) else []


__all__ = ["Series", "series_with"]
