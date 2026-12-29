"""文字里的数：认出千分位、百分数和量级，判断一个数在原文里是否写着。"""

from __future__ import annotations

import math
import re
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence

#: 一个数的几种读法，例如 ``8B`` 既可读作 8，也可读作 80 亿
type Numeral = tuple[float, ...]

_SCALES: Final = {
    **dict.fromkeys(("k", "K", "千", "thousand"), 1e3),
    **dict.fromkeys(("万",), 1e4),
    **dict.fromkeys(("m", "M", "百万", "million"), 1e6),
    **dict.fromkeys(("亿",), 1e8),
    **dict.fromkeys(("b", "B", "十亿", "billion"), 1e9),
    **dict.fromkeys(("T", "万亿", "trillion"), 1e12),
}
_UNITS: Final = "|".join(sorted(_SCALES, key=len, reverse=True))
#: 紧跟在字母后面的数字是名字的一部分（Qwen3），不算数
_NUMERAL: Final = re.compile(
    r"(?<![A-Za-z0-9_.])"
    r"(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)"
    rf"(?:\s?({_UNITS})(?![A-Za-z]))?"
)
_PERCENT: Final = 100
_WORDS: Final = dict(
    zip(
        (
            *("one", "two", "three", "four", "five", "six", "seven", "eight"),
            *("nine", "ten", "eleven", "twelve", "twice", "double", "half"),
        ),
        (*map(float, range(1, 13)), 2.0, 2.0, 0.5),
        strict=True,
    )
)
_WORD: Final = re.compile(rf"\b(?:{'|'.join(_WORDS)})\b", re.IGNORECASE)


def numerals(text: str) -> list[Numeral]:
    """文字里出现的每个数，包括英文写出的小整数；正负号不计。"""
    found: list[Numeral] = [(_WORDS[word.lower()],) for word in _WORD.findall(text)]
    for digits, unit in _NUMERAL.findall(text):
        value = float(digits.replace(",", ""))
        found.append((value, value * _SCALES[unit]) if unit else (value,))
    return found


def stated(wanted: Iterable[float | Numeral], written: Sequence[Numeral]) -> bool:
    """每个数是否都写着；一个数也没有时为假。小数与百分数、不同量级写法视为相同。"""
    claims = [
        (abs(item),) if isinstance(item, float | int) else item for item in wanted
    ]
    return bool(claims) and all(
        any(_same(a, b) for numeral in written for a in claim for b in numeral)
        for claim in claims
    )


def _same(a: float, b: float) -> bool:
    low, high = sorted((a, b))
    return math.isclose(low, high) or (low <= 1 and math.isclose(low * _PERCENT, high))


__all__ = ["Numeral", "numerals", "stated"]
