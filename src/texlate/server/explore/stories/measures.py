"""一列量的是什么、用什么单位、越高还是越低好。

论点说的是准确率、那一列却是稀疏度，数碰巧一样，画出来就全错了。所以表头、题注和论点要对得上；
哪里都没写单位的，只认写到三位有效数字的数，两位的百分数到处都可能碰巧相同。
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final, Literal

from texlate.server.explore.numerals import numerals, stated, unit_of
from texlate.server.explore.stories.strands import MEASURE

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.explore.numerals import Numeral

#: 各种量在论点和表头里的叫法。前一组本来就用百分数说；接着是越高越好的速度、越低越好的开销，
#: 和说不上好坏的设置
_RATES: Final = {
    "accuracy": r"准确率|正确率|精度|\bacc(?:uracy)?\b|\btop-?\d|\bem\b|exact match",
    "f1": r"\bF1\b",
    "recall": r"召回|\brecall\b",
    "precision": r"精确率|\bprecision\b",
    "pass": r"通过率|\bpass(?:ing)?\b",
    "success": r"成功率|\bsuccess",
    "hit": r"命中率|\bhits?\b",
    "win": r"胜率|\bwins?\b",
}
_SPEEDS: Final = {
    "speed": r"速度|加速|提速|吞吐|快\s?\d|快了|更快|\bspeed|\bthroughput\b"
    r"|\b(?:tok\w*|frames?)/s|\bfps\b|\bqps\b",
}
_COSTS: Final = {
    "money": r"成本|花费|费用|开销|价格|\bcosts?\b|\bprices?\b|[$¥€£]|美元",
    "time": r"时延|延迟|耗时|时间|\blatency\b|\btime\b|\bruntime\b|\bttft\b|\btpot\b|\bdelay\b",
    "memory": r"显存|内存|\bmem(?:ory)?\b|\bv?ram\b",
    "energy": r"能耗|\benergy\b|\bpower\b",
    "params": r"参数量|\bparam(?:eter)?s?\b",
    "compute": r"计算量|\bflops\b|\bmacs\b",
}
_SETTINGS: Final = {
    "setting": r"稀疏|密度|比例|轮数|步数|\bsparsity\b|\bdensity\b|\bratio\b|\bepochs?\b"
    r"|\bsteps?\b|\bbatch\b|\blayers?\b|\bdepth\b|\bsamples?\b|\bsize\b|\bcoverage\b"
    r"|\btokens?\b(?!/)",
}
_FAMILIES: Final = {
    name: re.compile(pattern, re.IGNORECASE)
    for name, pattern in (_RATES | _SPEEDS | _COSTS | _SETTINGS).items()
}
#: 快了几倍和省了多少时间常混着说
_ALIKE: Final = {"speed": "time"}
#: 这些说的是变了多少，不是现在是多少
_CHANGE = re.compile(
    r"Δ|增益|提[高升]|降低|下降|减少|节省|\b(?:delta|diff(?:erence)?|gap|gains?|savings?"
    r"|(?:improv|reduc|increas|decreas|drop)\w*)\b",
    re.IGNORECASE,
)
#: 涨得多就是好的变化；减少的好坏要看减的是什么
_GROWTH = re.compile(r"增益|\bgains?\b|\bimprov\w*|加速比|\bspeed-?up", re.IGNORECASE)
#: 这些越少越好。词认不全，认不出的不猜
_WORSE = re.compile(
    r"错误|误差|误报|漏检|失败|损失|困惑度|\berr(?:ors?)?\b|\bloss(?:es)?\b|\bmiss(?:es|ed)?\b"
    r"|\bfail(?:s|ed|ures?)?\b|\bperplexity\b|\bppl\b|\b[wce]er\b|\bf[iv]d\b|\blpips\b"
    r"|\bmae\b|\bn?r?mse\b|\bnll\b",
    re.IGNORECASE,
)
#: 紧挨在数前面的这些说的是变化；「降到」「升至」后面的则是现在的数
_MOVED = re.compile(
    r"(?:提[高升]|降低|下降|增加|减少|节省|省下?|(?<![最至])[高低快慢多少涨跌])了?\s?"
    r"(?:约|近|超过|至多|最多)?\s?$"
)
_POINTS = re.compile(r"百分点|\bpp\b|\bpts?\b|points?")
_RATIOS: Final = frozenset({"percent", "times"})

#: 括号里单独写着的，和「in ms」这样写明的，才是这一列的单位
_ASIDE = re.compile(r"[(\[（]([^()\[\]（）]{1,24})[)\]）]")
_WRITTEN_IN = re.compile(r"\bin\s+([A-Za-z]{1,12})\b")
#: 「Acc %」写的是单位，「a 5% drop」不是
_PERCENT = re.compile(r"(?<!\d)(?<!\d\s)%")
_MONEY = re.compile(r"[$¥€£]|美元|元|\bUSD\b")

_CLAUSE = re.compile(r"[，；。：]")
_SENTENCE = re.compile(r"[；。]")
#: 论点怎么称呼一个量：「p90轮时延」「成本增益」「时延降低」
_CALLED = re.compile(
    rf"(?:[pP]\d+[一-鿿]{{0,3}}?)?{MEASURE}"
    r"(?:增益|(?:降低|下降|减少|节省|提[高升])(?=\s?[约近\d]))?"
)
#: 半句话只说了变化、没有说是什么的，说的还是前半句里的那个量
_GOES_ON = re.compile(r"^(?:即|约|相当于|共)*(?:提[高升]|降低|下降|增加|减少|节省)")


@dataclass(frozen=True, slots=True)
class Column:
    """一列：``head`` 是它的表头，``caption`` 是表的题注，``number`` 是其中一格的数。"""

    head: str
    caption: str
    number: Numeral


def fits(column: Column, claim: Numeral, unit: str, said: str) -> bool:
    """论点里的 ``claim`` 说的是不是这一格；拿不准时为假。

    ``unit`` 是它的单位，``said`` 是论点里说到它的那半句，或精读给它写的名称。
    """
    number, head = column.number, column.head
    ours, theirs = families(said), families(head)
    # 两边都说了是什么量，得有一样相同；表头只写着一项设置的，论点也要说到它。
    setting = theirs == _SETTINGS.keys()
    apart = bool(ours or setting) and bool(theirs) and not ours & theirs
    changed = _is_change(claim, unit, said)
    if (
        apart
        or not math.isclose(claim.value, number.value)
        or (changed and not (number.sign or _CHANGE.search(head)))
    ):
        return False
    return not unit or _measured_in(column, claim, unit, sure=bool(ours & theirs))


def _measured_in(column: Column, claim: Numeral, unit: str, *, sure: bool) -> bool:
    """这一列是不是用这个单位；``sure`` 表示已经看出量的是同一件事。"""
    number = column.number
    if number.kind:
        return (claim.kind, claim.size) == (number.kind, number.size)
    if declared := [*_declared(column.head)]:
        return _among(claim, unit, declared, column.head)
    # 「时延是基线的 45%」和时延那一列的 45 不是一回事：比例要看那一列本来是不是用它说。
    ratio = claim.kind in _RATIOS
    natural = _natural(column.head, claim.kind) if ratio else True
    if sure and natural:
        return True
    if declared := [*_declared(column.caption)]:
        return _among(claim, unit, declared, column.caption)
    unnamed = not families(column.head)
    return ratio and number.precise and (natural or unnamed)


def _natural(head: str, kind: str) -> bool:
    """这样的表头底下，数本来就用百分数或倍数说。"""
    if _CHANGE.search(head):
        return True
    if kind == "times":
        return bool(_GROWTH.search(head))
    found = families(head)
    return bool(found) and found <= _RATES.keys()


def families(text: str) -> frozenset[str]:
    """一段话说到了哪几种量。"""
    return frozenset(
        _ALIKE.get(name, name)
        for name, pattern in _FAMILIES.items()
        if pattern.search(text)
    )


def besides(text: str) -> str:
    """去掉说量了什么、变了多少的词以后，还剩下什么。"""
    for pattern in (_CHANGE, _GROWTH, _WORSE, *_FAMILIES.values()):
        text = pattern.sub(" ", text)
    return text


def called(text: str, number: Numeral) -> str:
    """论点把这个数说成什么量的；没有说、或前半句说的不一定是它时为空。

    说的是省了几成时，光叫它「时延」会让人当成现在的时延，也算没有说。
    """
    for sentence in _SENTENCE.split(text):
        before = ""
        for clause in _CLAUSE.split(sentence):
            found = _CALLED.findall(clause)
            name = found[-1] if found else ""
            if stated([number], numerals(clause)):
                name = name or (before if _GOES_ON.match(clause) else "")
                changed = _is_change(number, number.text, clause)
                return "" if changed and not _CHANGE.search(name) else name
            before = name or before
    return ""


def saying(text: str, number: Numeral) -> str:
    """论点里说到这个数的那半句，到这个数为止；没有时为空。"""
    for clause in _CLAUSE.split(text):
        for each in numerals(clause):
            if stated([number], [each]):
                return clause[: clause.rfind(each.text) + len(each.text)]
    return ""


def better(name: str, head: str, kind: str) -> Literal["", "higher", "lower"]:
    """越高还是越低好；看不出来时为空，不猜。

    百分数和倍数可能是「成本的几成」，也可能是「省了几成」，光凭名字不算数。
    """
    marks = {mark for mark in "↑↓" if mark in head}
    if marks:
        return "" if len(marks) > 1 else "higher" if "↑" in marks else "lower"
    text = f"{name} {head}"
    if _GROWTH.search(text):
        return "higher"
    if _CHANGE.search(text):
        return ""
    found = {each for each, pattern in _FAMILIES.items() if pattern.search(text)}
    if found and found <= _RATES.keys() | _SPEEDS.keys():
        return "higher"
    return "lower" if found and found <= _COSTS.keys() and kind not in _RATIOS else ""


def unit_in(head: str) -> str:
    """表头里写明的单位，恰有一个时才算。"""
    found = {text for _, _, text in _declared(head)}
    return found.pop() if len(found) == 1 else ""


def _is_change(claim: Numeral, unit: str, said: str) -> bool:
    """说的是变了几成、几个百分点，不是现在是几成。"""
    if _POINTS.search(unit):
        return True
    before = said[: said.rfind(claim.text)] if claim.text in said else ""
    moved = _MOVED.search(before) or (not before and _CHANGE.search(said))
    return claim.kind == "percent" and bool(moved)


def _declared(text: str) -> Iterator[tuple[str, float, str]]:
    """写明的几个单位：种类、折合多少，和它的写法。"""
    asides = (part for found in _ASIDE.findall(text) for part in found.split(","))
    for part in (*asides, *_WRITTEN_IN.findall(text)):
        unit = part.strip(" ↑↓")
        kind, size, rest = unit_of(unit)
        if _MONEY.search(unit):
            yield "money", 1.0, unit
        elif not rest and (kind, size) != ("count", 1.0):
            yield kind, size, unit
    if _PERCENT.search(_ASIDE.sub("", text)):
        yield "percent", 1.0, "%"


def _among(
    claim: Numeral, unit: str, declared: list[tuple[str, float, str]], text: str
) -> bool:
    """这个数的单位在写明的几个里；认不出的单位要原样写在那里。"""
    if _MONEY.search(unit):
        return any(kind == "money" for kind, *_ in declared)
    if claim.kind:
        return any(each[:2] == (claim.kind, claim.size) for each in declared)
    return unit.casefold() in text.casefold()


__all__ = [
    "Column",
    "besides",
    "better",
    "called",
    "families",
    "fits",
    "saying",
    "unit_in",
]
