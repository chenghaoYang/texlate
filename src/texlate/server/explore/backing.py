"""实测值点得回原文：所配的引文没写着它时，就近补上写着它的那一处。

助手常引对了段落，却差了一句：数写在下一句，或写在表头那一行。这里只在读过的原文里找，
不再问模型：先把引文往两头放宽，再看别的摘录里有没有。都没有就维持原样，界面也就只说
引文见于哪一页，不说数字也在。
"""

from __future__ import annotations

import re
from itertools import product
from typing import TYPE_CHECKING, Final

from texlate.server.evidence import TABLES, squash
from texlate.server.explore.footnotes import MARKED, Clause, clauses
from texlate.server.explore.numerals import claimed, measured, numerals, stated
from texlate.server.schemas.blocks import (
    MAX_CITES,
    Cite,
    ExplorerBlock,
    HeatmapBlock,
    LinesBlock,
    QuoteBlock,
)

if TYPE_CHECKING:
    from collections.abc import Collection, Iterable, Sequence

    from pydantic import BaseModel

    from texlate.server.explore.footnotes import Marked
    from texlate.server.explore.grounding import Sources
    from texlate.server.explore.numerals import Numeral

#: 构件里会写数的字段
FIELDS: Final = ("value", "x", "y", "text", "detail", "reason")
#: 引文就是正文、或整块共用一处出处的，不动
_WHOLE: Final = (QuoteBlock, LinesBlock, HeatmapBlock, ExplorerBlock)
#: 放宽以后最多这么多字符，再长就不像一处引文了
_WIDEST: Final = 600
#: 助手自己推出来的话以此开头，不配出处
_INFERRED: Final = "推断"
_DECIMAL: Final = re.compile(r"\d\.\d")
_WORD: Final = re.compile(r"\S+")
_PADDING: Final = re.compile(r"[^\S\n]{2,}")
#: 可以断开的地方：句末，或空行
_BREAK: Final = re.compile(r"(?<=[.!?])\s+(?=[A-Z“\"•])|(?<=[。！？])|\n\s*\n")
#: 表格的一行至少有这么多格
_CELLS: Final = 3


def back(part: BaseModel, sources: Sources) -> None:
    """给一个构件里的实测值补上出处，就地改；原有的出处须已核对过。"""
    if isinstance(part, MARKED):
        _back_text(part, sources)
    elif not isinstance(part, _WHOLE):
        _back_part(part, sources)


def _back_part(part: BaseModel, sources: Sources) -> None:
    """只能有一处出处的构件：放宽它。"""
    cite = getattr(part, "cite", None)
    if not isinstance(cite, Cite) or not cite.found:
        return
    said = " ".join(str(getattr(part, name, "")) for name in FIELDS)
    if absent := _absent(measured(said), [cite]):
        _widen(cite, absent, sources)


def _back_text(part: Marked, sources: Sources) -> None:
    """正文：放宽已有的引文，或在写着数的那半句后面添一个角标。"""
    text, at = "", 0
    for clause in clauses(part.text):
        number = _another(clause, part.cites, sources)
        text += part.text[at : clause.end] + (f"[{number}]" if number else "")
        at = clause.end
    part.text = text + part.text[at:]


def _another(clause: Clause, cites: list[Cite], sources: Sources) -> int:
    """这半句还要添第几处出处，没列出的先列进 ``cites``；不用添时为 0。"""
    listed = enumerate(cites, 1)
    own = [cite for number, cite in listed if number in clause.marks and cite.found]
    absent = _absent(measured(clause.text), own)
    if not absent or any(_widen(cite, absent, sources) for cite in own):
        return 0
    if own:
        found = _passage(absent, {cite.paper for cite in own}, sources)
    else:
        found = (
            _passage(claimed(clause.text), (), sources) if _telling(clause) else None
        )
    if found is None:
        return 0
    if found not in cites:
        if len(cites) == MAX_CITES:
            return 0
        cites.append(found)
    return cites.index(found) + 1


def _absent(wanted: Iterable[Numeral], cites: Iterable[Cite]) -> list[Numeral]:
    """这几处引文都没写着的数。"""
    written = [each for cite in cites for each in numerals(cite.quote)]
    return [claim for claim in wanted if not stated([claim], written)]


def _telling(clause: Clause) -> bool:
    """单凭里面的数认得出说的是哪一处：孤零零一个 256 在哪篇里都可能出现，不行。"""
    if clause.text.startswith(_INFERRED):
        return False
    return len(measured(clause.text)) > 1 or bool(_DECIMAL.search(clause.text))


def _passage(
    wanted: Sequence[Numeral], papers: Collection[str], sources: Sources
) -> Cite | None:
    """已核对的摘录里写着全部这些数的一处；不知道是哪篇时，只有一篇写着才算。"""
    found = [
        cite
        for cite in sources.evidence.values()
        if (not papers or cite.paper in papers) and stated(wanted, numerals(cite.quote))
    ]
    return found[0].model_copy() if len({cite.paper for cite in found}) == 1 else None


# ---------- 放宽引文 ----------


def _widen(cite: Cite, wanted: Sequence[Numeral], sources: Sources) -> bool:
    """把引文往两头放宽到写着这些数为止，取最短的一段；太远时不动，返回假。"""
    # 表格另外列在页末，和正文之间隔着一行说明，引文不能跨过去。
    for region in sources.around(cite).split(TABLES):
        page = _PADDING.sub("  ", region)
        if place := _place(page, cite.quote):
            wider = _nearest(page, place, wanted)
            cite.quote = wider or cite.quote
            return bool(wider)
    return False


def _nearest(page: str, place: tuple[int, int], wanted: Sequence[Numeral]) -> str:
    """含有 ``place`` 和这些数的最短一段，从断开处起止；太长时为空。"""
    first, last = place
    cuts = _cuts(page)
    starts = [first, *(cut for cut in cuts if last - _WIDEST <= cut < first)]
    ends = [last, *(cut for cut in cuts if last < cut <= first + _WIDEST)]
    spans = ((end - start, start, end) for start, end in product(starts, ends))
    for length, start, end in sorted(spans):
        if length <= _WIDEST and stated(wanted, numerals(page[start:end])):
            return " ".join(page[start:end].split())
    return ""


def _place(page: str, quote: str) -> tuple[int, int] | None:
    """引文在这一段文字里的起止；空白、断词和引号写法不影响比对。"""
    words = [*_WORD.finditer(page)]
    pieces = [squash(word[0]) for word in words]
    owner = [index for index, piece in enumerate(pieces) for _ in piece]
    needle = squash(quote)
    at = "".join(pieces).find(needle) if needle else -1
    if at < 0:
        return None
    return words[owner[at]].start(), words[owner[at + len(needle) - 1]].end()


def _cuts(page: str) -> list[int]:
    """可以断开的地方：句末、空行，以及表格各行之间。"""
    cuts = {0, len(page), *(gap.end() for gap in _BREAK.finditer(page))}
    at = 0
    for line in page.splitlines(keepends=True):
        if line.strip().count("  ") >= _CELLS - 1:
            cuts |= {at, at + len(line)}
        at += len(line)
    return sorted(cuts)


__all__ = ["FIELDS", "back"]
