"""把一段引文往两头放宽，到写着某些数为止。

助手常引对了段落，却差了一句：数写在下一句，或写在表头那一行。放宽后仍是同一页上连续的
原文，照样能在 PDF 上找到。
"""

from __future__ import annotations

import re
from itertools import product
from typing import TYPE_CHECKING, Final

from texlate.server.evidence import TABLES, squash
from texlate.server.explore.numerals import numerals, stated

if TYPE_CHECKING:
    from collections.abc import Sequence

    from texlate.server.explore.numerals import Numeral

#: 放宽以后最多这么多字符，再长就不像一处引文了
_WIDEST: Final = 600
_WORD: Final = re.compile(r"\S+")
_PADDING: Final = re.compile(r"[^\S\n]{2,}")
#: 可以断开的地方：句末，或空行
_BREAK: Final = re.compile(r"(?<=[.!?])\s+(?=[A-Z“\"•])|(?<=[。！？])|\n\s*\n")
#: 表格的一行至少有这么多格
_CELLS: Final = 3


def widened(page: str, quote: str, wanted: Sequence[Numeral]) -> str:
    """这一页上含有引文和这些数的最短一段，从断开处起止；太远或找不到时为空。"""
    # 表格另外列在页末，和正文之间隔着一行说明，引文不能跨过去。
    for region in page.split(TABLES):
        text = _PADDING.sub("  ", region)
        if place := _place(text, quote):
            return _nearest(text, place, wanted)
    return ""


def _nearest(page: str, place: tuple[int, int], wanted: Sequence[Numeral]) -> str:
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
    """引文的起止；空白、断词和引号写法不影响比对。"""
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


__all__ = ["widened"]
