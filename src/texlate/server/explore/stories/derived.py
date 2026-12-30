"""表里哪几行是算出来的：和谁的差、提升了几成、平均、标准差、样本数，都不是又一种做法。

光看名字分不清：GAIN、Mean Teacher 是方法，Gain、Mean 多半是算出来的。名字里只有统计的词
时用同一列的数验算，对得上的不算一项；对不上又说不准的，整组不要，免得悄悄丢掉最强的对手。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from statistics import fmean
from typing import TYPE_CHECKING, Final

from texlate.server.explore.stories.sheets import without_extras

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator, Mapping, Sequence

    from texlate.server.explore.numerals import Numeral
    from texlate.server.explore.stories.naming import Own
    from texlate.server.explore.stories.sheets import Sheet

#: 去掉或加上一样东西的变体；后面写的是统计的词也一样是做法：「w/o mean」
VARIANT = re.compile(
    r"^\W*(?:[+−–-]\s*[A-Za-z]|w/|with\b|without\b|no\b(?!\.)|only\b)", re.IGNORECASE
)
_IMPROVED: Final = r"impr(?:ov(?:e|ements?)?)?|differences?|reduction"
_MOVED: Final = r"gains?|deltas?|diffs?|gaps?|changes?|rel(?:ative)?|speedup|slowdown"
#: 这些词一定说的是算出来的
_SURE = re.compile(
    rf"{_IMPROVED}|std(?:ev|dev|err)?|sem|var(?:iance)?|deviation|significan(?:ce|t)"
    r"|pvalue|ttest|samples|support|ci"
)
#: 这些也可能是方法的名字，要拿数验算
_MOVES = re.compile(_MOVED)
_MEANS = re.compile(r"means?|averaged?|averages|avg|overall")
_SUMS = re.compile(r"total|sum|overall")
_ENDS: Final = {"max": max, "maximum": max, "min": min, "minimum": min}
_DOUBTFUL = re.compile(
    rf"{_MOVED}|{_MEANS.pattern}|{_SUMS.pattern}|{'|'.join(_ENDS)}|median|rank(?:s|ing)?"
)
#: 和上面那些写在一起、自己不说明什么的
_FILLER = re.compile(
    r"over|against|from|to|in|of|the|than|and|per|across|all|best|second|previous|prior"
    r"|strongest|baselines?|sota|wrt|abs(?:olute)?|macro|micro|weighted|ours?|error|dev"
    r"|values?|number|scores?|points?|pp|pts|pct|percent(?:age)?|seeds?|runs?|tasks?"
    r"|datasets?|methods?"
)
#: 名字里的写法先统一：w.r.t.、p-value、speed-up、t-test 拆开就认不出了
_TOGETHER = re.compile(
    r"\bw\.?r\.?t\b\.?|(?<=\bp)[-\s](?=values?\b)|(?<=\bspeed)[-\s](?=ups?\b)"
    r"|(?<=\bt)-(?=test\b)",
    re.IGNORECASE,
)
#: 「#Samples」「No. of runs」「ΔAcc」「X vs. Y」，和「Improvement over Gamma」：后面跟着和
#: 谁比的，那个名字不必认得
_TOLD = re.compile(
    r"^\W*(?:#|[Δ∆]|№|(?:no\.|number|count) of\b)|\b(?:vs|versus)\b"
    rf"|^\W*(?:[a-z]+\.?\s+)?(?:{_IMPROVED}|{_MOVED})\b\W*"
    r"\b(?:over|wrt|from|to|in|of|against|between|compared)\b",
    re.IGNORECASE,
)
_COMPARING = re.compile(r"\s(?:[-−–/→]|over|against)\s", re.IGNORECASE)
_TOKEN = re.compile(r"[^\W\d_]+")
#: 验算时差这么多个最后一位以内，算对得上
_SLACK: Final = 0.55


def is_summary(label: str) -> bool:
    """不看数，光凭名字就像算出来的差或平均。"""
    return _verdict(label, ()) != "method"


def methods_only(
    sheet: Sheet, labels: Mapping[int, str], i: int, at: int, own: Own
) -> list[int] | None:
    """各项里去掉算出来的，剩下的几项；说不准时为空。

    ``labels`` 是第几项叫什么，``i`` 是标题说的那一项，各项都取第 ``at`` 格来比。
    """
    known = {own.name, *labels.values()}
    found = {n: _verdict(label, known - {label}) for n, label in labels.items()}
    kept = [
        n
        for n, label in labels.items()
        if found[n] == "method" or (found[n] == "doubtful" and _is_own(label, own))
    ]
    if i not in kept:
        return None
    group = _Group(sheet, kept, i, at)
    for n in labels.keys() - {*kept}:
        if found[n] == "doubtful" and sheet.items[n].cells[at].number is not None:
            words = _words(labels[n])
            # 是几项之和，几项就是一个整体的几份；验算不出的可能是方法。
            whole = _has(_SUMS, words) and group.gives(n, ["sum"])
            if whole or not group.gives(n, [x for x in words if x not in _WHOLE]):
                return None
    return kept


def _verdict(label: str, others: Iterable[str]) -> str:
    """``method``、``summary``，或要拿数验算的 ``doubtful``；``others`` 是别的各项的名字。"""
    text = _TOGETHER.sub(lambda m: "wrt" if m[0][0] in "wW" else "", label)
    if VARIANT.match(text):
        return "method"
    if _TOLD.search(text):
        return "summary"
    comparing = bool(_COMPARING.search(text))
    if not comparing and not _telling(_words(text)):
        return "method"
    # 「Mean pooling」和「Max pooling」不算提到对方，整个名字都在才算。
    rest, named = _without(text, others)
    words = _words(rest)
    plain = all(_telling([word]) or _FILLER.fullmatch(word) for word in words)
    if not plain or not (_telling(words) or (comparing and named > 1)):
        return "method"
    sure = _has(_SURE, words) or not _telling(words)
    return "summary" if sure else "doubtful"


def _telling(words: Iterable[str]) -> bool:
    return any(_SURE.fullmatch(word) or _DOUBTFUL.fullmatch(word) for word in words)


def _without(text: str, others: Iterable[str]) -> tuple[str, int]:
    """去掉别的各项的名字，和去掉了几个。"""
    count = 0
    for other in sorted({*map(without_extras, others), "ours"}, key=len, reverse=True):
        if other:
            pattern = rf"(?<![A-Za-z0-9]){re.escape(other)}(?![A-Za-z0-9])"
            text, found = re.subn(pattern, " ", text, flags=re.IGNORECASE)
            count += found
    return text, count


def _is_own(label: str, own: Own) -> bool:
    """说的就是论文自己的方法，没有再说别的统计的词；方法可以就叫 GAIN。"""
    marked = re.search(r"\(\s*ours\s*\)", label, re.IGNORECASE)
    rest, _ = _without(label, [own.name])
    return own.owns(label) and (bool(marked) or not _telling(_words(rest)))


def _words(text: str) -> list[str]:
    return [word.casefold() for word in _TOKEN.findall(without_extras(text))]


def _has(pattern: re.Pattern[str], words: Iterable[str]) -> bool:
    return any(map(pattern.fullmatch, words))


# ---------- 拿数验算 ----------

#: 这两个词只可能是和；「Overall」还可能是平均
_WHOLE: Final = frozenset({"total", "sum"})


@dataclass(frozen=True, slots=True)
class _Group:
    """``kept`` 各项比的是第 ``at`` 格，第 ``lead`` 项是标题说的；用它们验算别的行。"""

    sheet: Sheet
    kept: Sequence[int]
    lead: int
    at: int

    def gives(self, n: int, words: Sequence[str]) -> bool:
        """第 ``n`` 项的数是不是照 ``words`` 的说法由各项算出来的；另几列也要有一半对得上。"""
        tried = []
        for place, cell in enumerate(self.sheet.items[n].cells):
            column = [self.sheet.items[k].cells[place].number for k in self.kept]
            lead = self.sheet.items[self.lead].cells[place].number
            rest = [number for number in column if number]
            if cell.number and lead and len(rest) > 1:
                shown, near = cell.number.value, _SLACK * _step(cell.number)
                good = any(
                    abs(shown - value) <= near + slack
                    for value, slack in _worked_out(words, rest, lead)
                )
                if place == self.at and not good:
                    return False
                tried.append(good)
        return bool(tried) and sum(tried) * 2 >= len(tried)


def _worked_out(
    words: Sequence[str], rest: Sequence[Numeral], lead: Numeral
) -> Iterator[tuple[float, float]]:
    """名字说的那种算法各得多少，和原来的数只写到几位带来的误差。"""
    values, step = [each.value for each in rest], max(map(_step, rest))
    if _has(_MEANS, words):
        yield fmean(values), step / 2
    if _has(_SUMS, words):
        yield sum(values), step * len(values) / 2
    yield from ((_ENDS[word](values), 0.0) for word in words if word in _ENDS)
    if not _has(_MOVES, words):
        return
    for other in values:
        yield abs(lead.value - other), step
        for base, top in ((other, lead.value), (lead.value, other)):
            if base:
                slack = step * (1 + top / base) / base / 2
                yield abs(top - base) / base * 100, slack * 100
                yield top / base, slack


def _step(number: Numeral) -> float:
    """写到了哪一位；60 就是写到个位。"""
    return min(number.step, 1.0)


__all__ = ["VARIANT", "is_summary", "methods_only"]
