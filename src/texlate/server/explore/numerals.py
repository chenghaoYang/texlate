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
    **dict.fromkeys(("十万",), 1e5),
    **dict.fromkeys(("m", "M", "百万", "million"), 1e6),
    **dict.fromkeys(("千万",), 1e7),
    **dict.fromkeys(("亿",), 1e8),
    **dict.fromkeys(("b", "B", "十亿", "billion"), 1e9),
    **dict.fromkeys(("T", "万亿", "trillion"), 1e12),
}
_UNITS: Final = "|".join(sorted(_SCALES, key=len, reverse=True))
#: 紧跟在字母后面的数字是名字的一部分（Qwen3），不算数；量级前可以有连字符（10-million）
_NUMERAL: Final = re.compile(
    r"(?<![A-Za-z0-9_.])"
    r"(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)"
    rf"(?:[\s-]?({_UNITS})(?![A-Za-z]))?"
)
_PERCENT: Final = 100
#: 我们自己写的话里，字母后面带连字符的也是名字（INTELLECT-4）；原文里则可能是 top-38%
_CLAIMED: Final = re.compile(rf"(?<![A-Za-z]-){_NUMERAL.pattern}")
_YEAR: Final = re.compile(r"(?:199|20[0-2])\d")
_PRECISE: Final = 3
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
    return found + [_read(*match) for match in _NUMERAL.findall(text)]


def claimed(text: str) -> list[Numeral]:
    """助手写的一句话里要有依据的数，名字里的不算。"""
    return [_read(*match) for match in _CLAIMED.findall(text)]


def measured(text: str) -> list[Numeral]:
    """其中写到三位有效数字的，多半是实测值；年份和整百整千不算。"""
    return [_read(*match) for match in _CLAIMED.findall(text) if _precise(match[0])]


def _read(digits: str, unit: str) -> Numeral:
    value = float(digits.replace(",", ""))
    return (value, value * _SCALES[unit]) if unit else (value,)


def _precise(digits: str) -> bool:
    plain = digits.replace(",", "")
    told = plain.replace(".", "").lstrip("0") if "." in plain else plain.rstrip("0")
    return len(told) >= _PRECISE and not _YEAR.fullmatch(plain)


def stated(wanted: Iterable[float | Numeral], written: Sequence[Numeral]) -> bool:
    """每个数是否都写着；一个数也没有时为假。小数与百分数、不同量级写法视为相同。"""
    claims = [
        (abs(item),) if isinstance(item, float | int) else item for item in wanted
    ]
    return bool(claims) and all(
        any(_same(a, b) for numeral in written for a in claim for b in numeral)
        for claim in claims
    )


def missing(wanted: Iterable[Numeral], written: Sequence[Numeral]) -> list[Numeral]:
    """其中没有写着的那几个。"""
    return [claim for claim in wanted if not stated([claim], written)]


def _same(a: float, b: float) -> bool:
    low, high = sorted((a, b))
    return math.isclose(low, high) or (low <= 1 and math.isclose(low * _PERCENT, high))


__all__ = ["Numeral", "claimed", "measured", "missing", "numerals", "stated"]
