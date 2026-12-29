"""封面：今天最值得读的一篇，它讲了什么，和你库里的论文是什么关系。

三种来源轮流取：新投稿、收进库里却还没打开的、库里反复提到却没收的。
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import clip, spaced, width
from texlate.server.explore.notes import cited, method_of, stats_of
from texlate.server.explore.questions import doubts_of, puzzles
from texlate.server.explore.rank import pick
from texlate.server.explore.stories.desk import (
    Draft,
    callout,
    caveat,
    cite_finding,
    cite_said,
    closest,
    in_turn,
    lately,
    listing,
    owned_by,
    paragraph,
    picks,
    prose,
    telling,
    whole,
)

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
        "days": "收进来 {n} 天了，还没打开过。",
        "often": "{citer}提到 {n} 次的{name}",
        "many": "你库里 {n} 篇都引用的{name}",
        "missing": "你还没有收进来。",
        "what": "**它讲了什么** {text}",
        "problem": "要解决的",
        "insight": "关键观察",
        "how": "怎么做",
        "found": "**测到了什么**",
        "said": "**{citer}怎么说它**",
        "doubt": "读的时候留意",
        "near": "你库里和它最近的几篇",
        "relation": "它和你库里论文的关系",
        "mentions": "正文 {n} 次提到它",
        "cites": "引用了它",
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
        "what": "**What it says** {text}",
        "said": "**What {citer} says about it**",
        "near": "Closest in your library",
        "relation": "How it relates to your library",
        "mentions": "Mentions it {n} times",
        "cites": "Cites it",
        "ask": "Read it with this question",
        "asked": "{name} leaves this open: {question}",
        "end": ". ",
        "teaser": "read {name}",
        "teaser_cited": "look at {title}",
    },
}


def covers(desk: Desk) -> Iterator[Draft]:
    """每种来源各自把最值得读的放在前面。"""
    yield from in_turn(_fresh(desk), _waiting(desk), _leant_on(desk))


# ---------- 新投稿 ----------


def _fresh(desk: Desk) -> Iterator[Draft]:
    """这几天的新论文；没有界面语言的介绍就说不清它讲什么，不当封面。"""
    words = _TEXT[desk.lang]
    for each in pick(desk.judge.fresh(), 12):
        key = each.card.key
        reasons = desk.explainer.of(each, "fresh", "similar", "cocited")
        if not reasons or not desk.brief(key):
            continue
        brief = desk.brief(key)
        blocks: list[Block] = [prose(words["what"].format(text=brief))]
        # 一篇库内论文只说一条关系，最具体的那条。
        related = {r.papers[0]: r.text for r in reversed(reasons) if r.papers}
        if related:
            blocks.append(picks(words["relation"], related.items()))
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
    words, brief = _TEXT[desk.lang], desk.brief(paper.key)
    # 精读只有中文的，英文界面用摘要。
    told = _reading(paper) if desk.lang == "zh" else []
    blocks: list[Block] = told or [prose(words["what"].format(text=brief))]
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
        blocks += [prose(words["found"]), listing(rows)]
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
        citers = sorted(each.citing, key=lambda k: (-each.citing[k], k))
        often = each.citing[citers[0]] if citers else 0
        many = len(citers) >= _CITERS
        teller, rows = (
            _said(desk, each, citers) if many or often >= _OFTEN else ("", [])
        )
        if not rows:
            continue
        citer, name = desk.name(citers[0]), desk.name(key, 20)
        title = words["many" if many else "often"]
        blocks: list[Block] = []
        brief = desk.brief(key)
        if brief:
            blocks.append(prose(words["what"].format(text=brief)))
        blocks += [prose(words["said"].format(citer=desk.name(teller))), listing(rows)]
        related = [
            (citer, words["mentions" if times > 1 else "cites"].format(n=times))
            for citer in citers[:_NEAR]
            for times in (each.citing[citer],)
        ]
        blocks.append(picks(words["relation"], related))
        blocks += _question(desk, teller, " ".join(row.plain for row in rows))
        lead = desk.gist(key) if brief else whole(rows[0].plain, desk.lang, 1)
        count = len(citers) if many else often
        title = spaced(title.format(citer=citer, n=count, name=name))
        yield Draft(
            format="cover",
            title=title,
            dek=f"{words['missing']}{lead}",
            papers=[key, *citers],
            blocks=blocks,
            about=key,
            teaser=words["teaser_cited"].format(title=title),
            leads=[key],
        )


def _said(desk: Desk, each: Candidate, citers: list[str]) -> tuple[str, list[Note]]:
    """提到它最多的那篇是怎么说它的：哪一篇，点了名的几句原话和出处。"""
    name = desk.called(each.card.key).lower()
    for citer in citers if name else []:
        said = [x for x in telling(desk, citer, each.ref) if name in x.text.lower()]
        if said:
            return citer, [cited(x.text, cite_said(citer, x)) for x in said[:_SAID]]
    return "", []


# ---------- 标题 ----------


def headline(desk: Desk, card: PaperCard) -> str:
    """一篇论文当标题时的写法：题目放得下就用全的，否则取冒号后讲内容的半句。"""
    title = card.title_zh if desk.lang == "zh" and card.title_zh else card.title
    if width(title) <= _TITLE[desk.lang]:
        return title
    head, _, rest = re.sub(r"\s*[:：]\s*", "：", title, count=1).partition("：")
    rest = rest[:1].upper() + rest[1:]
    return clip(rest if width(rest) >= _TELLING else head, _TITLE[desk.lang])


__all__ = ["covers", "headline"]
