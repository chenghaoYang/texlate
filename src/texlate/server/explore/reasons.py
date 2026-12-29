"""推荐理由：程序按模板写，格式是「你库里的某样东西 + 具体关系 + 能核对的数字」。

只说数得出来的事实，拿不出事实的关系就不写。不写「根据你的兴趣」，不给百分比。
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import cached_property
from typing import TYPE_CHECKING, Final

from texlate.server.explore.citing import said_about
from texlate.server.explore.excerpt import mention, tight, width
from texlate.server.explore.grouping import ASIDES, named
from texlate.server.explore.lexicon import TOPICS
from texlate.server.library_index import title_key
from texlate.server.schemas.explore import Reason

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping, Sequence

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.facts import Candidate
    from texlate.server.schemas.explore import ReasonKind, Theme

#: 一条理由的宽度，以汉字计
_LIMIT: Final = 28
#: 一张名片上最多写几条
_MOST: Final = 3
#: 正文提到这么多次才报次数；引用它的有这么多篇时，先说有几篇
_OFTEN: Final = 4
_MANY: Final = 3
#: 相同的参考文献有这么多篇才值得说；内容不相近的两篇要更多，几篇人人都引的说明不了什么
_REFS, _DISTANT_REFS = 3, 5
#: 着重谈到的主题：分量至少是最重那个的一半，而且不是在摘要里只提过一次
_CENTRAL, _TWICE = 0.5, 2.0
#: 与保存过的论文接近到这个程度，才说是因为保存了它
_LIKED: Final = 0.35
#: 榜上前二十名才报名次；浏览次数只在提交不满一季、又胜过七成同龄论文时才报
_TOP: Final = 20
_SEASON, _WARM = 90, 0.7
#: 一个主题在这边的分量至少是那边的两倍，才说是这边的
_OURS: Final = 2.0


@dataclass(frozen=True, slots=True)
class _Words:
    """一种语言里的说法；``{}`` 处填论文的称呼。"""

    mentions: str
    citers: str
    cited: str
    cites: str
    cites_many: str
    refs: str
    authors: str
    topic: str
    saved: str
    more: str
    boards: Mapping[str, str]
    views: str
    also: str
    akin: str
    within: str
    followed: str
    picked: str
    alongside: str
    both: str
    ago: Mapping[int, str]


_WORDS: Final = {
    "zh": _Words(
        mentions="{}正文{n}次提到它",
        citers="你库里{n}篇都引用了它",
        cited="{}引用了它",
        cites="引用了你库里的{}",
        cites_many="引用了你库里的{n}篇论文",
        refs="和{}有{n}篇相同的参考文献",
        authors="作者也写过你库里的{}",
        topic="和{}都研究{topic}",
        saved="因为你保存了{}",
        more="因为你想多看{}这样的",
        boards={"hot": "alphaXiv本周第{n}", "likes": "alphaXiv本月点赞第{n}"},
        views="{days}天里{n}次浏览",
        also="，也研究{topic}",
        akin="，和你想看的{}相近",
        within="，属于「{theme}」",
        followed="你关注「{theme}」，它研究{topic}",
        picked="从「{theme}」近{days}天{n}篇里选出",
        alongside="和{}同属「{theme}」",
        both="同时研究{one}和{other}",
        ago={0: "今天提交，{}", 1: "昨天提交，{}", 2: "前天提交，{}"},
    ),
    "en": _Words(
        mentions="Mentioned {n} times in {}",
        citers="Cited by {n} papers in your library",
        cited="Cited by {}",
        cites="Cites {} from your library",
        cites_many="Cites {n} papers from your library",
        refs="Shares {n} references with {}",
        authors="From authors of {} in your library",
        topic="About {topic}, like {}",
        saved="Because you saved {}",
        more="Because you want more like {}",
        boards={
            "hot": "No. {n} on alphaXiv this week",
            "likes": "No. {n} by likes on alphaXiv this month",
        },
        views="{n} views in {days} days",
        also="; also {topic}",
        akin="; like {}",
        within="; in {theme}",
        followed="On {topic}; you follow {theme}",
        picked="From {n} new {theme} papers in {days} days",
        alongside="In {theme}, like {}",
        both="Both {one} and {other}",
        ago={0: "{}; new today", 1: "{}; one day old", 2: "{}; two days old"},
    ),
}


class Explainer:
    """替候选写理由；同一篇在不同的排里，先说与那一排有关的一条。

    引用原话取自译本，首次读每篇约需几十毫秒，因此在工作线程里用。
    """

    def __init__(self, corpus: Corpus, themes: Sequence[Theme]) -> None:
        """``themes`` 是当前的研究方向。"""
        self._corpus = corpus
        self._words = _WORDS[corpus.lang]
        self._themes = {theme.id: theme for theme in themes}

    @cached_property
    def _links(self) -> set[tuple[str, str]]:
        return set(self._corpus.citations_within())

    def of(self, each: Candidate, *first: ReasonKind, near: str = "") -> list[Reason]:
        """这篇候选的理由，``first`` 所列种类在前；``near`` 指定先比哪一篇库内论文。"""
        found = [
            *self._citing(each),
            *self._relations(each, near or each.near),
            *self._feedback(each),
            *self._trending(each),
            *self._bridge(each),
            *self._picked(each),
        ]
        order = {kind: rank for rank, kind in enumerate(first)}
        found.sort(key=lambda reason: order.get(reason.kind, len(order)))
        return found[:_MOST]

    def between(self, key: str, other: str) -> Reason | None:
        """库内两篇的关系，写给 ``other`` 的名片：谁引用谁、相同的参考文献、同一个主题。"""
        corpus, links = self._corpus, self._links
        if (key, other) in links and (
            reason := self._cited_in(key, *_mentions_of(corpus, key, other))
        ):
            return reason
        return self._tied(
            key,
            cites=(other, key) in links,
            shared=len(corpus.coupling(key, other)[1]),
            topic=self._shared_topic(corpus.papers[other].topics, key),
        )

    def toward(self, each: Candidate, key: str) -> Reason | None:
        """库外的一篇和库内论文 ``key`` 的关系，取最实在的一条。"""
        times = each.citing.get(key)
        if times and (reason := self._cited_in(key, each.ref, times)):
            return reason
        return self._tied(
            key,
            cites=key in each.cites,
            shared=each.shared.get(key, 0),
            authors=key in each.authors,
            topic=self.common(each, key),
        )

    def alongside(self, key: str, theme: str) -> Reason | None:
        """说不出更具体的关系时，只说它和 ``key`` 同属一个方向。"""
        name = self._themes[theme].name
        text = self._say(self._words.alongside, key, theme=name)
        return _reason("theme", text, [key]) if text else None

    def _cited_in(self, key: str, ref: str, times: int) -> Reason | None:
        """库内论文 ``key`` 引用了它，附上引用它的那句话。"""
        words = self._words
        template = words.mentions if times >= _OFTEN else words.cited
        text = self._say(template, key, n=times)
        said = said_about(self._corpus, key, ref) if text else None
        quote = said.text if said else ""
        return _reason("cocited", text, [key], quote) if text else None

    def _tied(
        self, key: str, *, cites: bool, shared: int, topic: str, authors: bool = False
    ) -> Reason | None:
        """与 ``key`` 的几种关系里最实在、又写得下的一条。"""
        words = self._words
        for fact, template in (
            (cites, words.cites),
            (shared >= _REFS, words.refs),
            (authors, words.authors),
            (topic, words.topic),
        ):
            if fact and (text := self._say(template, key, n=shared, topic=topic)):
                return _reason("similar", text, [key])
        return None

    def about(self, each: Candidate) -> list[str]:
        """它着重谈到的主题，分量重的在前，用界面语言。"""
        found = central(each.topics)
        ranked = sorted(found, key=lambda topic: (-each.topics[topic], topic))
        return [self._name(topic) for topic in ranked]

    # ---- 引用 ----

    def _citing(self, each: Candidate) -> Iterator[Reason]:
        """库内论文怎样引用它。"""
        citers = sorted(each.citing, key=lambda key: (-each.citing[key], key))
        if not citers:
            return
        words, top = self._words, citers[0]
        said = {
            key: found.text
            for key in citers
            if (found := said_about(self._corpus, key, each.ref))
        }
        often = each.citing[top]
        found = []
        if often >= _OFTEN:
            found.append((self._say(words.mentions, top, n=often), [top]))
        if citers[1:]:
            quoted = sorted(citers, key=lambda key: key not in said)
            found.append((words.citers.format(n=len(citers)), quoted))
        elif often < _OFTEN:
            found.append((self._say(words.cited, top), [top]))
        if len(citers) >= _MANY:
            found.reverse()
        for text, papers in found:
            if text:
                quote = said.get(papers[0], "")
                yield _reason("cocited", text, papers, quote)

    def _relations(self, each: Candidate, near: str) -> Iterator[Reason]:
        """它与某一篇库内论文的关系：引用、相同的参考文献、同一批作者、同一个主题。"""
        for papers, text in self._related(each, near):
            if text:
                yield self._dated(each, "similar", text, papers)

    def _dated(
        self, each: Candidate, kind: ReasonKind, text: str, papers: list[str]
    ) -> Reason:
        """近三天提交的，在写得下时说明是哪天。"""
        ago = self._words.ago.get(-1 if each.age is None else each.age, "")
        if ago and width(dated := ago.format(text)) <= _LIMIT:
            return _reason("fresh", dated, papers)
        return _reason(kind, text, papers)

    def _related(self, each: Candidate, near: str) -> Iterator[tuple[list[str], str]]:
        words = self._words
        if len(each.cites) > 1:
            yield each.cites, words.cites_many.format(n=len(each.cites))
        elif each.cites:
            yield each.cites, self._say(words.cites, each.cites[0])
        peer = near
        if each.shared.get(near, 0) < _REFS:
            peer = max(each.shared, key=lambda k: (each.shared[k], k), default="")
        if each.shared.get(peer, 0) >= (_REFS if peer == near else _DISTANT_REFS):
            yield [peer], self._say(words.refs, peer, n=each.shared[peer])
        if each.authors:
            peer = near if near in each.authors else each.authors[0]
            yield [peer], self._say(words.authors, peer)
        if near and (topic := self.common(each, near)):
            yield [near], self._say(words.topic, near, topic=topic)

    # ---- 其他来源 ----

    def _feedback(self, each: Candidate) -> Iterator[Reason]:
        mark = self._corpus.taste.papers.get(each.liked_key)
        if mark is None or each.liked < _LIKED:
            return
        template = self._words.more if mark.taste > 0 else self._words.saved
        if text := self._say(template, each.liked_key):
            yield _reason("feedback", text, [each.liked_key])

    def _trending(self, each: Candidate) -> Iterator[Reason]:
        """榜上的名次或浏览次数，再说它和库里哪一篇有关。"""
        board, place, _ = each.listed or ("hot", _TOP + 1, 0)
        if place <= _TOP:
            text = self._words.boards[board].format(n=place)
        elif 0 < (each.age or 0) <= _SEASON and (each.warmth or 0) >= _WARM:
            text = self._words.views.format(days=each.age, n=f"{each.card.views:,}")
        else:
            return
        related, papers = self._bearing(each)
        if width(text + related) > _LIMIT:
            related, papers = "", []
        yield _reason("trending", text + related, papers)

    def _bearing(self, each: Candidate) -> tuple[str, list[str]]:
        """热门的一篇和用户有什么关系，以及说的是哪一篇；只是沾边的不说。"""
        words = self._words
        if each.favoured and each.liked >= _LIKED:
            return self._say(words.akin, each.liked_key), [each.liked_key]
        if each.near and (topic := self.common(each, each.near)):
            return words.also.format(topic=topic), [each.near]
        theme = self._themes.get(each.home)
        return (words.within.format(theme=theme.name) if theme else ""), []

    def _bridge(self, each: Candidate) -> Iterator[Reason]:
        """两个方向各取一个它着重谈到的主题，和各自最相关的一篇论文。"""
        if each.second not in self._themes:
            return
        one = self._side(each, each.theme, each.second)
        other = self._side(each, each.second, each.theme)
        if one and other:
            names = {"one": self._name(one[0]), "other": self._name(other[0])}
            text = self._words.both.format(**names)
            if width(text) <= _LIMIT:
                papers = [one[1], other[1]]
                yield _reason("bridge", text, papers)

    def _side(self, each: Candidate, here: str, there: str) -> tuple[str, str] | None:
        """它着重谈到、主要属于 ``here`` 的主题，以及那边谈得最多的一篇论文。"""
        ours, theirs = self._share(here), self._share(there)
        found = [
            (each.topics[tid] * ours[tid], tid)
            for tid in central(each.topics) & ours.keys()
            if ours[tid] >= _OURS * theirs.get(tid, 0.0)
        ]
        if not found:
            return None
        topic = max(found)[1]
        papers = self._corpus.papers
        lead = max(
            self._themes[here].papers, key=lambda k: (papers[k].topics.get(topic, 0), k)
        )
        return topic, lead

    def _share(self, theme: str) -> dict[str, float]:
        """各主题在一个方向里的分量，按篇平均。"""
        keys = self._themes[theme].papers
        total: dict[str, float] = {}
        for key in keys:
            for tid in central(self._corpus.papers[key].topics):
                total[tid] = total.get(tid, 0.0) + 1 / len(keys)
        return total

    def _picked(self, each: Candidate) -> Iterator[Reason]:
        """它在某个方向里研究什么，或从那个方向近几天的多少篇里选出。

        前者只用于用户选了、库里却还没有论文的方向；后者在别的都说不出时才用得上。
        """
        theme = self._themes.get(each.theme)
        if theme is None:
            return
        name = theme.name
        if not theme.papers:
            own = {topic.name(self._corpus.lang) for topic in named(name)} - {name}
            topic = next((x for x in self.about(each) if x in own), "")
            text = self._words.followed.format(theme=name, topic=topic)
            if topic and width(text) <= _LIMIT:
                yield self._dated(each, "theme", text, [])
        if each.among is None:
            return
        days, count = each.among
        text = self._words.picked.format(theme=name, days=days, n=count)
        if count > 1 and width(text) <= _LIMIT:
            papers = [each.near] if each.near else []
            yield self._dated(each, "theme", text, papers)

    # ---- 用词 ----

    def common(self, each: Candidate, key: str) -> str:
        """它和某篇库内论文都着重在谈的主题；没有则为空。"""
        return self._shared_topic(each.topics, key)

    def _shared_topic(self, mine: Mapping[str, float], key: str) -> str:
        theirs = self._corpus.papers[key].topics
        both = central(mine) & central(theirs)
        best = min(both, key=lambda t: (-mine[t] * theirs[t], t), default="")
        return self._name(best) if best else ""

    def _name(self, topic: str) -> str:
        return TOPICS[topic].name(self._corpus.lang)

    def _say(self, template: str, key: str, **facts: object) -> str:
        """把论文的称呼填进模板；写不下就不说。"""
        paper = self._corpus.papers.get(key)
        card = paper.card if paper else self._corpus.taste.papers[key].card
        text = template.format(mention(card, self._corpus.lang), **facts)
        return text if width(text) <= _LIMIT else ""


def _reason(kind: ReasonKind, text: str, papers: list[str], quote: str = "") -> Reason:
    """一条理由；引用的题目和译文里常有手打的空格，这里去掉。"""
    return Reason(kind=kind, text=tight(text), papers=papers, quote=tight(quote))


def _mentions_of(corpus: Corpus, key: str, other: str) -> tuple[str, int]:
    """库内论文 ``key`` 引用库内论文 ``other`` 的那条文献，和正文提到它的次数。"""
    owned = corpus.owned()
    found = (
        (name, ref.mentions)
        for name, ref in corpus.references_of(key).items()
        if other in (owned.get(name), owned.get(title_key(ref.title)))
    )
    # 同一篇文献以两种题目各列一次时，合并后留下的题目可能对不上。
    return next(found, ("", 0))


def central(topics: Mapping[str, float]) -> set[str]:
    """一篇论文着重谈到的具体主题；各方向都会提到的侧面不算。"""
    specific = {t: w for t, w in topics.items() if not TOPICS[t].broad}
    least = max(_TWICE, _CENTRAL * max(specific.values(), default=0.0))
    return {t for t, w in specific.items() if w >= least and t not in ASIDES}


__all__ = ["Explainer", "central"]
