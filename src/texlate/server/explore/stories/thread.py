"""一条脉络：同一个题目按时间排开，每一步是谁迈的、改了哪里。

每一步的说法取自库内论文的正文：它介绍这篇文献的那句话，点了名，说的是它做了什么。
"""

from __future__ import annotations

import re
from calendar import month_abbr
from collections import defaultdict
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import tight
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
from texlate.server.explore.stories.sentences import position, stands_alone
from texlate.server.schemas.blocks import TimelineBlock, TimelineItem

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.explore.citing import Said
    from texlate.server.explore.stories.desk import Desk
    from texlate.server.schemas.blocks import Block

#: 至少这么多步才成一条线，最多画这么多步，前后至少隔这么多个月
_LEAST, _MOST = 4, 6
_SPAN: Final = 5
#: 名字出现得比这还晚，它就不是这句话的主语
_LEAD: Final = {"zh": 12, "en": 28}
#: 名字前面只能有一个状语，或者它的全称；「在某某上」说的是评测
_BEFORE = re.compile(
    r"(?!在|[Oo]n )(?:.*[，,/]\s?|(?:(?!采用|使用|利用|通过|[由对与和将把])[^，,])*[（(])?"
)
#: 只为承接上文的话，单独成行时去掉
_AS_IN: Final = (
    r"(?:例如|比如|近期|最近|近来|随后|此后|后来|for example|for instance|more recently"
    r"|recently|later|subsequently|concurrently)[，,]\s?"
)
_LIKEWISE: Final = r"(?:则|同样|进一步|[也还]|(?:further|also|likewise|similarly) )"
#: 说的是引用者自己的工作，不是在介绍那一篇
_OWN: Final = {
    "zh": ("我们", "本文", "本研究"),
    "en": ("we ", "We ", "our ", "Our ", "this paper", "this work"),
}

_TEXT: Final = {
    "zh": {
        "title": "{topic}：从{first}到{last}",
        "dek": "{start}到{end}，{n}篇论文各改了哪一步。",
        "month": "{year}年{month}月",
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
    teller: str
    said: Said


def threads(desk: Desk) -> Iterator[Draft]:
    """步数多、说得清的在前。"""
    found = {topic: _worth_telling(s) for topic, s in _by_topic(desk).items()}
    for topic in sorted(found, key=lambda topic: (-len(found[topic]), topic)):
        if found[topic]:
            yield _draft(desk, topic, found[topic])


def _by_topic(desk: Desk) -> dict[str, list[_Step]]:
    """库内论文介绍过的文献，按着重谈到的主题分开。

    同一篇取说得最清楚的一句；一句话同时介绍了两篇的，只归先点名的那篇。
    """
    told: list[tuple[float, int, str, _Step]] = []
    for aid, ref in desk.material.cited.items():
        card = desk.material.cards[aid]
        name = desk.called(card.key)
        if not name or not card.published[5:7]:
            continue
        for teller in desk.judge.of(aid).citing:
            for said in telling(desk, teller, ref):
                at = _introduced_at(desk, teller, name, said)
                if at >= 0:
                    step = _Step(card.key, card.published[:7], teller, said)
                    told.append((-said.weight, at, aid, step))
    out: dict[str, list[_Step]] = defaultdict(list)
    papers, words = set[str](), set[str]()
    for _, _, aid, step in sorted(told, key=lambda each: each[:2]):
        if aid in papers or step.said.text in words:
            continue
        papers.add(aid)
        words.add(step.said.text)
        for topic in central(desk.judge.of(aid).topics):
            out[topic].append(step)
    return out


def _introduced_at(desk: Desk, teller: str, name: str, said: Said) -> int:
    """这句话在哪里点了名；不是一开头就点名、说它做了什么的，为 -1。"""
    at = position(name, said.text)
    own = (*_OWN[desk.lang], desk.called(teller))
    if (
        not 0 <= at <= _LEAD[desk.lang]
        or not _BEFORE.fullmatch(said.text[:at])
        or not stands_alone(said.text)
        or any(word in said.text for word in own if word)
    ):
        return -1
    return at


def _on_its_own(text: str, name: str) -> str:
    """单独成行时的写法：去掉只为承接上文的「例如」「则」。"""
    who = rf"{re.escape(name)}(?:\s?[（(][^）)]*[）)])?\s?"
    text = re.sub(rf"^{_AS_IN}(?={who})", "", text, flags=re.IGNORECASE)
    return tight(re.sub(rf"^(.*?{who}){_LIKEWISE}", r"\1", text, flags=re.IGNORECASE))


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
            TimelineItem(
                date=step.date,
                title=desk.label(step.key),
                detail=_on_its_own(step.said.text, desk.called(step.key)),
                paper=step.key,
            )
            for step in steps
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
        rows = [cited(desk.entry(key, desk.brief(key))) for key in own[:3]]
        blocks.append(listing(words["own"], rows))
    start, end = (
        words["month"].format(year=s.date[:4], month=month, name=month_abbr[month])
        for s in (steps[0], steps[-1])
        for month in (int(s.date[5:7]),)
    )
    ends = {"first": desk.name(steps[0].key), "last": desk.name(steps[-1].key)}
    return Draft(
        format="thread",
        title=words["title"].format(topic=name, **ends),
        dek=words["dek"].format(start=start, end=end, n=len(steps)),
        papers=[*(s.key for s in steps), *own],
        blocks=blocks,
        about=f"thread {topic}",
        teaser=words["teaser"].format(topic=plain, **ends),
    )


__all__ = ["threads"]
