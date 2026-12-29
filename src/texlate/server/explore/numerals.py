"""文字里的数：连同正负号和单位认出来，判断一个数在原文里是否写着。"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator, Sequence

#: 各种单位的写法，折合多少。同一种之间可以换算；不同种的，数写得一样也不是一回事
_UNITS: Final = {
    "count": {
        ("k", "K", "千", "thousand"): 1e3,
        ("万",): 1e4,
        ("十万",): 1e5,
        ("m", "M", "百万", "million"): 1e6,
        ("千万",): 1e7,
        ("亿",): 1e8,
        ("b", "B", "十亿", "billion"): 1e9,
        ("百亿",): 1e10,
        ("千亿",): 1e11,
        ("T", "万亿", "trillion"): 1e12,
    },
    "percent": {
        ("%", "％", "percent", "pp", "pts", "points", "个百分点", "百分点"): 1.0,
    },
    "times": {("×", "x", "X", "倍", "times", "fold"): 1.0},
    "time": {
        ("us", "μs", "µs", "微秒"): 1e-6,
        ("ms", "毫秒"): 1e-3,
        ("s", "sec", "second", "seconds", "秒"): 1.0,
        ("min", "minute", "minutes", "分钟"): 60.0,
        ("h", "hour", "hours", "小时"): 3600.0,
        ("day", "days", "天"): 86400.0,
    },
    "bytes": {
        ("KB", "KiB"): 1e3,
        ("MB", "MiB"): 1e6,
        ("GB", "GiB"): 1e9,
        ("TB", "TiB"): 1e12,
    },
}
_KINDS: Final = {
    name: (kind, size)
    for kind, sizes in _UNITS.items()
    for names, size in sizes.items()
    for name in names
}
_NAMES: Final = "|".join(sorted(map(re.escape, _KINDS), key=len, reverse=True))
#: 前面可以有带连字符的名字（INTELLECT-4、top-38%）或正负号，“10–20”中间的不是负号；
#: 单位前也可以有连字符（10-million），后面还跟着字母、数字或另一个乘数的不是单位。
#: 紧跟在字母后面的数字是名字的一部分（Qwen3），不算数
_NUMERAL: Final = re.compile(
    r"(?:(?<![A-Za-z0-9.])(?P<name>[A-Za-z][A-Za-z0-9.]*)-"
    r"|(?<![A-Za-z0-9)%％])(?P<sign>[+\-−–]))?(?<![A-Za-z0-9_.])"
    r"(?P<digits>\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)"
    rf"(?:[\s-]?(?P<unit>{_NAMES})(?![A-Za-z0-9]|(?<=[×xX])\s?\d))?"
)
_YEAR: Final = re.compile(r"(?:199|20[0-2])\d")
_PRECISE: Final = 3
_SMALL: Final = (
    *("one", "two", "three", "four", "five", "six", "seven", "eight", "nine"),
    *("ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen"),
    *("seventeen", "eighteen", "nineteen"),
)
_TENS: Final = (
    *("twenty", "thirty", "forty", "fifty"),
    *("sixty", "seventy", "eighty", "ninety"),
)
_WORDS: Final = {
    **{word: float(value) for value, word in enumerate(_SMALL, 1)},
    **{word: value * 10.0 for value, word in enumerate(_TENS, 2)},
    "twice": 2.0,
    "double": 2.0,
    "half": 0.5,
}
_WORD: Final = re.compile(
    rf"\b(?:({'|'.join(_TENS)})[\s-])?({'|'.join(_WORDS)})\b", re.IGNORECASE
)


@dataclass(frozen=True, slots=True)
class Numeral:
    """写出来的一个数。``kind`` 是单位的种类，没写单位时为空；``sign`` 只记写明的正负。"""

    value: float
    kind: str = ""
    size: float = 1.0
    sign: str = ""

    @property
    def full(self) -> float:
        """连同单位一起算的大小。"""
        return self.value * self.size


def numerals(text: str) -> list[Numeral]:
    """文字里出现的每个数，包括英文写出的小整数。"""
    spelled = (
        Numeral(_WORDS.get(tens.lower(), 0.0) + _WORDS[word.lower()])
        for tens, word in _WORD.findall(text)
    )
    return [*spelled, *_written(text)]


def claimed(text: str) -> list[Numeral]:
    """助手写的一句话里要有依据的数，名字里的不算。"""
    return [*_written(text, own=True)]


def measured(text: str) -> list[Numeral]:
    """其中写到三位有效数字的，多半是实测值；年份和整百整千不算。"""
    return [*_written(text, own=True, precise=True)]


def _written(
    text: str, *, own: bool = False, precise: bool = False
) -> Iterator[Numeral]:
    """``own`` 为真时是我们自己写的话，接在名字后面的数不算；原文里则可能是 top-38%。"""
    for match in _NUMERAL.finditer(text):
        digits, sign = match["digits"].replace(",", ""), match["sign"] or ""
        if (own and match["name"]) or (precise and not _precise(digits)):
            continue
        kind, size = _KINDS.get(match["unit"] or "", ("", 1.0))
        yield Numeral(float(digits), kind, size, "-" if sign in {"−", "–"} else sign)


def _precise(digits: str) -> bool:
    told = digits.replace(".", "").lstrip("0") if "." in digits else digits.rstrip("0")
    return len(told) >= _PRECISE and not _YEAR.fullmatch(digits)


def stated(wanted: Iterable[float | Numeral], written: Sequence[Numeral]) -> bool:
    """每个数是否都写着；一个也没有时为假。

    两边都写了单位的，换算后要相等；有一边没写单位，数相同就算。
    """
    claims = [
        Numeral(abs(item), sign="-" if item < 0 else "")
        if isinstance(item, float | int)
        else item
        for item in wanted
    ]
    return bool(claims) and all(
        any(_same(claim, each) for each in written) for claim in claims
    )


def missing(wanted: Iterable[Numeral], written: Sequence[Numeral]) -> list[Numeral]:
    """其中没有写着的那几个。"""
    return [claim for claim in wanted if not stated([claim], written)]


def _same(claim: Numeral, written: Numeral) -> bool:
    if {claim.sign, written.sign} == {"+", "-"}:
        return False
    if claim.kind and written.kind:
        return claim.kind == written.kind and math.isclose(claim.full, written.full)
    return math.isclose(claim.value, written.value) or (
        "count" in {claim.kind, written.kind} and math.isclose(claim.full, written.full)
    )


__all__ = ["Numeral", "claimed", "measured", "missing", "numerals", "stated"]
