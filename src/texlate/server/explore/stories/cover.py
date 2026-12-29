"""封面：今天最值得读的一篇，它讲了什么，和你库里的论文是什么关系。

三种来源轮流取：新投稿、收进库里却还没打开的、库里反复提到却没收的。
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import width
from texlate.server.explore.notes import cited, method_of, stats_of
from texlate.server.explore.questions import doubts_of, puzzles
from texlate.server.explore.rank import pick
from texlate.server.explore.rounds import rounds
from texlate.server.explore.stories.desk import (
    Draft,
    callout,
    caveat,
    cite_finding,
    cite_said,
    citers,
    lately,
    listing,
    naming_it,
    owned_by,
    paragraph,
    picks,
)
from texlate.server.explore.stories.sentences import closest

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.facts import Candidate
    from texlate.server.explore.notes import Note
    from texlate.server.explore.stories.desk import Desk
    from texlate.server.schemas.blocks import Block
    from texlate.server.schemas.explore import PaperCard

#: 封面标题最宽这么多，以汉字计；冒号后的半句至少这么宽才说得清讲什么
_TITLE: Final = {"zh": 28, "en": 40}
_TELLING: Final = 9
#: 这么多篇都引用它，或一篇的正文提到它这么多次，才说得上反复提到
_CITERS, _OFTEN = 3, 5
#: 列几条发现、几句原话、几篇相近的论文
_FINDINGS, _SAID, _NEAR = 2, 3, 3
#: 要解决的、关键观察、怎么做，各写到这么多字
_METHOD: Final = 160
_DAY: Final = 86400

_TEXT: Final = {
    "zh": {
        "today": "今天刚收进来，还没打开过。",
        "days": "收进来{n}天了，还没打开过。",
        "often": "{citer}提到{n}次的{name}",
        "many": "你库里{n}篇都引用的{name}",
        "missing": "你还没有收进来。",
        "unknown": "你还没有收进来，先看{citer}怎么说它。",
        "what": "它讲了什么",
        "problem": "要解决的",
        "insight": "关键观察",
        "how": "怎么做",
        "found": "测到了什么",
        "said": "{citer}怎么说它",
        "doubt": "读的时候留意",
        "near": "你库里和它最近的几篇",
        "relation": "它和你库里论文的关系",
        "ask": "带着这个问题去读",
        "asked": "{name}没有说清的：{question}",
        "end": "。",
        "teaser": "读{name}",
        "teaser_cited": "看看{title}",
    },
    "en": {
        "today": "Added today and not opened yet. ",
        "days": "In your library for {n} days, not opened yet. ",
        "often": "{name}, mentioned {n} times in {citer}",
        "many": "{name}, cited by {n} papers you have",
        "missing": "It is not in your library yet. ",
        "unknown": "It is not in your library yet. Start with what {citer} says.",
        "what": "What it says",
        "said": "What {citer} says about it",
        "near": "Closest in your library",
        "relation": "How it relates to your library",
        "ask": "Read it with this question",
        "asked": "{name} leaves this open: {question}",
        "end": ". ",
        "teaser": "read {name}",
        "teaser_cited": "look at {title}",
    },
}


def covers(desk: Desk) -> Iterator[Draft]:
    """每种来源各自把最值得读的放在前面。"""
    yield from rounds([_fresh(desk), _waiting(desk), _leant_on(desk)])


# ---------- 新投稿 ----------


def _fresh(desk: Desk) -> Iterator[Draft]:
    """这几天的新论文；没有界面语言的介绍，或者和库里哪篇都说不出关系的，不当封面。"""
    words = _TEXT[desk.lang]
    for each in pick(desk.judge.fresh(), 12):
        key = each.card.key
        reasons = desk.explainer.of(each, "fresh", "similar", "cocited")
        brief, related = desk.brief(key), _related(desk, each)
        if not reasons or not brief or not related:
            continue
        blocks = _further(desk, key)
        blocks.append(picks(words["relation"], related))
        blocks += _question(desk, each.near, brief)
        yield Draft(
            format="cover",
            title=headline(desk, each.card),
            dek=f"{reasons[0].text}{words['end']}{desk.gist(key)}".replace("….", "…"),
            papers=[key, *dict.fromkeys(k for r in reasons for k in r.papers)],
            blocks=blocks,
            about=key,
            teaser=words["teaser"].format(name=desk.name(key)),
            leads=[key],
        )


def _related(desk: Desk, each: Candidate) -> list[tuple[str, str]]:
    """库里和它说得出关系的几篇：引用与被引用的在前，各说最具体的一条。"""
    shared = sorted(each.shared, key=lambda key: (-each.shared[key], key))
    peers = dict.fromkeys([*each.citing, *each.cites, each.near, *shared])
    told = ((key, desk.explainer.toward(each, key)) for key in peers if key)
    return [(key, reason.text) for key, reason in told if reason][:_NEAR]


def _further(desk: Desk, key: str) -> list[Block]:
    """标题下面说过一句以后，介绍里还讲了什么。"""
    more = desk.further(key)
    return [paragraph(_TEXT[desk.lang]["what"], cited(more))] if more else []


def _question(desk: Desk, near: str, about: str) -> Iterator[Block]:
    """库内论文 ``near`` 留下的、和 ``about`` 讲同一件事的问题；精读只有中文的。"""
    paper = desk.corpus.papers.get(near)
    asked = [x.question for x in puzzles(paper)] if desk.lang == "zh" and paper else []
    if found := closest(about, asked):
        words = _TEXT["zh"]
        text = words["asked"].format(name=desk.name(near), question=found)
        yield callout("question", words["ask"], text)


# ---------- 收进来还没打开的 ----------


def _waiting(desk: Desk) -> Iterator[Draft]:
    """和常读的方向、最近读过的论文越近，越先推荐。"""
    corpus = desk.corpus
    weights = {
        key: theme.weight
        for theme in desk.themes
        if not theme.muted
        for key in theme.papers
    }
    opened = [paper.key for paper in corpus.papers.values() if paper.opened]

    def worth(paper: LibraryPaper) -> float:
        near = max((corpus.affinity(paper.key, key) for key in opened), default=0)
        return weights.get(paper.key, 0) + near

    unread = [paper for paper in lately(desk) if not paper.read and not paper.opened]
    for paper in sorted(unread, key=lambda paper: (-worth(paper), paper.key)):
        if paper.key in weights:
            yield _from_library(desk, paper)


def _from_library(desk: Desk, paper: LibraryPaper) -> Draft:
    words = _TEXT[desk.lang]
    # 精读只有中文的，英文界面用摘要。
    told = _reading(paper) if desk.lang == "zh" else []
    blocks = told or _further(desk, paper.key)
    near = [
        (key, reason.text)
        for key in _closest(desk, paper.key)
        if (reason := desk.explainer.between(paper.key, key))
    ][:_NEAR]
    if near:
        blocks.append(picks(words["near"], near))
    days = int((desk.corpus.now - paper.added) // _DAY)
    since = words["days"].format(n=days) if days > 0 else words["today"]
    return Draft(
        format="cover",
        title=headline(desk, paper.card),
        dek=f"{since}{desk.gist(paper.key)}",
        papers=[paper.key, *(key for key, _ in near)],
        blocks=owned_by(paper.key, blocks),
        about=paper.key,
        teaser=words["teaser"].format(name=desk.name(paper.key)),
        leads=[paper.key],
        figure_of=paper.key,
    )


def _reading(paper: LibraryPaper) -> list[Block]:
    """精读里的要点：要解决的、关键观察、怎么做、测到了什么、读的时候留意什么。"""
    words, method = _TEXT["zh"], method_of(paper)
    steps = {"problem": method.problem, "insight": method.insight, "how": method.how}
    blocks: list[Block] = [
        paragraph(words[name], note.shorter(_METHOD))
        for name, note in steps.items()
        if note
    ]
    findings = paper.insight.findings[:_FINDINGS] if paper.insight else []
    if stats := stats_of(paper):
        blocks.append(stats)
    elif findings:
        rows = [cited(f.claim, [cite_finding(paper, f)]) for f in findings]
        blocks.append(listing(words["found"], rows))
    if doubts := doubts_of(paper):
        blocks.append(caveat(words["doubt"], doubts[0]))
    return blocks


def _closest(desk: Desk, key: str) -> list[str]:
    others = [other for other in desk.corpus.papers if other != key]
    return sorted(others, key=lambda other: -desk.corpus.affinity(key, other))[:6]


# ---------- 反复提到却没收的 ----------


def _leant_on(desk: Desk) -> Iterator[Draft]:
    """正文里反复提到、说得清为什么的一篇。"""
    words = _TEXT[desk.lang]
    for each in desk.judge.cited():
        key = each.card.key
        citing = sorted(each.citing, key=lambda k: (-each.citing[k], k))
        often = each.citing[citing[0]] if citing else 0
        many = len(citing) >= _CITERS
        teller, rows = (
            _said(desk, each, citing) if many or often >= _OFTEN else ("", [])
        )
        if not rows:
            continue
        citer, name = desk.name(citing[0]), desk.name(key)
        title = words["many" if many else "often"]
        said_by = desk.name(teller)
        blocks = _further(desk, key)
        blocks.append(listing(words["said"].format(citer=said_by), rows))
        blocks.append(citers(desk, words["relation"], each, _NEAR))
        blocks += _question(desk, teller, " ".join(row.plain for row in rows))
        count = len(citing) if many else often
        title = title.format(citer=citer, n=count, name=name)
        known = f"{words['missing']}{desk.gist(key)}" if desk.brief(key) else ""
        yield Draft(
            format="cover",
            title=title,
            dek=known or words["unknown"].format(citer=said_by),
            papers=[key, *citing],
            blocks=blocks,
            about=key,
            teaser=words["teaser_cited"].format(title=title),
            leads=[key],
        )


def _said(desk: Desk, each: Candidate, citing: list[str]) -> tuple[str, list[Note]]:
    """提到它最多的那篇是怎么说它的：哪一篇，点了名的几句原话和出处。"""
    for citer in citing:
        if said := naming_it(desk, citer, each)[:_SAID]:
            return citer, [cited(x.text, cite_said(citer, x)) for x in said]
    return "", []


# ---------- 标题 ----------


def headline(desk: Desk, card: PaperCard) -> str:
    """一篇论文当标题时的写法：题目太长时只留冒号后讲内容的半句，不从中间截断。"""
    title = card.title_zh if desk.lang == "zh" and card.title_zh else card.title
    if width(title) <= _TITLE[desk.lang]:
        return title
    rest = re.split(r"\s*[:：]\s*", title, maxsplit=1)[-1]
    return rest[:1].upper() + rest[1:] if width(rest) >= _TELLING else title


__all__ = ["covers", "headline"]
