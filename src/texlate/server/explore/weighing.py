"""每处引文替哪几个数作证：逐个比过，记下对得上，还是怎样对不上。

只比数，不比说的是不是一回事；同一张图里引错了对象的由 ``pairing`` 接着看。
"""

from __future__ import annotations

import math
from collections import defaultdict
from typing import TYPE_CHECKING, Final

from texlate.server.explore.backing import claims
from texlate.server.explore.footnotes import MARKED, clauses
from texlate.server.explore.numerals import (
    claimed,
    is_value,
    lookalike,
    numerals,
    on_page,
    printed,
    stated,
    twin,
)
from texlate.server.schemas.blocks import (
    Bar,
    Cite,
    HeatmapBlock,
    LinesBlock,
    Said,
    ScatterPoint,
    Stat,
)

if TYPE_CHECKING:
    from collections.abc import Callable, Sequence

    from pydantic import BaseModel

    from texlate.server.explore.footnotes import Marked
    from texlate.server.explore.numerals import Numeral

    type Around = Callable[[Cite], str]

#: 一句话配了几处引文、哪处都没写着时，最说明问题的原因在前
_ORDER: Final = ("", "sign", "unit", "page", "absent")
#: 一句话里只有说得出是哪个结果的数，缺了才值得一提
_MINOR: Final = {"page", "absent"}


def weigh(part: BaseModel, block: BaseModel, around: Around) -> None:
    """比对一个构件所配的数，就地写进它的出处；``around`` 给出引文那一页的文字。"""
    if isinstance(part, MARKED):
        _weigh_text(part, around)
        return
    cite = getattr(part, "cite", None)
    if not isinstance(cite, Cite) or not cite.found:
        return
    wanted, page = claims(part, block), around(cite)
    if isinstance(part, LinesBlock | HeatmapBlock):
        cite.numbers = stated(wanted, on_page(page))
        return
    drawn = isinstance(part, Stat | Bar | ScatterPoint)
    every = drawn or is_value(getattr(part, "text", ""))
    weigh_numbers(cite, wanted, page, every=every)
    if isinstance(part, ScatterPoint):
        # 横纵坐标常在表格的两行里，一个点只能配一处引文，印在同一页就算。
        cite.numbers = all(each.why in {"", "page"} for each in cite.said)


def weigh_numbers(
    cite: Cite, wanted: Sequence[Numeral], page: str, *, every: bool = False
) -> None:
    """比对一处引文所配的几个数；``page`` 是它那一页的文字。

    数写在一句话里时，缺了也不说明什么的小数目不记；``every`` 为真时一个不漏。
    """
    said = _compared(wanted, cite.quote, page)
    cite.numbers = bool(said) and not any(each.why for each in said)
    cite.said = [
        each
        for claim, each in zip(wanted, said, strict=True)
        if every or _telling(claim, each)
    ]


def _weigh_text(part: Marked, around: Around) -> None:
    """半句话挂着几处引文时合起来看：每个数有一处写着就算，而每一处自己至少写着一个。"""
    cites = {number: cite for number, cite in enumerate(part.cites, 1) if cite.found}
    texts = {number: (cite.quote, around(cite)) for number, cite in cites.items()}
    said: defaultdict[int, list[Said]] = defaultdict(list)
    good: defaultdict[int, list[bool]] = defaultdict(list)
    for clause in clauses(part.text):
        marks = cites.keys() & set(clause.marks)
        wanted = claimed(clause.text)
        results = {mark: _compared(wanted, *texts[mark]) for mark in marks}
        checks = [
            (claim, {mark: each[at] for mark, each in results.items()})
            for at, claim in enumerate(wanted)
        ]
        together = all(any(not each.why for each in row.values()) for _, row in checks)
        for mark in marks if checks else ():
            good[mark].append(together and any(not row[mark].why for _, row in checks))
            said[mark] += [
                row[mark] for claim, row in checks if _worth_saying(claim, row, mark)
            ]
    for mark, results in good.items():
        cite, every = cites[mark], said[mark]
        cite.numbers = all(results)
        cite.said = [each for at, each in enumerate(every) if each not in every[:at]]


def _worth_saying(claim: Numeral, row: dict[int, Said], mark: int) -> bool:
    """这个数要不要记在这一处：别处写着，或者别处的原因更说明问题时不记。"""
    best = min((each.why for each in row.values()), key=_ORDER.index)
    return row[mark].why == best and _telling(claim, row[mark])


def _telling(claim: Numeral, said: Said) -> bool:
    return claim.telling or said.why not in _MINOR


def _compared(wanted: Sequence[Numeral], quote: str, page: str) -> list[Said]:
    """一段话里的各个数，逐个和引文比过。"""
    written = numerals(quote)
    said = [_compare(claim, written, page) for claim in wanted]
    for at, each in enumerate(said):
        # 变化写在终点后面；写在最前面时，终点是最后一个数。
        if each.why == "sign" and _leads_to(
            wanted[at - 1], wanted[at], (*wanted, *written)
        ):
            each.why = ""
    return said


def _leads_to(end: Numeral, change: Numeral, starts: Sequence[Numeral]) -> bool:
    """``change`` 是不是从其中某个数变到 ``end`` 的幅度。

    “78.5% → 75.4%（-3.1）”说的是去掉一步掉多少，原文说的是加上它涨多少：正负相反，却没有
    写错。
    """
    signed = -change.value if change.sign == "-" else change.value
    return any(
        math.isclose(end.value - start.value, signed, abs_tol=change.step / 2)
        for start in starts
        if start is not change
    )


def _compare(claim: Numeral, written: Sequence[Numeral], page: str) -> Said:
    here = on_page(page)
    if found := twin(claim, written):
        return Said(text=claim.text, written=found.text)
    if printed(claim, here):
        return Said(text=claim.text, why="page")
    if alike := lookalike(claim, written):
        why, near = alike
        return Said(text=claim.text, written=near.text, why=why)
    # “32帧”这样的数目，原文里常常只印着 32。
    counted = claim.kind in {"", "count"} and twin(claim, here)
    return Said(text=claim.text, why="page" if counted else "absent")


__all__ = ["weigh", "weigh_numbers"]
