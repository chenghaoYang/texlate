"""把一张表读成可以放在一起比的样子：左边几列是名字，其余每一格是量出来的一个数。

小标题底下另起一组；半路又写了一遍表头的，往后照新的表头读。前后两截量的不是同一件事，不能
混在一起。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from texlate.server.explore.numerals import claimed, numerals
from texlate.server.explore.tables import Entry

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Sequence

    from texlate.server.explore.numerals import Numeral
    from texlate.server.explore.tables import Line, Table

#: 误差、区间和括号里的补充不是这一格要说的数；``100.0_0.0%`` 的下标是标准差，``79.5^a``
#: 的上标是表下的注。连着的空白先并成一个，才不会反复回头去试
_EXTRA = re.compile(
    r" ?[_^]? ?(?:±|\+/[-−–]) ?[\d.,]+ ?%?| ?[(\[][^()\[\]]*[)\]]"
    r"|(?<=\d)_[\d.]+|(?<=[\d%])\^[a-z](?![A-Za-z\d])"
)
#: 数的前后还可以有这些：货币、脚注的记号、升降的箭头
_AROUND: Final = " $€£¥+*∗†‡§↑↓"
_ARROW = re.compile(r"[↑↓]")
#: 括号里另写着的一个数，没有正负号
_BRACKETED = re.compile(r"[(\[]\s*(\d[^()\[\]]*)[)\]]")
#: 单独占一行的误差：「(0.3)」「±0.3」
_ERROR = re.compile(r"\([\d.,\s%±]+\)|± ?[\d.,]+ ?%?")
#: 括号里写着数的补充
_NOTED = re.compile(r"[(\[][^()\[\]]*\d[^()\[\]]*[)\]]")
#: 比这还长的一格写的是一段话
_LONGEST: Final = 120
_BLANK: Final = frozenset({"", "-", "–", "—", "/", "N/A", "n/a"})
#: 没有测出来，或只答有没有
_MISSING = re.compile(
    r"\W*(?:oom|oot|n\.?/?a\.?|nan|none|tbd|time-?out|out of (?:memory|time)"
    r"|fail(?:ed|s|ure)?|error|diverged?|not reported|yes|no|[xX✓✗✔✘×])?\W*",
    re.IGNORECASE,
)
#: 写着这些的表头说的是量了什么，不是在什么条件下量的
METRIC = re.compile(
    r"[↑↓Δ%]|\b(?:costs?|price|latency|time|ttft|e2e|speed(?:-?up)?|throughput|memory|gpu"
    r"|ram|acc(?:\b\.?|uracy)|f1|recall|precision|scores?|rates?|avg|average|mean|overall"
    r"|loss|err(?:or)?s?|perplexity|ppl|params?|parameters?|tokens?|flops|size|ratio"
    r"|share|sparsity|density|p\d+|ms|sec|gb|mb|fps|em|bleu|rouge|meteor|cider|chrf"
    r"|comet|wer|cer|mae|r?mse|auc|auroc|mrr|ndcg|map|m?iou|psnr|ssim|lpips|fid|fvd"
    r"|hits?|elo|asr|m?ap\d*|sr|pass|success|win|top-?\d+)(?!\w)",
    re.IGNORECASE,
)
#: 写着这些的，各项是可以相比的做法
METHODS = re.compile(
    r"\b(?:methods?|models?|approach(?:es)?|systems?|agents?|config(?:uration)?s?"
    r"|variants?|algorithms?|strateg(?:y|ies)|baselines?|drafters?|optimizers?"
    r"|architectures?|encoders?|selectors?|judges?|pipelines?|frameworks?|ablations?"
    r"|arms?|stages?|settings?|protocols?)\b",
    re.IGNORECASE,
)
#: 写着这些的，各项不是一类东西
THINGS = re.compile(
    r"\b(?:data(?:sets?)?|sets?|suites?|collections?|corp(?:us|ora)|benchmarks?|tasks?"
    r"|evaluations?|metrics?|measures?|domains?|categor(?:y|ies)|class(?:es)?"
    r"|languages?(?!\s+models?)|splits?|subsets?|scenes?|sequences?|subjects?"
    r"|environments?|statistics?|(?:hyper)?-?parameters?|quantit(?:y|ies)"
    r"|dimensions?|groups?|competitions?)\b",
    re.IGNORECASE,
)
#: 斜线分成两半的表头，两半的字连在一起：「MethodDataset」
_JOINT = re.compile(r"(?<=[a-z])(?=[A-Z])")
_LETTER = re.compile(r"[^\W\d_]")
#: 「R@1」「P@10」里的数是指标名字的一部分
_AT = re.compile(r"@\s?\d+")


_NOTHING: Final = Entry("")


@dataclass(frozen=True, slots=True)
class Cell:
    """表里的一格：在第几行第几列，说的是哪个数。"""

    row: int
    col: int
    number: Numeral | None


@dataclass(frozen=True, slots=True)
class Item:
    """表里的一项：几层名字和各格的数；它在第 ``group`` 个小标题 ``title`` 下面。"""

    names: Line
    cells: tuple[Cell, ...]
    group: int = 0
    title: Entry = _NOTHING


@dataclass(frozen=True, slots=True)
class Sheet:
    """一张表，或表头换过以后的一截。

    ``items`` 是要放在一起比的各项，``over`` 是各层名字上方的表头，说明各项是什么；
    ``heads`` 是每一格量的是什么，``titles`` 是它另在哪个小标题下面。``common`` 是通栏写着的
    表头。``across`` 表示各项本来排成一横排，``corner`` 是原来那几列名字上方的表头。
    ``sound`` 为假时有几行看不出是表头还是数据，整张不能用。
    """

    table: Table
    items: tuple[Item, ...]
    heads: tuple[Line, ...]
    over: tuple[str, ...]
    titles: Line
    common: Entry = _NOTHING
    across: bool = False
    corner: str = ""
    sound: bool = True

    def turned(self) -> Sheet:
        """换成每一列一项。"""
        columns = zip(*(item.cells for item in self.items), strict=True)
        names: list[Line] = []
        for n, item in enumerate(self.items):
            beside = n and self.items[n - 1].group == item.group
            names.append(filled(item.names, names[-1] if beside else ()))
        return Sheet(
            table=self.table,
            items=tuple(map(Item, self.heads, columns)),
            heads=tuple(names),
            over=("",) * len(self.heads[0]),
            titles=tuple(item.title for item in self.items),
            common=self.common,
            across=True,
            corner=" ".join(self.over).strip(),
            sound=self.sound,
        )

    def text(self, cell: Cell) -> str:
        """一格里原来写着什么。"""
        return self.table.rows[cell.row][cell.col].text

    def level(self, cell: Cell) -> bool:
        """这一格写的是现在的数，而且只归它自己：不是变了多少，也没有和旁边一格合并。"""
        row, col = self.table.rows[cell.row], cell.col
        merged = any(
            0 <= n < len(row) and row[n] is row[col] for n in (col - 1, col + 1)
        )
        return cell.number is not None and not merged and not _moved(row[col].text)


# ---------- 一格 ----------


def without_extras(text: str) -> str:
    """去掉误差、括号里的补充和脚注的记号。"""
    return _EXTRA.sub("", " ".join(text.split()))


def main_number(text: str) -> Numeral | None:
    """一格里写的那个数，去掉误差和补充；写着几个数、或主要是文字的为空。"""
    if len(text) > _LONGEST or not any(map(str.isdigit, text)):
        return None
    rest = without_extras(text)
    found = numerals(rest)
    if len(found) != 1:
        return None
    return None if rest.replace(found[0].text, "", 1).strip(_AROUND) else found[0]


def shows(text: str, number: Numeral) -> bool:
    """字面上有没有这个数的数字。逐个去认很慢，先这样筛一遍；0.812 和 .812 算一样。"""
    return f"{number.value:.12g}".lstrip("0") in text.replace(",", "")


def _moved(text: str) -> bool:
    """写的是变了多少：「↓3.2」；「3.2 (78.0)」里括号外的小得多，也多半是差。

    「81.2 (↑20.0)」里变化另写在括号里，前面的仍是现在的数。
    """
    if _ARROW.search(_NOTED.sub("", text)):
        return True
    number, beside = main_number(text), _BRACKETED.search(text)
    other = main_number(beside[1]) if beside else None
    return bool(number and other and other.value > number.value)


def _numeric(entry: Entry) -> bool:
    return main_number(entry.text) is not None


# ---------- 读表 ----------


@dataclass(slots=True)
class _Part:
    """表头相同的一截；每行是第几行、写着什么、在第几个小标题下面、那个小标题。"""

    heads: tuple[Line, ...]
    rows: list[tuple[int, Line, int, Entry]]


def sheets_of(table: Table, derived: Callable[[str], bool]) -> list[Sheet]:
    """按行读一张表，表头换过几次就是几截。

    ``derived`` 判断一个名字说的是不是算出来的差或平均，数有几种做法时不算它。
    """
    heads = tuple(line for line in table.heads if not _spanning(line))
    rows = [*enumerate(table.rows)]
    if not heads:
        # 有的表没有标出表头，开头几行没有数的就是。
        first = next((n for n, row in rows if any(map(_numeric, row[1:]))), 0)
        heads, rows = table.rows[:first], rows[first:]
        heads = tuple(line for line in heads if not _spanning(line))
    common = _together([x[0] for x in table.heads if _spanning(x) and x[0].text])
    parts, sound = _parts(heads, rows)
    left = _names_until(heads, [row for part in parts for row in part.rows], derived)
    width = len((*table.heads, *table.rows)[0])
    return [_sheet(table, part, left, width, common, sound=sound) for part in parts]


def _sheet(  # noqa: PLR0913 -- 一截表格的全部材料
    table: Table, part: _Part, left: int, width: int, common: Entry, *, sound: bool
) -> Sheet:
    items = tuple(
        Item(
            row[:left],
            tuple(
                Cell(n, col, main_number(entry.text))
                for col, entry in enumerate(row[left:], left)
            ),
            group,
            title,
        )
        for n, row, group, title in part.rows
    )
    # 没有表头的，当作有一行空着的：转过来以后，各项还是得有一个名字。
    columns = [*zip(*part.heads, strict=True)] or [(_NOTHING,)] * width
    over = tuple(
        _JOINT.sub(" ", " ".join(entry.text for entry in column))
        for column in columns[:left]
    )
    blank = (_NOTHING,) * (width - left)
    return Sheet(
        table, items, tuple(columns[left:]), over, blank, common=common, sound=sound
    )


def _parts(
    heads: tuple[Line, ...], rows: Sequence[tuple[int, Line]]
) -> tuple[list[_Part], bool]:
    """按小标题分组，按重写的表头分截；第二项为假表示有的行看不出是什么。"""
    reader = _Reader(heads, [row for _, row in rows])
    waiting: list[Line] = []
    parts = [_Part(heads, [])]
    group, title, sound, plain = 0, _NOTHING, True, False
    for n, row in rows:
        kind = reader.kind(row)
        sound = sound and kind != "unclear"
        if kind == "note":
            continue
        if kind != "data":
            waiting.append(row)
            continue
        if waiting:
            again = reader.header(waiting)
            if again:
                sound = sound and (not heads or len(again) == len(heads))
                parts.append(_Part(again, []))
            titles = [x for x in waiting if x not in again and _only(x)]
            named = [*filter(None, map(_only, titles))]
            # 前面几行上面没有，半路才有一行只写着名字：不一定是小标题，也可能是没有结果的
            # 一种做法，或拆成两行写的名字；认错了，它上面的几项就悄悄不见了。
            bare = not all(map(_spanning, titles))
            sound = sound and (plain or not bare or not parts[-1].rows)
            plain = plain or bare
            # 只空着一行的是隔开一点好看，和画一条横线一样，不是另一组。
            if named or again:
                group, title = group + 1, _together(named)
            waiting = []
        parts[-1].rows.append((n, row, group, title))
    return [part for part in parts if part.rows], sound


class _Reader:
    """看一行是数据、小标题，还是又写了一遍的表头。"""

    def __init__(self, heads: Sequence[Line], rows: Sequence[Line]) -> None:
        columns = [*zip(*rows, strict=True)]
        self._heads = {line[0].text.casefold() for line in heads if line[0].text}
        self._figures = [n for n, x in enumerate(columns) if n and not _wordy(x)]

    def kind(self, row: Line) -> str:
        """``data``、``title``（空着的一行也算）、``header``；都不像时为 ``unclear``。

        ``note`` 是写在上一行数下面的误差，自己不是一项。
        """
        beneath = [entry.text for entry in row if entry.text]
        if beneath and not row[0].text and all(map(_ERROR.fullmatch, beneath)):
            return "note"
        if not beneath or _only(row):
            return "title"
        words = [row[n].text for n in self._figures]
        words = [text for text in words if not _MISSING.fullmatch(text)]
        if not words or not all(map(_only_words, words)):
            return "data"
        first = row[0].text
        if (
            any(map(METRIC.search, words))
            or first.casefold() in self._heads
            or METHODS.fullmatch(first)
            or THINGS.fullmatch(first)
        ):
            return "header"
        return "unclear" if len({*words}) > 1 else "data"

    def header(self, lines: Sequence[Line]) -> tuple[Line, ...]:
        """连着的几行里重写的表头；它上面跨几列、左边空着的一行也算。"""
        if not any(self.kind(line) == "header" for line in lines):
            return ()
        return tuple(
            line
            for line in lines
            if self.kind(line) != "title" or not (line[0].text or _spanning(line))
        )


def _only_words(text: str) -> bool:
    """写的是字，不带着数；「Top-5」「CIFAR-100」里的数是名字的一部分。"""
    return bool(_LETTER.search(text)) and not claimed(_AT.sub("", text))


def _spanning(line: Line) -> bool:
    """整行并成一格：小标题，或表下的说明。"""
    return len(line) > 1 and len({entry.text for entry in line}) == 1


def _only(line: Line) -> Entry | None:
    """一行里只写着一样东西、又不是数的，那就是小标题；不是时为空。"""
    found = {entry.text: entry for entry in line if entry.text}
    if len(line) < 2 or len(found) != 1:  # noqa: PLR2004 -- 只有一列的不成表
        return None
    ((text, entry),) = found.items()
    return None if main_number(text) else entry


def _together(titles: Sequence[Entry]) -> Entry:
    """接连几行小标题合成一个，大的在前。"""
    zh = [entry.zh or entry.text for entry in titles]
    return Entry(
        " · ".join(entry.text for entry in titles),
        " · ".join(zh) if any(entry.zh for entry in titles) else "",
    )


def _names_until(
    heads: Sequence[Line],
    body: Sequence[tuple[int, Line, int, Entry]],
    derived: Callable[[str], bool],
) -> int:
    """名字占左边几列：第一列总是；接着的几列写的是文字、或与它同属一个表头的也是。

    这样还分不清各行时，再往右补：同一个方法在 8 帧、16 帧各有一行。
    """
    rows = [row for _, row, *_ in body]
    wide = len(rows[0]) if rows else 1
    left = 1
    while left < wide - 1 and (
        _wordy(row[left] for row in rows)
        or (heads and all(line[left] == line[0] for line in heads))
    ):
        left += 1
    kept = [(group, row) for _, row, group, _ in body if not derived(row[0].text)]
    while left < wide - 1 and _twins(kept, left) and _set(row[left] for row in rows):
        left += 1
    return left


def _wordy(column: Iterable[Entry]) -> bool:
    filled = [entry for entry in column if entry.text not in _BLANK]
    return sum(not _numeric(entry) for entry in filled) * 2 > len(filled)


def _set(column: Iterable[Entry]) -> bool:
    """一列都是整数，像是设定（帧数、预算），不是测出来的结果。"""
    numbers = [number for entry in column if (number := main_number(entry.text))]
    return all(each.value % 1 == 0 and each.kind != "percent" for each in numbers)


def _twins(body: Iterable[tuple[int, Line]], left: int) -> bool:
    """只看前几列，有没有两行分不清；名字空着的算作和上一行同名。"""
    seen: set[tuple[object, ...]] = set()
    names: Line = ()
    for group, row in body:
        names = filled(row[:left], names)
        mark = (group, *(entry.text for entry in names))
        if mark in seen:
            return True
        seen.add(mark)
    return False


def filled(names: Line, above: Line) -> Line:
    """空着的名字照上一行的。"""
    return tuple(
        entry if entry.text or not above else above[n] for n, entry in enumerate(names)
    )


__all__ = [
    "METHODS",
    "METRIC",
    "THINGS",
    "Cell",
    "Item",
    "Sheet",
    "filled",
    "main_number",
    "sheets_of",
    "shows",
    "without_extras",
]
