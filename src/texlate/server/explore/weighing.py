"""每处引文替哪几个数作证：逐个比过，记下对得上，还是怎样对不上。

只比数，不比说的是不是一回事；同一张图里引错了对象的由 ``pairing`` 接着看。
"""

from __future__ import annotations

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
    said = [(claim, _compare(claim, cite.quote, page)) for claim in wanted]
    cite.numbers = bool(said) and not any(each.why for _, each in said)
    cite.said = [each for claim, each in said if every or _telling(claim, each)]


def _weigh_text(part: Marked, around: Around) -> None:
    """半句话挂着几处引文时合起来看：每个数有一处写着就算，而每一处自己至少写着一个。"""
    cites = {number: cite for number, cite in enumerate(part.cites, 1) if cite.found}
    texts = {number: (cite.quote, around(cite)) for number, cite in cites.items()}
    said: defaultdict[int, list[Said]] = defaultdict(list)
    good: defaultdict[int, list[bool]] = defaultdict(list)
    for clause in clauses(part.text):
        marks = cites.keys() & set(clause.marks)
        checks = [
            (claim, {mark: _compare(claim, *texts[mark]) for mark in marks})
            for claim in claimed(clause.text)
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


def _compare(claim: Numeral, quote: str, page: str) -> Said:
    written = numerals(quote)
    if found := twin(claim, written):
        return Said(text=claim.text, written=found.text)
    if printed(claim, on_page(page)):
        return Said(text=claim.text, why="page")
    if alike := lookalike(claim, written):
        why, near = alike
        return Said(text=claim.text, written=near.text, why=why)
    return Said(text=claim.text, why="absent")


__all__ = ["weigh", "weigh_numbers"]
