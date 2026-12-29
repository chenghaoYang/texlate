"""一条脉络：同一个题目按时间排开，每一步是谁迈的、改了哪里。

每一步的说法取自库内论文的正文：它介绍这篇文献的那句话，点了名，说的是它做了什么。
"""

from __future__ import annotations

from calendar import month_abbr
from collections import defaultdict
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import spaced
from texlate.server.explore.lexicon import TOPICS
from texlate.server.explore.notes import cited
from texlate.server.explore.reasons import central
from texlate.server.explore.stories.desk import (
    Draft,
    cite_said,
    listing,
    prose,
    telling,
)
from texlate.server.schemas.blocks import TimelineBlock, TimelineItem

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.explore.citing import Said
    from texlate.server.explore.stories.desk import Desk
    from texlate.server.schemas.blocks import Block

#: 至少这么多步才成一条线，最多画这么多步，前后至少隔这么多个月
_LEAST, _MOST = 4, 6
_SPAN: Final = 5
#: 名字出现得比这还晚，它就不是这句话的主语；「在某某上」说的是评测
_LEAD: Final = {"zh": 12, "en": 28}
_ON: Final = ("在", "On ", "on ")
#: 说的是引用者自己的工作，不是在介绍那一篇
_OWN: Final = {
    "zh": ("我们", "本文", "本研究"),
    "en": ("we ", "We ", "our ", "Our ", "this paper", "this work"),
}

_TEXT: Final = {
    "zh": {
        "title": "{topic}：从 {first} 到 {last}",
        "dek": "{start}到{end}，{n} 篇论文各改了哪一步。",
        "month": "{year} 年 {month} 月",
        "line": "{topic}，按提交时间排开",
        "source": "每一步的说法取自{names}的正文。",
        "own": "你库里的论文",
        "teaser": "顺着{topic}这条线走一遍",
    },
    "en": {
        "title": "{topic}: from {first} to {last}",
        "dek": "{start} to {end}: what each of {n} papers changed.",
        "month": "{name} {year}",
        "line": "{topic}, in the order they appeared",
        "source": "Each step is described in the words of {names}.",
        "own": "In your library",
        "teaser": "follow {topic} from {first} to {last}",
    },
}


@dataclass(frozen=True, slots=True)
class _Step:
    """脉络上的一步。``teller`` 是介绍它的库内论文，``said`` 是介绍它的那句话。"""

    key: str
    date: str
    name: str
    teller: str
    said: Said


def threads(desk: Desk) -> Iterator[Draft]:
    """步数多、说得清的在前。"""
    found = {topic: _worth_telling(s) for topic, s in _by_topic(desk).items()}
    for topic in sorted(found, key=lambda topic: (-len(found[topic]), topic)):
        if found[topic]:
            yield _draft(desk, topic, found[topic])


def _by_topic(desk: Desk) -> dict[str, list[_Step]]:
    """库内论文介绍过的文献，按着重谈到的主题分开；同一篇取说得最清楚的一句。"""
    best: dict[str, _Step] = {}
    for aid, ref in desk.material.cited.items():
        card = desk.material.cards[aid]
        name = desk.called(card.key)
        if not name or not card.published[5:7]:
            continue
        for teller in desk.judge.of(aid).citing:
            told = telling(desk, teller, ref)
            said = next((x for x in told if _introduces(desk, teller, name, x)), None)
            old = best.get(aid)
            if said and (old is None or said.weight > old.said.weight):
                date = card.published[:7]
                best[aid] = _Step(card.key, date, desk.label(card.key), teller, said)
    out: dict[str, list[_Step]] = defaultdict(list)
    for aid, step in best.items():
        for topic in central(desk.judge.of(aid).topics):
            out[topic].append(step)
    return out


def _introduces(desk: Desk, teller: str, name: str, said: Said) -> bool:
    """这句话开头就点了名，说的是它做了什么，不是引用者自己的事。"""
    own, at = desk.called(teller), said.text.lower().find(name.lower())
    return (
        0 <= at <= _LEAD[desk.lang]
        and not said.text.startswith(_ON)
        and not any(word in said.text for word in (*_OWN[desk.lang], own) if word)
    )


def _worth_telling(steps: list[_Step]) -> list[_Step]:
    """说得最清楚的几步，按时间排好；步数不够或都挤在一起时为空。"""
    clearest = sorted(steps, key=lambda s: (-s.said.weight, s.key))[:_MOST]
    clearest.sort(key=lambda s: (s.date, s.key))
    if len(clearest) < _LEAST:
        return []
    months = [int(s.date[:4]) * 12 + int(s.date[5:7]) for s in clearest]
    return clearest if months[-1] - months[0] >= _SPAN else []


def _draft(desk: Desk, topic: str, steps: list[_Step]) -> Draft:
    words, plain = _TEXT[desk.lang], TOPICS[topic].name(desk.lang)
    name = plain[:1].upper() + plain[1:]
    tellers = list(dict.fromkeys(step.teller for step in steps))
    cites = [cite for s in steps for cite in cite_said(s.teller, s.said)]
    line = TimelineBlock(
        type="timeline",
        title=words["line"].format(topic=name),
        items=[
            TimelineItem(date=s.date, title=s.name, detail=s.said.text, paper=s.key)
            for s in steps
        ],
    )
    blocks: list[Block] = [
        line,
        prose(words["source"].format(names=desk.names(tellers)), cites),
    ]
    own = [
        key
        for key, paper in desk.corpus.papers.items()
        if topic in central(paper.topics) and desk.brief(key)
    ]
    if own:
        rows = [cited(f"**{desk.name(key)}** {desk.brief(key)}") for key in own[:3]]
        blocks += [prose(f"**{words['own']}**"), listing(rows)]
    start, end = (
        words["month"].format(year=s.date[:4], month=month, name=month_abbr[month])
        for s in (steps[0], steps[-1])
        for month in (int(s.date[5:7]),)
    )
    return Draft(
        format="thread",
        title=words["title"].format(
            topic=name, first=steps[0].name, last=steps[-1].name
        ),
        dek=spaced(words["dek"].format(start=start, end=end, n=len(steps))),
        papers=[*(s.key for s in steps), *own],
        blocks=blocks,
        about=f"thread {topic}",
        teaser=spaced(
            words["teaser"].format(
                topic=plain, first=steps[0].name, last=steps[-1].name
            )
        ),
    )


__all__ = ["threads"]
