"""一个数字：它量的是什么，以及要打什么折扣。

只取精读里写着、引文里也写着的数，标题就是它；下面一句话点名是哪篇论文、什么变了多少，
测试条件写在正文开头。论点成对说几个量时，从头到尾只说标题里的那个。保留意见不是冲着
这个数说的，就不说是它的折扣。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import nickname, tight
from texlate.server.explore.notes import charts_of, stats_of
from texlate.server.explore.numerals import numerals, stated
from texlate.server.explore.questions import doubts_of
from texlate.server.explore.stories.desk import (
    Draft,
    Grounds,
    caveat,
    cite_finding,
    lately,
    owned_by,
    prose,
)
from texlate.server.explore.stories.finding import NUMBER, changes, tell
from texlate.server.explore.stories.sentences import split
from texlate.server.explore.stories.strands import alone, strands
from texlate.server.paper_insight import Evidence, Finding
from texlate.server.schemas.blocks import Bar, BarsBlock, Stat, StatsBlock

if TYPE_CHECKING:
    from collections.abc import Iterator, Sequence

    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.notes import Note
    from texlate.server.explore.stories.desk import Desk
    from texlate.server.explore.stories.finding import Change, Told
    from texlate.server.explore.stories.strands import Strand
    from texlate.server.schemas.blocks import Block, Cite

_TEXT: Final = {
    "setting": "测试条件：{}。",
    "where": "点开这里的角标，可以看到原文怎么说。",
    "before": "之前",
    "after": "之后",
    "change": "从{}到{}",
    "doubt": "这个数字要打什么折扣",
    "aside": "读这篇时还要留意",
    "teaser": "看看“{}”这个数字要打什么折扣",
    "measured": "看看“{}”这个数字是怎么测出来的",
}
#: 倍数、百分点与百分比，可以是「12–20 倍」这样的一段；没有单位的数离开上文没有意思
_SIZED = re.compile(
    rf"(?P<shown>[+−-]?(?:{NUMBER}\s?[–~～]\s?)?{NUMBER})\s?(?P<unit>×|倍|个百分点|%)"
)
#: 数字前面要有这样的说法，它才是结果，而不是条件、门槛或对照的那一边
_RESULT = re.compile(
    r"(?:提高|提升|降低|下降|增加|减少|节省|增益|达到?|取得|升至|降至|升到|降到|→)[^，]{0,10}$"
    r"|[高低快慢省降升]\s?约?\s?$|是[^，]{0,24}的\s?$"
)
#: 「从甲」这一边是改动之前的；「高于甲的」「优于甲」说的是门槛；「相对约」是另算出来的
_BEFORE = re.compile(
    r"从[^，；到至→升降]{0,16}$|(?:高于|低于|优于|不到|超过)\s?约?$|相对\s?约?$"
)
#: 括号里补充的「甲→乙」，说不清变的是什么
_IN_ASIDE = re.compile(r"（[^）]*→[^）]*$")
#: 「76% 优于基线」，数字自己就是主语
_BEATS = re.compile(r"^\s?(?:优于|超过|高于)")
#: 标题里的写法：范围用波浪号，倍数用乘号；百分号与乘号紧跟着数字
_RANGE = re.compile(r"\s?[–~～]\s?")
_TIMES_SIGN = re.compile(r"(?<=\d)\s?[xX]$")
_TIGHT: Final = {"", "%", "×"}
_TIMES: Final = {"×", "倍"}
#: 一排最多列几个数
_DRAWN: Final = 4
#: 两段话里都有，就算在说同一件事的数和名字；一位数和到处都有的缩写不算
_FACT = re.compile(r"\d+\.\d+|\d{2,}|(?!(?:LLM|GPU|API)s?\b)[A-Za-z][\w-]{2,}")


@dataclass(frozen=True, slots=True)
class _Number:
    """一篇论文里挑出的一个数。

    ``shown`` 是标题里的写法，``said`` 接在论文名字后面就是一句话；``grounds`` 里有说出它的
    原话，用来找最该一起说的保留意见，和表格里可以与它比的数。
    """

    shown: str
    said: str
    grounds: Grounds
    blocks: list[Block]


def numbers(desk: Desk) -> Iterator[Draft]:
    """每篇取最能说明问题的一个数；说得准它要打什么折扣的在前，其次是最近读过的。

    精读只有中文的。
    """
    if desk.lang != "zh":
        return
    precise, others = [], []
    for paper in lately(desk):
        stats = stats_of(paper)
        found = _from_stats(paper, stats) if stats else _from_claims(paper)
        if found is None:
            continue
        doubt, about_it = _doubt(paper, found.grounds.finding.claim)
        if doubt is not None or stats:
            name = desk.name(paper.key)
            draft = _draft(paper, name, found, doubt, about_it=about_it)
            (precise if about_it else others).append(draft)
    yield from (*precise, *others)


def _doubt(paper: LibraryPaper, claim: str) -> tuple[Note | None, bool]:
    """最该一起说的保留意见，和它是不是冲着这个数说的：提到了同样的数或名字才算。"""
    facts = {*_FACT.findall(claim)} - {nickname(paper.card.title)}

    def shared(note: Note) -> int:
        return len(facts & set(_FACT.findall(note.plain)))

    found = max(doubts_of(paper), key=shared, default=None)
    return found, found is not None and shared(found) > 0


def _draft(
    paper: LibraryPaper,
    name: str,
    number: _Number,
    doubt: Note | None,
    *,
    about_it: bool,
) -> Draft:
    blocks = number.blocks
    if doubt:
        doubt = replace(doubt, text=alone(doubt.text, number.grounds.strand))
        blocks.append(caveat(_TEXT["doubt" if about_it else "aside"], doubt))
    return Draft(
        format="number",
        title=number.shown,
        dek=f"{name}{number.said}。",
        papers=[paper.key],
        blocks=owned_by(paper.key, blocks),
        about=f"{paper.key} {number.shown}",
        teaser=_TEXT["teaser" if about_it else "measured"].format(number.shown),
        leads=[paper.key],
        grounds=number.grounds,
    )


# ---------- 自带一排关键数字的精读 ----------


def _from_stats(paper: LibraryPaper, stats: StatsBlock) -> _Number:
    """头一个数当标题，它量的是什么、和谁比写在下面；几个数和一张图留在正文里。"""
    lead = stats.items[0]
    value = _TIMES_SIGN.sub("×", _RANGE.sub("~", lead.value))
    cite = lead.cite
    evidence = Evidence(
        page=cite.page if cite and cite.page else 0, quote=cite.quote if cite else ""
    )
    finding = Finding(claim=f"{lead.value} {lead.label} {lead.note}", evidence=evidence)
    return _Number(
        shown=f"{value}{'' if lead.unit in _TIGHT else ' '}{lead.unit}",
        said=f"的{lead.label}" + (f"：{lead.note}" if lead.note else ""),
        grounds=Grounds(finding, lead.label),
        blocks=[stats, *charts_of(paper)[:1]],
    )


# ---------- 早期的精读：从论点里取 ----------


def _from_claims(paper: LibraryPaper) -> _Number | None:
    """最能说明问题的一个数；一句话要说两遍的，宁可换一个小一点的。"""

    def order(pick: _Pick) -> tuple[bool, bool, float]:
        return not pick.told.repeats, _doubt(paper, pick.finding.claim)[1], pick.worth

    pick = max(_picks(paper), key=order, default=None)
    if pick is None:
        return None
    cite, told = cite_finding(paper, pick.finding), pick.told
    chart = _chart(pick.moved, cite)
    text = (_TEXT["setting"].format(told.setting) if told.setting else "") + told.rest
    if not text and chart is None:
        text = _TEXT["where"]
    blocks: list[Block] = [prose(text, [cite])] if text else []
    blocks += [chart] if chart else []
    grounds = Grounds(pick.finding, strand=pick.strand)
    return _Number(pick.shown, told.said, grounds, blocks)


@dataclass(frozen=True, slots=True)
class _Pick:
    """论点里的一个数，和拆开以后的说法；``moved`` 是论点里写着的「从甲到乙」。"""

    shown: str
    finding: Finding
    strand: Strand | None
    moved: list[Change]
    told: Told
    worth: float


def _picks(paper: LibraryPaper) -> Iterator[_Pick]:
    for finding in paper.insight.findings if paper.insight else []:
        text = tight(finding.claim)
        for strand in strands(text) or [None]:
            yield from _picked(finding, alone(text, strand), strand)


def _picked(finding: Finding, text: str, strand: Strand | None) -> Iterator[_Pick]:
    """``text`` 是只说一个量的论点。"""
    claim, quote = split(text, "；。"), finding.evidence.quote
    written, moved = numerals(quote), changes(claim, quote)[:_DRAWN]
    for nth, sentence in enumerate(claim):
        for match in _results(sentence):
            values, unit = numerals(match[0]), match["unit"]
            if not stated(values, written):
                continue
            gap = "" if unit in _TIGHT else " "
            yield _Pick(
                shown=f"{_RANGE.sub('~', match['shown'])}{gap}{unit}",
                finding=finding,
                strand=strand,
                moved=moved,
                told=tell(claim, nth, match.start(), moved),
                worth=_worth(max(each.value for each in values), unit),
            )


def _results(sentence: str) -> Iterator[re.Match[str]]:
    """句子里当结果说的数，不要条件、门槛和改动之前的那一边。"""
    for match in _SIZED.finditer(sentence):
        before, after = sentence[: match.start()], sentence[match.end() :]
        result = match["shown"][0] in "+−" or _RESULT.search(before)
        other = _BEFORE.search(before) or _IN_ASIDE.search(before)
        if (result or _BEATS.match(after)) and not (other or after.startswith("→")):
            yield match


def _worth(value: float, unit: str) -> float:
    """倍数按大小、百分比按与零的距离，折成同一个量。"""
    if unit in _TIMES:
        return 1 + min(2.0, abs(value - 1) / 5) if value >= 1 else 0.5 + (1 - value)
    return min(1.0, value / 40) + (unit == "个百分点") * 0.2


def _chart(moved: Sequence[Change], cite: Cite) -> Block | None:
    """「从甲到乙」有一处的画成两根柱，有几处的列成一排。"""
    if len(moved) == 1:
        (only,) = moved
        before, after = only.values
        return BarsBlock(
            type="bars",
            title=only.what,
            unit=only.unit,
            items=[
                Bar(label=_TEXT["before"], value=before, cite=cite),
                Bar(label=_TEXT["after"], value=after, highlight=True, cite=cite),
            ],
        )
    if not moved:
        return None
    return StatsBlock(
        type="stats",
        items=[
            Stat(
                value=each.after,
                unit=each.unit,
                label=each.what,
                note=_TEXT["change"].format(each.before, each.after),
                cite=cite,
            )
            for each in moved
        ],
    )


__all__ = ["numbers"]
