"""拆开精读的一条论点：说出那个数的是哪几个分句，在什么条件下测的，此外还讲了什么。

精读写论点有固定的样子：「条件：结果，结果；补充。」拆开以后，标题下面只用一句话说
结果，正文先交代条件，同一句话就不必说两遍。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import width
from texlate.server.explore.numerals import numerals, stated
from texlate.server.explore.stories.sentences import split

if TYPE_CHECKING:
    from collections.abc import Sequence

NUMBER: Final = r"\d[\d,]*(?:\.\d+)?"
#: 说出那个数的话有多宽，以汉字计：太短的带上旁边的分句，太长的去掉括号里的补充
_LEAST, _MOST = 16, 46
_ASIDE = re.compile(r"（([^（）]*)）")
#: 「从甲降至乙」「甲→乙」
_CHANGE = re.compile(
    rf"(?P<what>[^，；。：→]*?)从?\s*(?P<a>{NUMBER})\s?(?P<unit>%|×)?\s?"
    rf"(?:→|降至|降到|升至|升到|提高到|增至)\s?(?P<b>{NUMBER})\s?(?P<end>%|×|ms|秒|GB)?"
)
#: 接着前一个分句说，没有自己的主语
_LEANS = re.compile(
    r"^(?:但|而|却|也|并|且|又|其实)*"
    r"(?:比|超过|高于|低于|优于|高出|不是|是|约|相当于|几乎|仅|提[高升]|降低|下降"
    r"|增加|减少|节省|[快慢]\s?\d)"
)
#: 一句话开头就指着上一句
_POINTS_BACK = re.compile(r"^(?:但|而|不过|然而)?[它其该这此]")
#: 说测试条件的分句：同样用了什么、和谁比、在什么情况下；「以上」「小时」「其中」不算
_SETTING = re.compile(
    r"^同|单[张卡]|相对|对比|对照|(?<!以)[上下]$|(?<!小)时$|(?<!其)中$"
)
_TRAILING = re.compile(r"(?:(?<!以)[上下]|(?<!小)时|(?<!其)中)$")
_AGAINST = re.compile(r"(?P<before>.?)相对(?![^（]*）)")
#: 说动手改了什么的分句，少了它不知道结果是怎么来的
_DEED = re.compile(r"^(?:将|把|用|给|去掉|加上|换成|改用)")
#: 变的是别人的数，不能说成这篇论文把它变了
_THEIRS = re.compile(r"基线|基座|原版|对手|前代|教师")
#: 括号里另有一组对照的数，拿掉以后要单说一句
_COMPARES = re.compile(r"→|(?<!相)对|：")
#: 没读过推理加速论文的人也听得懂的说法
_FIRST_TOKEN = re.compile(r"首\s?token\s?(?:时间|时延|延迟)|TTFT")
_WAITING: Final = "等第一个字的时间"


@dataclass(frozen=True, slots=True)
class Change:
    """「什么从甲变到乙」；``clause`` 是说它的那个分句。"""

    clause: str
    what: str
    before: str
    after: str
    unit: str

    @property
    def values(self) -> tuple[float, float]:
        """两个数的值。"""
        return numerals(self.before)[0].value, numerals(self.after)[0].value


@dataclass(frozen=True, slots=True)
class Told:
    """拆开的一条论点。

    ``said`` 说出那个数，接在论文名字后面就是一句话；``setting`` 是测试条件，没写时为
    空；``rest`` 是没有说到的其余各句。后文指着说过的那一句、中间又隔着别的话时，
    ``rest`` 里仍留着它，``repeats`` 为真。
    """

    said: str
    setting: str
    rest: str
    repeats: bool


def changes(claim: Sequence[str], quote: str) -> list[Change]:
    """论点的各句里写着「从甲到乙」、两个数又都在引文里的几处。"""
    written, found = numerals(quote), []
    for sentence in claim:
        for clause in split(sentence[_result_from(sentence, len(sentence)) :], "，"):
            match = _CHANGE.search(clause)
            what = match["what"].strip() if match else ""
            # 括号里的「甲→乙」是补充，说不清变的是什么。
            if match is None or not what or what.count("（") > what.count("）"):
                continue
            if stated([numerals(match[side])[0] for side in ("a", "b")], written):
                unit = match["end"] or match["unit"] or ""
                found.append(Change(clause, what, match["a"], match["b"], unit))
    return found


def tell(claim: Sequence[str], nth: int, at: int, drawn: Sequence[Change]) -> Told:
    """那个数在论点第 ``nth`` 句的 ``at`` 处；``drawn`` 是图里画了的，正文不再说。"""
    sentence = claim[nth]
    start = _result_from(sentence, at)
    clauses = split(sentence[start:], "，")
    here = _clause_at(clauses, sentence, start, at)
    low = here
    while low and _LEANS.match(clauses[low]):
        low -= 1
    change = next((each for each in drawn if each.clause == clauses[low]), None)
    if change is None:
        low, here = _around(clauses, low, here)

    before = [*split(sentence[:start].rstrip("："), "，"), *clauses[:low]]
    deeds = [clause for clause in before if _DEED.match(clause)]
    setting = [x for x in before if x not in deeds and _SETTING.search(_bare(x))]
    remarks = [x for x in before if x not in deeds and x not in setting]
    if change is not None:
        said, dropped = _changed(change, deeds), _ASIDE.findall(change.clause)
    else:
        said, dropped = _stated([*deeds, *clauses[low : here + 1]])

    shown = {each.clause for each in drawn}
    after = [clause for clause in clauses[here + 1 :] if clause not in shown]
    following = claim[nth + 1 : nth + 2]
    points = (*map(_LEANS.match, after[:1]), *map(_POINTS_BACK.match, following))
    repeats = any(points) and bool(setting or remarks or nth)
    left = clauses[low:] if repeats else [*filter(_COMPARES.search, dropped), *after]
    parts = [*remarks, *claim[:nth], "，".join(left), *claim[nth + 1 :]]
    return Told(
        said=said,
        setting=_conditions(setting),
        rest="".join(f"{part}。" for part in parts if part),
        repeats=repeats,
    )


# ---------- 接在论文名字后面的话 ----------


def _changed(change: Change, deeds: Sequence[str]) -> str:
    """「把什么从甲降到乙」；先要说动手改了什么，或变的是别人的数时，不说「把」。"""
    what = _FIRST_TOKEN.sub(_WAITING, _bare(change.what))
    before, after = change.values
    # 百分号、倍数和中文单位紧跟着数字。
    unit = f" {change.unit}" if change.unit.isalpha() and change.unit.isascii() else ""
    unit = unit or change.unit
    moved = f"从{change.before}{unit}{'降到' if after < before else '提高到'}"
    line = f"{what}{moved}{change.after}{unit}"
    if deeds or _THEIRS.search(what):
        return "：" + "，".join((*deeds, line))
    return f"把{line}"


def _stated(clauses: Sequence[str]) -> tuple[str, list[str]]:
    """照原话说；太长时去掉括号里的补充，去掉了哪些一并交回。"""
    line = "，".join(clauses)
    dropped = _ASIDE.findall(line) if width(line) > _MOST else []
    return f"：{_bare(line) if dropped else line}", dropped


# ---------- 拆开 ----------


def _result_from(sentence: str, at: int) -> int:
    """冒号前面交代条件，后面说结果：``at`` 处的那个数，它的结果从哪里开始。"""
    start = depth = 0
    for index, ch in enumerate(sentence[:at]):
        depth += (ch == "（") - (ch == "）")
        if ch == "：" and depth <= 0:
            start = index + 1
    return start


def _clause_at(clauses: Sequence[str], sentence: str, start: int, at: int) -> int:
    """``at`` 处落在第几个分句里。"""
    here = 0
    for index, clause in enumerate(clauses):
        start = sentence.index(clause, start)
        if start > at:
            break
        here, start = index, start + len(clause)
    return here


def _around(clauses: Sequence[str], low: int, high: int) -> tuple[int, int]:
    """说全这几个分句里的那个数，要用到第几个到第几个分句。"""

    def wide(first: int, last: int) -> float:
        return width(_bare("，".join(clauses[first : last + 1])))

    while low and wide(low, high) < _LEAST:
        low -= 1
    while high + 1 < len(clauses) and wide(low, high + 1) <= _MOST:
        if wide(low, high) >= _LEAST and not _LEANS.match(clauses[high + 1]):
            break
        high += 1
    return low, high


def _conditions(clauses: Sequence[str]) -> str:
    """测试条件写成一句：「甲相对乙」说成「甲，对比乙」。"""
    text = _TRAILING.sub("", "，".join(clauses))
    return _AGAINST.sub(
        lambda found: f"{found['before']}，对比" if found["before"] else "对比", text
    )


def _bare(text: str) -> str:
    return _ASIDE.sub("", text)


__all__ = ["NUMBER", "Change", "Told", "changes", "tell"]
