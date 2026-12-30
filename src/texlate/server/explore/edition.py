"""把选好的故事和书架排成一期。

存盘的一期比发给界面的多记下几样：各则故事讲的是什么、主角是谁，隔些天才再讲，当天被换掉的
几则也一样；以及它是依据哪些材料排的，材料没变就不必重排。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from hashlib import blake2b
from typing import TYPE_CHECKING, Any, Final

from pydantic import BaseModel, Field, model_validator

from texlate.server.explore.blockio import skip_unreadable
from texlate.server.explore.cards import dressed
from texlate.server.explore.excerpt import tight
from texlate.server.library_index import title_key
from texlate.server.schemas.art import art_of
from texlate.server.schemas.blocks import ProseBlock, iter_cites
from texlate.server.schemas.explore import Edition, PaperCard, Story

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator, Mapping, Sequence

    from texlate.server.evidence import Pages
    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.shelves import Row
    from texlate.server.explore.stories.desk import Desk, Draft
    from texlate.server.schemas.blocks import Block
    from texlate.server.schemas.explore import Reason, Theme

#: 正文每分钟读这么多个汉字，或这么多个英文词；图表各另算这么久
_PACE: Final = {"zh": 300, "en": 200}
_GLANCE: Final = 0.3
_LONGEST: Final = 9
_CJK = re.compile(r"[一-鿿]")
#: 隔了这么多天才来，就说明是攒下的一期
_AWAY: Final = 3

_TEXT: Final = {
    "zh": {
        "main": "今日主线",
        "cover": "今天先读这篇",
        "thread": "一条脉络",
        "versus": "两种做法",
        "gap": "你库里的空白",
        "number": "一个数字",
        "question": "想一想",
        "primer": "补一课",
        "bare": "{names}近来的新论文",
        "invite": "先看看{names}近来的新论文和同行在读的。"
        "论文库里多几篇以后，这里会有专门写给你的故事。",
        "quiet": "周末没有新论文，{}",
        "away": "这几天攒下的，{}",
        "soon": "今天的新论文{hour}点后公布。",
        "library": "本机论文库{n}篇",
        "arxiv": "arXiv新论文{n}篇",
        "alphaxiv": "alphaXiv榜单{n}篇",
    },
    "en": {
        "main": "Today’s story",
        "cover": "Read this first",
        "thread": "One thread",
        "versus": "Side by side",
        "gap": "A gap in your library",
        "number": "One number",
        "question": "Think it over",
        "primer": "Catch up",
        "bare": "New in {names}",
        "invite": "Here is what is new and widely read in {names}. "
        "Add a few more papers and there will be stories written for you.",
        "quiet": "No new papers over the weekend. {}",
        "away": "Saved up while you were away: {}",
        "soon": " Today’s new papers come out after {hour}:00.",
        "library": "{n} papers in your library",
        "arxiv": "{n} new arXiv papers",
        "alphaxiv": "{n} papers on alphaXiv’s charts",
    },
}

#: 开篇的写法，按预告几则故事排
_PLANS: Final = {
    "zh": ("今天{0}。", "先{0}，再{1}。", "先{0}，再{1}，最后{2}。"),
    "en": ("{0}.", "{0}, then {1}.", "{0}, then {1}, and finally {2}."),
}


class Filed(Story):
    """存盘的一则故事。"""

    about: str = ""
    leads: list[str] = Field(default_factory=list)
    teaser: str = ""
    #: 提到的库内论文，写的时候各自的原文是哪一份，引文的页码对着第几版排版
    originals: dict[str, str] = Field(default_factory=dict)
    revs: dict[str, int] = Field(default_factory=dict)


class Told(BaseModel):
    """讲过的一则，隔些天才再讲。"""

    format: str
    about: str = ""
    title: str = ""
    papers: list[str] = Field(default_factory=list)


class Issue(Edition):
    """存盘的一期。"""

    stories: list[Filed]
    #: 助手写的刊头
    lead: str = ""
    #: 当天登过、后来被换掉的几则
    earlier: list[Told] = Field(default_factory=list)
    #: 故事所依据的材料，和整期所依据的一切，各取一个指纹
    material: str = ""
    basis: str = ""
    #: 各个方向到 arXiv 上查什么，据此判断要不要联网
    queries: list[list[str]] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def _keep_what_still_reads(cls, raw: Any) -> Any:  # noqa: ANN401 -- 任意 JSON 值
        """块的格式以后会变；读不懂的块跳过，不因此丢掉整期。"""
        skip_unreadable(raw)
        return raw


class Past(BaseModel):
    """往期里排新的一期要用到的部分，读得快。"""

    class Shown(BaseModel):
        """出现过的一排。"""

        papers: list[str]

    date: str
    stories: list[Told]
    earlier: list[Told] = Field(default_factory=list)
    shelves: list[Shown]


@dataclass(frozen=True, slots=True)
class Moment:
    """排这一期的时候：哪一天，有没有新论文，几点公布，离上一期隔了几天。"""

    day: str
    at: float
    quiet: bool = False
    #: 今天的新论文还要等到几点；已经公布或今天没有时为空
    due: int | None = None
    away: int = 1


# ---------- 故事 ----------


def file(desk: Desk, draft: Draft) -> Filed:
    """草稿写成一则故事。

    本机编排的，同一件事的编号总是相同，读过的不会被别的故事顶掉；助手每次写的都不一样，编号也
    就不同。
    """
    lead = desk.card(draft.papers[0])
    hue = next((t.hue for t in desk.themes if t.id == _home(desk, lead.key)), None)
    by_agent = draft.by == "agent"
    what = f"{draft.about} {draft.title}" if by_agent else draft.about
    mark = blake2b(what.encode(), digest_size=5).hexdigest()
    joint = by_agent and draft.format == "cover" and draft.papers[1:]
    story = Filed(
        id=f"{draft.format}-{mark}",
        format=draft.format,
        kicker=_TEXT[desk.lang]["main" if joint else draft.format],
        title=draft.title,
        dek=draft.dek,
        minutes=_minutes(draft.blocks, desk.lang),
        art=art_of(draft.about, " ".join((lead.title, *lead.topics)), hue),
        papers=list(dict.fromkeys(draft.papers)),
        blocks=draft.blocks,
        values=draft.values,
        beside=draft.beside,
        by=draft.by,
        about=draft.about,
        leads=draft.leads,
        teaser=draft.teaser,
    )
    papers = desk.corpus.papers
    named = [key for key in _mentioned([story]) if key in papers]
    story.originals = {key: papers[key].original for key in named}
    story.revs = {key: papers[key].rev for key in named}
    return story


def told(story: Filed) -> Told:
    """以后不再重讲要记住的几样。"""
    return Told.model_validate(story, from_attributes=True)


def stands(story: Filed, corpus: Corpus) -> bool:
    """故事依据的原文都没有换过；换过的，里面的引文和数字就靠不住了。"""
    return all(
        corpus.papers[key].original == original
        for key, original in story.originals.items()
        if key in corpus.papers
    )


def reset(issue: Issue, corpus: Corpus) -> set[str]:
    """写好以后又重新排过版的论文：原文还是那一份，引文却可能挪了页。"""
    return {
        key
        for story in issue.stories
        for key, rev in story.revs.items()
        if key in corpus.papers and corpus.papers[key].rev != rev
    }


def repage(issue: Issue, corpus: Corpus, pages: Mapping[str, Pages]) -> None:
    """按各篇现在的分页原文，把引文改到它所在的页。"""
    for story in issue.stories:
        for cite in iter_cites([*story.values, *story.blocks]):
            if cite.page and cite.paper in pages:
                cite.page = pages[cite.paper].moved(cite.quote, cite.page)
        story.revs |= {
            key: corpus.papers[key].rev for key in story.revs.keys() & pages.keys()
        }


def _home(desk: Desk, key: str) -> str:
    """一篇论文所属的方向；库外的取最接近的。"""
    for theme in desk.themes:
        if key in theme.papers:
            return theme.id
    aid = key.removeprefix("arxiv:")
    return desk.judge.of(aid).theme if aid in desk.material.cards else ""


def _minutes(blocks: Sequence[Block], lang: str) -> int:
    texts = " ".join(_words(block.model_dump()) for block in blocks)
    amount = len(_CJK.findall(texts)) if lang == "zh" else len(texts.split())
    figures = sum(not isinstance(block, ProseBlock) for block in blocks)
    return max(1, min(_LONGEST, round(amount / _PACE[lang] + _GLANCE * figures)))


def _words(value: object, name: str = "") -> str:
    """一块里读者会读到的文字；引文只在点开时才看。"""
    if isinstance(value, dict):
        return " ".join(_words(v, k) for k, v in value.items() if k != "quote")
    if isinstance(value, list):
        return " ".join(_words(item, name) for item in value)
    return value if isinstance(value, str) and name not in {"type", "paper"} else ""


# ---------- 整期 ----------


def lay_out(
    desk: Desk,
    stories: list[Filed],
    rows: Sequence[Row],
    moment: Moment,
    base: Issue | None = None,
) -> Issue:
    """故事在前，书架在后，用到的论文都附上名片。

    ``base`` 是同一天早些时候排的那一期。留下来的故事可能提到这次没再收集到的论文，名片从它那里
    取；助手写的故事还在时，署名和刊头也照它的；换掉的几则记下来，和登出来的一样算讲过。
    """
    reasons = {key: why for row in rows for key, why in row.reasons.items()}
    saved = base.papers if base else {}
    papers: dict[str, PaperCard] = {}

    def add(keys: Iterable[str]) -> None:
        for key in keys:
            if key not in papers and (card := _card(desk, key, reasons, saved)):
                papers[key] = card

    add(_mentioned(stories))
    add(reasons)
    # 理由提到的论文也要有名片，点开理由才找得到它是哪篇。
    add([k for card in papers.values() for r in card.reasons for k in r.papers])
    issue = Issue(
        date=moment.day,
        lang=desk.lang,
        headline="",
        stories=stories,
        shelves=[row.shelf for row in rows],
        papers=papers,
        built_at=moment.at,
        sources=_sources(desk),
    )
    if base:
        kept = {story.id for story in stories}
        gone = [told(story) for story in base.stories if story.id not in kept]
        issue.earlier = [*base.earlier, *gone]
        if any(story.by == "agent" for story in stories):
            issue.agent, issue.model = base.agent, base.model
            # 刊头说的是封面那件事，封面换了就用不上了。
            issue.lead = base.lead if stories[0].by == "agent" else ""
    issue.headline, issue.intro = opening(issue, desk.themes, moment)
    return issue


def opening(issue: Issue, themes: Sequence[Theme], moment: Moment) -> tuple[str, str]:
    """这一期的题目，和开篇一两句：先读什么、再看什么，有没有新论文也说清楚。

    助手写的一期用它写的刊头；还写不出故事时，说明书架是按哪几个方向排的。
    """
    stories, lang, words = issue.stories, issue.lang, _TEXT[issue.lang]
    soon = words["soon"].format(hour=moment.due) if moment.due is not None else ""
    if issue.agent:
        return stories[0].title, tight((issue.lead or stories[0].dek) + soon)
    if stories:
        teasers = [story.teaser for story in stories][:3]
        headline = stories[0].title
        text = _PLANS[lang][len(teasers) - 1].format(*teasers)
        text = text[:1].upper() + text[1:]
    else:
        names = [theme.name for theme in themes if not theme.muted][:3]
        named = "".join(f"“{x}”" for x in names) if lang == "zh" else ", ".join(names)
        headline = words["bare"].format(names=named)
        text = words["invite"].format(names=named)
    if moment.away >= _AWAY and stories:
        text = words["away"].format(text)
    elif moment.quiet:
        text = words["quiet"].format(text)
    return headline, tight(text + soon)


def _card(
    desk: Desk,
    key: str,
    reasons: Mapping[str, list[Reason]],
    saved: Mapping[str, PaperCard],
) -> PaperCard | None:
    """一张名片：一句话讲它做了什么；库外的带上推荐理由，和它着重谈的主题。"""
    aid = key.removeprefix("arxiv:")
    if key in desk.corpus.papers:
        return desk.card(key).model_copy(update={"summary": desk.gist(key)})
    if aid not in desk.material.cards:
        mark = desk.corpus.taste.papers.get(key)
        return saved.get(key) or (mark.card if mark else None)
    each = desk.judge.of(aid)
    topics = [*desk.explainer.about(each), *each.card.topics]
    return each.card.model_copy(
        update={
            "summary": desk.gist(key),
            "reasons": reasons.get(key) or desk.explainer.of(each),
            "topics": list(dict.fromkeys(topics)),
        }
    )


def _sources(desk: Desk) -> list[str]:
    """这一期用到了哪些材料，各有多少篇。"""
    words, material = _TEXT[desk.lang], desk.material
    listed = {aid for ids in material.heat.values() for aid in ids}
    counts = {
        "library": len(desk.corpus.papers),
        "arxiv": len(material.fresh),
        "alphaxiv": len(listed),
    }
    return [words[name].format(n=f"{n:,}") for name, n in counts.items() if n]


# ---------- 用到了哪些论文 ----------


def _mentioned(stories: Sequence[Filed]) -> Iterator[str]:
    """故事和正文各处提到的论文键。"""
    for story in stories:
        yield from story.papers
        for block in story.blocks:
            yield from _keys(block.model_dump())


def _keys(value: object) -> Iterator[str]:
    if isinstance(value, dict):
        for name, inner in value.items():
            if name == "paper" and isinstance(inner, str) and inner:
                yield inner
            else:
                yield from _keys(inner)
    elif isinstance(value, list):
        for item in value:
            yield from _keys(item)


# ---------- 发给界面 ----------


def presented(issue: Issue, corpus: Corpus) -> Issue:
    """发给界面的一期：去掉用户不想看的，名片带上最新的状态。

    只在给出去时去掉，存着的不动，用户撤销以后原样回来，这期间补上的那则则收起。
    """
    owned = corpus.owned()
    gone = corpus.taste.unwanted() | {
        key for key, card in issue.papers.items() if _removed(corpus, key, card, owned)
    }
    stories: dict[str, Filed] = {}
    for story in issue.stories:
        if gone.isdisjoint(story.leads):
            stories.setdefault(story.format, story)
    shelves = [
        shelf.model_copy(update={"papers": left})
        for shelf in issue.shelves
        if (left := [key for key in shelf.papers if key not in gone])
    ]
    papers = {
        key: dressed(corpus, _latest(corpus, card), card.reasons)
        for key, card in issue.papers.items()
    }
    return issue.model_copy(
        update={"stories": [*stories.values()], "shelves": shelves, "papers": papers}
    )


def _latest(corpus: Corpus, card: PaperCard) -> PaperCard:
    """库内论文以现在的名片为准，只有那句简介是排这一期时写的。"""
    paper = corpus.papers.get(card.key)
    if paper is None:
        return card
    return paper.card.model_copy(update={"summary": card.summary})


def _removed(
    corpus: Corpus, key: str, card: PaperCard, owned: Mapping[str, str]
) -> bool:
    """后来移出了论文库；只是重新翻译过、换了任务的还算在。"""
    return (
        key.startswith("task:")
        and key not in corpus.papers
        and f"arxiv:{card.arxiv_id}" not in owned
        and title_key(card.title) not in owned
    )


__all__ = [
    "Filed",
    "Issue",
    "Moment",
    "Past",
    "Told",
    "file",
    "lay_out",
    "opening",
    "presented",
    "repage",
    "reset",
    "stands",
    "told",
]
