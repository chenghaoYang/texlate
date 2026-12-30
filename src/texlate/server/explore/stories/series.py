"""标题里的那个数在论文的哪张表里，表里还有哪几个可以和它放在一起看。

只认两种排法：各行是同一个量的不同大小（1万行、10万行……），看它怎样随规模变；各行是
不同的方法，看它和别人比怎么样。方法排成一横排的，转过来一样读。各行是不同数据集、不同
指标的，放在一起没有可比的意思，不取。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from itertools import pairwise
from typing import TYPE_CHECKING, Final

from texlate.server.explore.numerals import Numeral, numerals, stated

if TYPE_CHECKING:
    from collections.abc import Collection, Iterable, Iterator, Sequence

    from texlate.server.explore.tables import Entry, Line, Table

#: 至少这么多个数才成一组
_LEAST: Final = 3
#: 误差、区间和括号里的补充不是这一格要说的数；``100.0_0.0%`` 的下标是标准差，``79.5^a``
#: 的上标是表下的注
_EXTRA = re.compile(
    r"\s*[_^]?\s*(?:±|\+/[-−–])\s*[\d.,]+\s*%?|\s*[(\[][^()\[\]]*[)\]]"
    r"|(?<=\d)_[\d.]+|(?<=[\d%])\^[a-z](?![A-Za-z\d])"
)
#: 数的前后还可以有这些：货币、脚注的记号、升降的箭头
_AROUND: Final = " $€£¥+*∗†‡§↑↓"
_BLANK: Final = frozenset({"", "-", "–", "—", "/", "N/A", "n/a"})
#: 名字上方写着这些的，各项是可以相比的做法
_METHODS = re.compile(
    r"\b(?:methods?|models?|approach(?:es)?|systems?|agents?|config(?:uration)?s?"
    r"|variants?|algorithms?|strateg(?:y|ies)|baselines?|drafters?|optimizers?"
    r"|architectures?|encoders?|selectors?|judges?|pipelines?|frameworks?|ablations?"
    r"|arms?|stages?|settings?|protocols?)\b",
    re.IGNORECASE,
)
#: 写着这些的，各项不是一类东西
_THINGS = re.compile(
    r"\b(?:datasets?|benchmarks?|tasks?|metrics?|domains?|categor(?:y|ies)|languages?"
    r"|statistics?|(?:hyper)?parameters?|dimensions?|groups?|competitions?)\b",
    re.IGNORECASE,
)
#: 这样的一行是算出来的差或平均，不是又一种做法；DiffusionDet、Improved DDPM 是做法
_DERIVED = re.compile(
    r"^\W*(?:Δ|(?:delta|diff(?:erence)?|gap|gains?|improv(?:ements?|\.)|reduction)\W*"
    r"(?:$|[(%]|\b(?:over|vs|versus|w\.?r\.?t|from|to|in|of|against|between)\b)"
    r"|(?:average|avg|mean|overall|total|std)\W*$)",
    re.IGNORECASE,
)
#: 行名自己就是一个指标，或写着单位：几行量的不是同一件事
_MEASURED = re.compile(
    r"[(\[]\s*(?:%|ms|s|sec|min|h|GB|MB|[×x$]|tok(?:ens)?/s|fps)\s*[)\]]"
    r"|\b(?:latency|costs?|price|time|accuracy|acc|f1|recall|precision|throughput)\W*$",
    re.IGNORECASE,
)
_OURS = re.compile(r"\bours?\b", re.IGNORECASE)
#: 写着这些的表头说的是量了什么，不是在什么条件下量的
METRIC = re.compile(
    r"[↑↓Δ%]|\b(?:costs?|price|latency|time|ttft|e2e|speed-?up|throughput|memory|gpu|ram"
    r"|acc(?:uracy)?|f1|recall|precision|scores?|rates?|avg|average|mean|overall|loss"
    r"|perplexity|ppl|params?|parameters?|tokens?|flops|size|ratio|share|sparsity"
    r"|density|p\d+|ms|sec|gb|mb|em|bleu|rouge|meteor|cider|chrf|comet|wer|cer|mae|r?mse"
    r"|auc|auroc|mrr|ndcg|map|m?iou|psnr|ssim|lpips|fid|fvd|hits?|top-?\d+)\b",
    re.IGNORECASE,
)
_WORD = re.compile(r"[^\W\d_]{2}")
#: 一个名字拆在两行里写的后半截：「AIRA」下面一行是「-dojo」，「MARS」下面是「(ours)」
_BROKEN = re.compile(r"-[a-z]|\([^()]*\)$")


@dataclass(frozen=True, slots=True)
class Cell:
    """表里的一格：在第几行第几列，说的是哪个数。"""

    row: int
    col: int
    number: Numeral | None


@dataclass(frozen=True, slots=True)
class Item:
    """表里的一项：几层名字和各格的数；``group`` 是它在第几个小标题下面。"""

    names: Line
    cells: tuple[Cell, ...]
    group: int = 0


@dataclass(frozen=True, slots=True)
class Sheet:
    """一张表。``items`` 是要放在一起比的各项，``heads`` 是每一格量的是什么。

    ``over`` 是各层名字上方的表头，说明各项是什么。
    """

    table: Table
    items: tuple[Item, ...]
    heads: tuple[Line, ...]
    over: tuple[str, ...]

    def turned(self) -> Sheet:
        """换成每一列一项。"""
        columns = zip(*(item.cells for item in self.items), strict=True)
        items = tuple(map(Item, self.heads, columns))
        names = tuple(item.names for item in self.items)
        return Sheet(self.table, items, names, ("",) * len(self.heads[0]))

    def text(self, cell: Cell) -> str:
        """一格里原来写着什么。"""
        return self.table.rows[cell.row][cell.col].text


@dataclass(frozen=True, slots=True)
class Series:
    """放在一起看的一组数：``picked`` 是 ``sheet`` 里的哪几项，都取第 ``at`` 格。

    ``lead`` 是其中标题说的那一项；``scale`` 为真时各项是同一个量从小到大；``over`` 是
    ``labels`` 上方的表头。``peers`` 是和它们并列的全部几项，连同这一格空着的。
    """

    sheet: Sheet
    picked: tuple[int, ...]
    labels: Line
    over: str
    at: int
    lead: int
    scale: bool
    peers: tuple[int, ...] = ()

    def left_out(self, at: int) -> int:
        """第 ``at`` 格也有数、却不在 ``picked`` 里的还有几项。"""
        rest = (n for n in self.peers if n not in self.picked)
        return sum(self.sheet.items[n].cells[at].number is not None for n in rest)

    def head(self, at: int) -> str:
        """第 ``at`` 格量的是什么：表头各层合起来写，重复的和空着的不写。"""
        texts = (entry.text for entry in self.sheet.heads[at])
        return " ".join(dict.fromkeys(filter(None, texts)))

    def cells(self, at: int | None = None) -> list[Cell]:
        """各项的这一格；``at`` 换成量别的东西的一格。"""
        place = self.at if at is None else at
        return [self.sheet.items[i].cells[place] for i in self.picked]

    def full(self, at: int) -> bool:
        """这一格各项都有数，单位也相同。"""
        first, *rest = (cell.number for cell in self.cells(at))
        return all(_comparable(number, first) for number in (first, *rest))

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
            and all(text and not METRIC.search(text) for text in apart[0])
            and any(METRIC.search(own) for own, its in layers if own == its)
        )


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
    told = _Told(numerals(claim), numerals(quote), name)
    places = [
        (told.backing(sheet, i, at), sheet, i, at)
        for sheet in map(sheet_of, tables)
        for i, item in enumerate(sheet.items)
        for at, cell in enumerate(item.cells)
        if cell.number and stated(wanted, [cell.number])
    ]
    most = max((backing for backing, *_ in places), default=0)
    if not most:
        return None
    found = [
        _best(sheet, i, at, told) for backing, sheet, i, at in places if backing == most
    ]
    if len({_figures(series) for series in found}) != 1:
        return None
    # 两项的数一样大时，标题说的是论文自己的那一项；看不出是哪一项就不取。
    leads = {series.lead: series for series in found if series}
    mine = [each for each in leads.values() if told.owns(each.labels[each.lead].text)]
    chosen = [*leads.values()] if len(leads) == 1 else mine
    return chosen[0] if len(chosen) == 1 else None


def _figures(series: Series | None) -> tuple[float, ...]:
    return tuple(c.number.full for c in series.cells() if c.number) if series else ()


# ---------- 读表 ----------


def main_number(text: str) -> Numeral | None:
    """一格里写的那个数，去掉误差和补充；写着几个数、或主要是文字的为空。"""
    rest = _EXTRA.sub("", text)
    found = numerals(rest)
    if len(found) != 1:
        return None
    return None if rest.replace(found[0].text, "", 1).strip(_AROUND) else found[0]


def sheet_of(table: Table) -> Sheet:
    """按行读一张表：左边几列是名字，其余是数。"""
    heads = tuple(line for line in table.heads if not _merged(line))
    rows = [*enumerate(table.rows)]
    if not heads:
        # 有的表没有标出表头，开头几行没有数的就是。
        first = next((n for n, row in rows if any(map(_numeric, row[1:]))), 0)
        heads, rows = table.rows[:first], rows[first:]
    body, group = [], 0
    for n, row in rows:
        if _merged(row):
            group += 1
        else:
            body.append((n, row, group))
    left = _names_until(heads, body)
    items = tuple(
        Item(
            row[:left],
            tuple(
                Cell(n, col, main_number(entry.text))
                for col, entry in enumerate(row[left:], left)
            ),
            group,
        )
        for n, row, group in body
    )
    columns = [*zip(*heads, strict=True)] or [()] * len((*table.heads, *table.rows)[0])
    over = tuple(" ".join(entry.text for entry in column) for column in columns[:left])
    return Sheet(table, items, tuple(columns[left:]), over)


def _merged(line: Line) -> bool:
    """整行并成一格：小标题，或表下的说明。"""
    return len(line) > 1 and len({entry.text for entry in line}) == 1


def _numeric(entry: Entry) -> bool:
    return main_number(entry.text) is not None


def _names_until(heads: Sequence[Line], body: Sequence[tuple[int, Line, int]]) -> int:
    """名字占左边几列：第一列总是；接着的几列写的是文字、或与它同属一个表头的也是。

    这样还分不清各行时，再往右补：同一个方法在 8 帧、16 帧各有一行。
    """
    rows = [row for _, row, _ in body]
    wide = len(rows[0]) if rows else 1
    left = 1
    while left < wide - 1 and (
        _wordy(row[left] for row in rows)
        or (heads and all(line[left] == line[0] for line in heads))
    ):
        left += 1
    while left < wide - 1 and _twins(body, left) and _set(row[left] for row in rows):
        left += 1
    return left


def _wordy(column: Iterable[Entry]) -> bool:
    filled = [entry for entry in column if entry.text not in _BLANK]
    return sum(not _numeric(entry) for entry in filled) * 2 > len(filled)


def _set(column: Iterable[Entry]) -> bool:
    """一列都是整数，像是设定（帧数、预算），不是测出来的结果。"""
    numbers = [number for entry in column if (number := main_number(entry.text))]
    return all(each.value % 1 == 0 and each.kind != "percent" for each in numbers)


def _twins(body: Iterable[tuple[int, Line, int]], left: int) -> bool:
    """只看前几列，有没有两行分不清；名字空着的算作和上一行同名。"""
    seen: set[tuple[object, ...]] = set()
    names: Line = ()
    for _, row, group in body:
        if _DERIVED.match(row[0].text):
            continue
        names = _filled(row[:left], names)
        mark = (group, *(entry.text for entry in names))
        if mark in seen:
            return True
        seen.add(mark)
    return False


def _filled(names: Line, above: Line) -> Line:
    """空着的名字照上一行的。"""
    return tuple(
        entry if entry.text or not above else above[n] for n, entry in enumerate(names)
    )


# ---------- 找那一组 ----------


@dataclass(frozen=True, slots=True)
class _Told:
    """论点和引文里写着的数，和论文自己的方法叫什么。"""

    claim: Sequence[Numeral]
    quote: Sequence[Numeral]
    name: str

    def says(self, number: Numeral | None) -> bool:
        """写着这个数；一位数到处都有，单位也一样才算。"""
        if number is None:
            return False
        digits = sum(ch.isdigit() for ch in number.text)
        return any(
            stated([number], [each])
            and (digits > 1 or (number.kind != "" and number.kind == each.kind))
            for each in (*self.claim, *self.quote)
        )

    def owns(self, label: str) -> bool:
        """这个名字说的是论文自己的方法。"""
        own = self.name.casefold()
        return bool(_OURS.search(label)) or (own != "" and own in label.casefold())

    def backing(self, sheet: Sheet, i: int, at: int) -> int:
        """同一行、同一列里还有几个数也写着。"""
        item = sheet.items[i]
        around = [
            *(cell.number for n, cell in enumerate(item.cells) if n != at),
            *(other.cells[at].number for other in sheet.items if other is not item),
            *(main_number(entry.text) for entry in item.names),
        ]
        return sum(map(self.says, around))


@dataclass(frozen=True, slots=True)
class _Row:
    """可能放在一起的几项，各叫什么；``over`` 是这些名字上方的表头。"""

    picked: list[int]
    labels: list[Entry]
    over: str


def _best(sheet: Sheet, i: int, at: int, told: _Told) -> Series | None:
    """过这一格的几组里，论点提到得最多的一组；一样多时先和别的方法比。"""

    def order(series: Series) -> tuple[int, bool, int]:
        numbers = [cell.number for cell in series.cells()]
        return sum(map(told.says, numbers)), not series.scale, len(numbers)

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
    lead = sheet.items[i].cells[at].number
    if any(_misfit(sheet, sheet.items[n].cells[at], lead) for n in row.picked):
        return None
    kept = [
        (n, label)
        for n, label in zip(row.picked, row.labels, strict=True)
        if _comparable(sheet.items[n].cells[at].number, lead)
    ]
    if i not in {n for n, _ in kept} or len(kept) < _LEAST:
        return None
    picked, labels = zip(*kept, strict=True)
    sizes = _sizes([label.text for label in labels])
    if sizes and stated(numerals(labels[picked.index(i)].text)[-1:], told.claim):
        if sizes[0] > sizes[-1]:
            picked, labels = picked[::-1], labels[::-1]
    elif sizes or not _rivals([label.text for label in labels], row.over, told):
        return None
    lead_at = picked.index(i)
    return Series(
        sheet,
        picked,
        labels,
        row.over,
        at,
        lead_at,
        scale=bool(sizes),
        peers=tuple(row.picked),
    )


def _comparable(number: Numeral | None, lead: Numeral | None) -> bool:
    """单位和写法都与标题那个数一样，也不是负数；只有一个带加号的，是算出来的差。"""
    return (
        number is not None
        and lead is not None
        and number.sign == lead.sign != "-"
        and (number.kind, number.size) == (lead.kind, lead.size)
    )


def _misfit(sheet: Sheet, cell: Cell, lead: Numeral | None) -> bool:
    """这一格写着数，却和标题那个数单位不同，或者读不准。

    悄悄少画一项，读者会以为没有它，最强的对手可能就这样不见了；所以整组都不取。空着的和
    带加号的差不算。
    """
    if cell.number is None:
        return any(map(str.isdigit, sheet.text(cell)))
    signs = {cell.number.sign, lead.sign if lead else ""}
    return signs != {"", "+"} and not _comparable(cell.number, lead)


def _names_beside(sheet: Sheet, i: int) -> dict[int, Line]:
    """和第 ``i`` 项在同一个小标题下的各项叫什么，空着的名字补齐；算出来的差不算一项。"""
    names: dict[int, Line] = {}
    above: Line = ()
    for n, item in enumerate(sheet.items):
        if item.group == sheet.items[i].group:
            above = _filled(item.names, above)
            if not any(_DERIVED.match(entry.text) for entry in above):
                names[n] = above
    return names


def _one_layer(sheet: Sheet, i: int) -> Iterator[_Row]:
    """只差一层名字的各项；重名的不算。"""
    names = _names_beside(sheet, i)
    own = names.get(i, ())
    first = [n for n in names if any(e.text for e in sheet.items[n].names[:1])]
    lines = [(first, 0)] if i in first else []
    for layer in reversed(range(len(own))):
        same = [
            n
            for n, each in names.items()
            if all(
                a.text == b.text
                for k, (a, b) in enumerate(zip(each, own, strict=True))
                if k != layer
            )
        ]
        lines.append((same, layer))
    for picked, layer in lines:
        labels = [names[n][layer] for n in picked]
        if len({label.text for label in labels}) == len(labels):
            yield _Row(picked, labels, sheet.over[layer])


def _two_layers(sheet: Sheet, i: int) -> Iterator[_Row]:
    """各项都算，两层名字合成一个：第一层分得清就只写它，否则第二层写在括号里。"""
    names = _names_beside(sheet, i)
    if len(names.get(i, ())) != 2 or _THINGS.search(" ".join(sheet.over)):  # noqa: PLR2004 -- 就是两层
        return
    firsts = [first.text for first, _ in names.values()]
    labels = [
        first
        if firsts.count(first.text) == 1
        else replace(first, text=f"{first.text} ({second.text})", zh="")
        for first, second in names.values()
    ]
    yield _Row([*names], labels, sheet.over[0])


def _sizes(labels: Collection[str]) -> list[float]:
    """名字除了一个数都一样、那个数依次变大或变小时，各是多少；否则为空。"""
    sizes, frames = [], set()
    for label in labels:
        rest = _EXTRA.sub("", label)
        found = numerals(rest)
        if not found:
            return []
        sizes.append(found[-1].full)
        head, _, tail = rest.rpartition(found[-1].text)
        frames.add((head.strip(), tail.strip()))
    steps = {
        (later > earlier) - (later < earlier) for earlier, later in pairwise(sizes)
    }
    return sizes if len(frames) == 1 and steps in ({1}, {-1}) else []


def _rivals(labels: Collection[str], over: str, told: _Told) -> bool:
    """各项是可以相比的做法：表头这么说，或其中有这篇论文自己的方法。"""
    if not all(_WORD.search(label) and not _BROKEN.match(label) for label in labels):
        return False
    if any(map(_MEASURED.search, labels)):
        return False
    if _THINGS.search(over) and not _METHODS.search(over):
        return False
    return bool(_METHODS.search(over)) or any(map(told.owns, labels))


__all__ = [
    "METRIC",
    "Cell",
    "Item",
    "Series",
    "Sheet",
    "main_number",
    "series_with",
    "sheet_of",
]
