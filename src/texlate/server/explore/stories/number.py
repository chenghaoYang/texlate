"""一个数字：它量的是什么，以及要打什么折扣。

只取精读里写着、引文里也写着的数，标题就是它。没有折扣可说的数字不单独拿出来讲。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import tight, width
from texlate.server.explore.notes import charts_of, stats_of
from texlate.server.explore.numerals import numerals, stated
from texlate.server.explore.questions import doubts_of
from texlate.server.explore.stories.desk import (
    Draft,
    caveat,
    cite_finding,
    lately,
    owned_by,
    prose,
)
from texlate.server.explore.stories.sentences import split
from texlate.server.schemas.blocks import Bar, BarsBlock, Stat, StatsBlock

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.notes import Note
    from texlate.server.explore.stories.desk import Desk
    from texlate.server.paper_insight import Finding
    from texlate.server.schemas.blocks import Block

_TEXT: Final = {
    "before": "之前",
    "after": "之后",
    "change": "从{}到{}",
    "doubt": "这个数字要打什么折扣",
    "teaser": "看看“{}”这个数字要打什么折扣",
}
_NUMBER: Final = r"\d[\d,]*(?:\.\d+)?"
#: 倍数、百分点与百分比，可以是「12–20 倍」这样的一段；没有单位的数离开上文没有意思
_SIZED = re.compile(
    rf"(?P<shown>[+−-]?(?:{_NUMBER}\s?[–~～]\s?)?{_NUMBER})\s?(?P<unit>×|倍|个百分点|%)"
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
#: 「76% 优于基线」，数字自己就是主语
_BEATS = re.compile(r"^\s?(?:优于|超过|高于)")
#: 「从甲降至乙」「甲→乙」
_CHANGE = re.compile(
    rf"(?P<what>[^，；。：→]*?)\s*从?\s*(?P<a>{_NUMBER})\s?(?P<unit>%|×)?\s?"
    rf"(?:→|降至|降到|升至|升到|提高到|增至)\s?(?P<b>{_NUMBER})\s?(?P<end>%|×|ms|秒|GB)?"
)
#: 标题里的写法：范围用波浪号，倍数用乘号；百分号与乘号紧跟着数字
_RANGE = re.compile(r"\s?[–~～]\s?")
_TIMES_SIGN = re.compile(r"(?<=\d)\s?[xX]$")
_TIGHT: Final = {"", "%", "×"}
#: 标题下面那句话的宽度，以汉字计
_LEAST, _MOST = 16, 46
_TIMES: Final = {"×", "倍"}
#: 括号里的补充，全文里都有
_ASIDE = re.compile(r"（[^（）]*）")
_FACT = re.compile(r"\d+(?:\.\d+)?|[A-Za-z][\w-]{2,}")


@dataclass(frozen=True, slots=True)
class _Pick:
    """选中的数字，和说明它量的是什么的半句话。"""

    shown: str
    clause: str
    finding: Finding
    worth: float


def numbers(desk: Desk) -> Iterator[Draft]:
    """每篇取最能说明问题的一个数，最近读过或入库的在前。精读只有中文的。"""
    if desk.lang != "zh":
        return
    for paper in lately(desk):
        stats = stats_of(paper)
        found = max(_picks(paper), key=lambda p: p.worth, default=None)
        if stats is not None:
            yield _from_stats(paper, stats)
        elif found is not None and (doubt := _doubt(paper, found.finding.claim)):
            yield _from_claim(paper, found, doubt)


# ---------- 自带一排关键数字的精读 ----------


def _from_stats(paper: LibraryPaper, stats: StatsBlock) -> Draft:
    """头一个数当标题，其余几个和一张图留在正文里。"""
    lead = stats.items[0]
    clause = f"{lead.label}，{lead.note}" if lead.note else lead.label
    blocks: list[Block] = [stats, *charts_of(paper)[:1]]
    if doubt := _doubt(paper, f"{lead.value} {clause}"):
        blocks.append(caveat(_TEXT["doubt"], doubt))
    value = _TIMES_SIGN.sub("×", _RANGE.sub("~", lead.value))
    gap = "" if lead.unit in _TIGHT else " "
    return _draft(paper, f"{value}{gap}{lead.unit}", clause, blocks)


# ---------- 早期的精读：从论点里取 ----------


def _picks(paper: LibraryPaper) -> Iterator[_Pick]:
    for finding in paper.insight.findings if paper.insight else []:
        written = numerals(finding.evidence.quote)
        for sentence in split(finding.claim, "；。"):
            for match in _SIZED.finditer(sentence):
                before = sentence[: match.start()]
                after = sentence[match.end() :]
                result = (
                    match["shown"][0] in "+−"
                    or _RESULT.search(before)
                    or _BEATS.match(after)
                )
                if not result or _BEFORE.search(before) or after.startswith("→"):
                    continue
                values = numerals(match[0])
                if not stated(values, written):
                    continue
                unit = match["unit"]
                gap = "" if unit in _TIGHT else " "
                clause = _around(sentence, match.start())
                worth = _worth(max(each.value for each in values), unit)
                shown = _RANGE.sub("~", match["shown"])
                yield _Pick(f"{shown}{gap}{unit}", clause, finding, worth)


def _around(sentence: str, at: int) -> str:
    """数字所在的分句，太短时带上前一个，再不够就带上后一个；冒号前的条件不要。"""
    head, colon, tail = sentence.rpartition("：")
    if colon and at > len(head):
        sentence, at = tail, at - len(head) - 1
    parts, start = split(sentence, "，"), 0
    here = 0
    for index, part in enumerate(parts):
        start = sentence.index(part, start)
        if start <= at:
            here = index
    low = high = here
    while width(_bare(parts[low : high + 1])) < _LEAST:
        wider = (low - 1, high) if low else (low, high + 1)
        if wider[1] == len(parts) or width(_bare(parts[slice(*wider)])) > _MOST:
            break
        low, high = wider
    clause = "，".join(parts[low : high + 1])
    return _ASIDE.sub("", clause) if width(clause) > _MOST else clause


def _bare(parts: list[str]) -> str:
    return _ASIDE.sub("", "，".join(parts))


def _worth(value: float, unit: str) -> float:
    """倍数按大小、百分比按与零的距离，折成同一个量。"""
    if unit in _TIMES:
        return 1 + min(2.0, abs(value - 1) / 5) if value >= 1 else 0.5 + (1 - value)
    return min(1.0, value / 40) + (unit == "个百分点") * 0.2


def _doubt(paper: LibraryPaper, claim: str) -> Note | None:
    """最该一起说的保留意见：提到同一个数或同一个名字最多的，没有就取第一条。"""
    facts, doubts = set(_FACT.findall(claim)), doubts_of(paper)
    if not doubts:
        return None
    return max(doubts, key=lambda note: len(facts & set(_FACT.findall(note.plain))))


def _from_claim(paper: LibraryPaper, pick: _Pick, doubt: Note) -> Draft:
    blocks: list[Block] = [
        prose(pick.finding.claim, [cite_finding(paper, pick.finding)])
    ]
    if chart := _chart(paper, pick):
        blocks.append(chart)
    blocks.append(caveat(_TEXT["doubt"], doubt))
    return _draft(paper, pick.shown, pick.clause, blocks)


def _chart(paper: LibraryPaper, pick: _Pick) -> Block | None:
    """论点里写着「从甲到乙」、两个数又都在引文里的：一处画成两根柱，几处列成一排。"""
    written = numerals(pick.finding.evidence.quote)
    found = []
    for sentence in split(pick.finding.claim, "；。"):
        for clause in split(sentence.rpartition("：")[2], "，"):
            match = _CHANGE.search(clause)
            if match and match["what"]:
                before, after = numerals(match["a"])[0], numerals(match["b"])[0]
                if stated([before, after], written):
                    found.append((match, before.value, after.value))
    cite = cite_finding(paper, pick.finding)
    if len(found) == 1:
        match, before, after = found[0]
        rows = ((_TEXT["before"], before), (_TEXT["after"], after))
        return BarsBlock(
            type="bars",
            title=tight(match["what"].strip()),
            unit=match["end"] or match["unit"] or "",
            items=[
                Bar(label=label, value=value, highlight=value == after, cite=cite)
                for label, value in rows
            ],
        )
    if found:
        return StatsBlock(
            type="stats",
            items=[
                Stat(
                    value=match["b"],
                    unit=match["end"] or match["unit"] or "",
                    label=tight(match["what"].strip()),
                    note=_TEXT["change"].format(match["a"], match["b"]),
                    cite=cite,
                )
                for match, _, _ in found[:4]
            ],
        )
    return None


def _draft(paper: LibraryPaper, title: str, clause: str, blocks: list[Block]) -> Draft:
    return Draft(
        format="number",
        title=title,
        dek=clause,
        papers=[paper.key],
        blocks=owned_by(paper.key, blocks),
        about=f"{paper.key} {title}",
        teaser=_TEXT["teaser"].format(title),
        leads=[paper.key],
    )


__all__ = ["numbers"]
