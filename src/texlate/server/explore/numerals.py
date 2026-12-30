"""文字里的数：连同正负号和单位认出来，判断一个数在原文里是否写着。"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field, replace
from decimal import Decimal
from functools import lru_cache
from typing import TYPE_CHECKING, Final, Literal

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence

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
#: 紧跟在字母后面的数字是名字的一部分（Qwen3），不算数；1/728 是一个数，和 728x 说的是
#: 同一回事，日期 2026/1/30 里的不算
_NUMERAL: Final = re.compile(
    r"(?:(?<![A-Za-z0-9.])(?P<name>[A-Za-z][A-Za-z0-9.]*)-"
    r"|(?<![A-Za-z0-9)%％])(?P<sign>[+\-−–]))?(?<![A-Za-z0-9_.])"
    r"(?P<part>(?<!/)1/(?=[\d,.]+(?![\d/])))?"
    r"(?P<digits>\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)"
    rf"(?:[\s-]?(?P<unit>{_NAMES})(?![A-Za-z0-9]|(?<=[×xX])\s?\d))?"
)
_DIGIT: Final = re.compile(r"\d")
_LETTER: Final = re.compile(r"[^\W\d_]")
_YEAR: Final = re.compile(r"(?:199|20[0-2])\d")
#: 写到几位有效数字，多半就是实测值
_PRECISE: Final = 3
#: 百分数和倍数写到两位，也说得出是哪个结果；100% 只是“全部”
_RATIOS: Final = {"percent", "times"}
_WHOLE: Final = 100.0
#: 紧跟在数后面、不空格的单位
_TIGHT: Final = re.compile(r"[%％×°一-鿿]|[xX](?![A-Za-z])")
#: 32K 常指 32768
_BINARY: Final = {1e3: 1024.0, 1e6: 1024.0**2}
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
    rf"\b(?:({'|'.join(_TENS)})[\s-])?({'|'.join(_WORDS)})\b(?:[\s-]({_NAMES})\b)?",
    re.IGNORECASE,
)


@dataclass(frozen=True, slots=True)
class Numeral:
    """写出来的一个数。

    ``kind`` 是单位的种类，没写单位时为空；``sign`` 只记写明的正负；``step`` 是写到了
    哪一位，``1.53`` 是 0.01，``60`` 当作约数，是 10。``precise`` 指写到三位有效数字，
    多半是实测值，年份和整百整千不算；``telling`` 再加上两位以上的百分数和倍数。
    ``part`` 表示写成 1/728，``value`` 是分母。``text`` 是原样的写法，连同单位和正负号。
    """

    value: float
    kind: str = ""
    size: float = 1.0
    sign: str = ""
    step: float = 1.0
    precise: bool = False
    telling: bool = False
    part: bool = False
    text: str = field(default="", compare=False)

    @property
    def full(self) -> float:
        """连同单位一起算的大小。"""
        return self.value * self.size


def numerals(text: str) -> list[Numeral]:
    """文字里出现的每个数，包括英文写出的小整数。"""
    spelled = (
        Numeral(
            _WORDS.get((match[1] or "").lower(), 0.0) + _WORDS[match[2].lower()],
            *_KINDS.get(match[3] or "", ("", 1.0)),
            text=match[0],
        )
        for match in _WORD.finditer(text)
    )
    return [*spelled, *map(_read, _NUMERAL.finditer(text))]


@lru_cache(maxsize=128)
def on_page(page: str) -> tuple[Numeral, ...]:
    """一页上的数；同一页常要查好几遍。"""
    return tuple(numerals(page))


def claimed(text: str, unit: str = "") -> list[Numeral]:
    """助手写的一句话里要有依据的数，名字里的不算；原文里的 top-38% 则算。

    ``unit`` 是另写在一处的单位，归最后一个数。
    """
    found = [_read(match) for match in _NUMERAL.finditer(text) if not match["name"]]
    if not (unit and found):
        return found
    *rest, last = found
    whole = claimed(f"{text} {unit}")[len(rest)]
    if not last.kind and text.rstrip().endswith(last.text):
        gap = "" if _TIGHT.match(unit) else " "
        return [*rest, replace(whole, text=f"{last.text}{gap}{unit}")]
    return [*rest, whole]


def is_value(text: str) -> bool:
    """写的主要是数，不是带着数的一句话。"""
    digits, letters = _DIGIT.findall(text), _LETTER.findall(text)
    return bool(digits) and len(digits) >= len(letters)


def unit_of(text: str) -> tuple[str, float, str]:
    """一个单位是哪一种、折合多少，和它后面的字；不认识的当作数量，整个是后面的字。"""
    whole = f"1 {text.strip()}"
    found = _NUMERAL.match(whole)
    name, end = (found["unit"] or "", found.end()) if found else ("", 1)
    kind, size = _KINDS.get(name, ("count", 1.0))
    return kind, size, whole[end:].strip()


def drawn(value: float, unit: str = "") -> Numeral:
    """图里画的一个数。"""
    digits = str(int(value)) if value % 1 == 0 else f"{Decimal(repr(value)):f}"
    return claimed(digits, unit)[0]


def measured(text: str) -> list[Numeral]:
    """一句话里多半是实测值的数。"""
    return [number for number in claimed(text) if number.precise]


def telling(text: str) -> list[Numeral]:
    """一句话里说得出是哪个结果的数。"""
    return [number for number in claimed(text) if number.telling]


def _read(match: re.Match[str]) -> Numeral:
    lead = next((name for name in ("sign", "part") if match[name]), "digits")
    digits, sign = match["digits"].replace(",", ""), match["sign"] or ""
    bare = "times" if match["part"] else ""
    kind, size = _KINDS.get(match["unit"] or "", (bare, 1.0))
    whole, _, tail = digits.partition(".")
    told = f"{whole}{tail}".lstrip("0") if tail else whole.rstrip("0")
    precise = len(told) >= _PRECISE and not _YEAR.fullmatch(digits)
    ratio = kind in _RATIOS and len(whole + tail) > 1 and float(digits) != _WHOLE
    return Numeral(
        float(digits),
        kind,
        size,
        sign="-" if sign in {"−", "–"} else sign,
        step=10.0 if re.fullmatch(r"\d+0", digits) else 10.0 ** -len(tail),
        precise=precise,
        telling=precise or ratio,
        part=bool(match["part"]),
        text=match.string[match.start(lead) : match.end()],
    )


def stated(wanted: Iterable[Numeral], written: Sequence[Numeral]) -> bool:
    """每个数是否都写着；一个也没有时为假。

    两边都写了单位的，换算后要相等；有一边没写单位，数相同就算。写成 1/728 的，原文要写
    着 728 倍，只有 728 个样本不算。
    """
    claims = [*wanted]
    return bool(claims) and all(
        any(_same(claim, each) for each in written) for claim in claims
    )


def twin(claim: Numeral, written: Iterable[Numeral]) -> Numeral | None:
    """写着的同一个数；有几处时取单位也写着的。"""
    same = [each for each in written if _same(claim, each)]
    alike = (each for each in same if each.kind == claim.kind)
    return next(alike, same[0] if same else None)


def lookalike(
    claim: Numeral, written: Sequence[Numeral]
) -> tuple[Literal["sign", "unit"], Numeral] | None:
    """没有写着时，数字一样而正负或单位不同的那一个，和不同在哪里。"""
    bare = replace(claim, sign="")
    for each in written:
        if {claim.sign, each.sign} == {"+", "-"} and _same(bare, each):
            return "sign", each
    for each in written:
        if claim.kind and each.kind and math.isclose(claim.value, each.value):
            return "unit", each
    return None


def missing(wanted: Iterable[Numeral], written: Sequence[Numeral]) -> list[Numeral]:
    """其中没有写着的那几个。"""
    return [claim for claim in wanted if not stated([claim], written)]


def printed(claim: Numeral, written: Iterable[Numeral]) -> bool:
    """离引文远的地方是否印着同一个数。

    一两位的数到处都有：要写到三位有效数字，或者单位也一样才算。
    """
    return any(
        _same(claim, each)
        and (claim.precise or each.precise or claim.kind == each.kind != "")
        for each in written
    )


def rounded(claim: Numeral, exact: Iterable[Numeral]) -> bool:
    """是否由其中某个数四舍五入而来。"""
    return any(
        abs(claim.full - each.full) <= claim.step * claim.size / 2
        if claim.kind == each.kind
        else not (claim.part or (claim.kind and each.kind))
        and abs(claim.value - each.value) <= claim.step / 2
        for each in exact
    )


def _same(claim: Numeral, written: Numeral) -> bool:
    if {claim.sign, written.sign} == {"+", "-"}:
        return False
    if claim.part and written.kind != "times":
        return False
    if claim.kind and written.kind:
        return claim.kind == written.kind and _equal(claim, written)
    return math.isclose(claim.value, written.value) or (
        "count" in {claim.kind, written.kind} and _equal(claim, written)
    )


def _equal(one: Numeral, other: Numeral) -> bool:
    """连同单位一样大；32K 和 32768 也算。"""
    return math.isclose(one.full, other.full) or any(
        math.isclose(short.value * _BINARY.get(short.size, math.nan), long.full)
        for short, long in ((one, other), (other, one))
    )


__all__ = [
    "Numeral",
    "claimed",
    "drawn",
    "is_value",
    "lookalike",
    "measured",
    "missing",
    "numerals",
    "on_page",
    "printed",
    "rounded",
    "stated",
    "telling",
    "twin",
    "unit_of",
]
