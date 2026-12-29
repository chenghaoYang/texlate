"""星图上的关系：谁引用谁、谁和谁引了同样的文献、谁和谁在谈同一件事，各配一句说明。

说明只写数得出来的事实，或正文引用时的原话。给不出说明的两篇不连线。
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from dataclasses import dataclass
from itertools import combinations
from typing import TYPE_CHECKING, Final, Literal

from texlate.server.explore.corpus import REFERENCES
from texlate.server.explore.excerpt import short_title
from texlate.server.explore.lexicon import TOPICS
from texlate.server.explore.text import shared_terms
from texlate.server.library_index import title_key
from texlate.server.schemas.explore import AtlasEdge, PaperCard

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Mapping, Sequence

    from texlate.server.explore.corpus import Reference
    from texlate.server.explore.stars import Sky, Star

    #: 库内论文键 → 它引用各文献时的原话（键为小写的引用键）
    type Sentences = Callable[[str], Mapping[str, str]]
    #: 没有引用关系的两点，靠什么接近
    type Likeness = Literal["cocited", "similar"]

#: 点开一个点最多展示这么多条关系，每个点最强的这些都要给全
_PER_STAR: Final = 12
#: 内容相近的关系，每个点只取最近的几个
_ALIKE: Final = 5
_TOGETHER: Final = 3
#: 接近程度低于前一个数只是巧合，到后一个数按最强画
_FAINT: Final = 0.08
_STRONG: Final = 0.4
#: 线的粗细：引用从 0.55 到 1，相近从 0.15 到 0.5，引用总是更醒目
_CITED: Final = 0.55
_LOOSE: Final = (0.15, 0.5)
#: 正文提到这么多次才值得一说
_OFTEN: Final = 3
#: 超过这个比例的点都有的主题说明不了两篇相近
_COMMON: Final = 0.4
#: 说明里列举两个，再多只报总数；英文词短于此说明不了什么
_NAMED: Final = 2
_BRIEF: Final = 5
#: 书名写全一些，说明才看得懂
_NAME: Final = 20


@dataclass(frozen=True, slots=True)
class _Words:
    """一种语言里的说法。"""

    quoted: str
    mentions: str
    listed: str
    refs: str
    topics: str
    terms: str
    citers: str
    title: str
    #: 连接两个书名、列举主题、列举书名并报总数、连接两句话
    pair: str
    joint: str
    many: str
    stop: str


_WORDS: Final = {
    "zh": _Words(
        quoted="《{a}》写道：“{text}”",
        mentions="《{a}》正文 {n} 次提到《{b}》",
        listed="《{a}》引用了《{b}》",
        refs="都引用了{names}",
        topics="都谈{names}",
        terms="用词相近：{names}",
        citers="{names}同时引用了这两篇",
        title="《{}》",
        pair="和",
        joint="、",
        many="{}{}等 {n} 篇",
        stop="；",
    ),
    "en": _Words(
        quoted="{a}: “{text}”",
        mentions="{a} mentions {b} {n} times",
        listed="{a} cites {b}",
        refs="Both cite {names}",
        topics="Both are about {names}",
        terms="Similar wording: {names}",
        citers="{names} cite both",
        title="{}",
        pair=" and ",
        joint=", ",
        many="{}, {} and others ({n} in all)",
        stop="; ",
    ),
}


def relations(sky: Sky, sentences: Sentences) -> list[AtlasEdge]:
    """每两点至多一条；引用优先于相似。每个点自己最强的十来条都在其中。"""
    writer = _Writer(sky, sentences)
    edges = {frozenset((e.source, e.target)): e for e in writer.cites()}
    for edge in writer.alike():
        edges.setdefault(frozenset((edge.source, edge.target)), edge)
    return _strongest(edges.values())


def _strongest(edges: Iterable[AtlasEdge]) -> list[AtlasEdge]:
    """任一端排得进前十二就留下，从强到弱。"""
    ranked = sorted(edges, key=lambda e: (-e.weight, e.source, e.target))
    seen: Counter[str] = Counter()
    out = []
    for edge in ranked:
        if min(seen[edge.source], seen[edge.target]) < _PER_STAR:
            out.append(edge)
        seen.update((edge.source, edge.target))
    return out


class _Writer:
    """给一片星空写关系。"""

    def __init__(self, sky: Sky, sentences: Sentences) -> None:
        self.sky = sky
        self.corpus = sky.corpus
        self.words = _WORDS[sky.corpus.lang]
        self._sentences = sentences
        count = Counter(tid for star in sky.stars.values() for tid in star.topics)
        #: 各主题的区分度：只有少数几篇谈到的最能说明两篇相近
        self._rarity = {
            tid: math.log((1 + len(sky.stars)) / n)
            for tid, n in count.items()
            if not TOPICS[tid].broad and (n <= _NAMED or n / len(sky.stars) < _COMMON)
        }

    # ---- 引用 ----

    def cites(self) -> list[AtlasEdge]:
        """库内论文引用库内论文，或引用图上的文献；方向由引用者指向被引者。"""
        owned = self.corpus.owned()
        out: dict[tuple[str, str], AtlasEdge] = {}
        for key in sorted(self.corpus.papers):
            for name, ref in sorted(self.corpus.references_of(key).items()):
                target = owned.get(name) or owned.get(title_key(ref.title)) or name
                if target != key and target in self.sky.stars:
                    out[key, target] = self._citation(key, target, name, ref)
        return list(out.values())

    def _citation(self, key: str, target: str, name: str, ref: Reference) -> AtlasEdge:
        said = self._sentences(key)
        text = next((said[k.lower()] for k in ref.cite_keys if k.lower() in said), "")
        a, b = self._short(key), self._short(target)
        if text:
            note = self.words.quoted.format(a=a, text=text.rstrip("。.；;"))
        elif ref.mentions >= _OFTEN:
            note = self.words.mentions.format(a=a, b=b, n=ref.mentions)
        else:
            note = self.words.listed.format(a=a, b=b)
        weight = _CITED + (1 - _CITED) * self.corpus.emphasis(key, name)
        return AtlasEdge(
            source=key, target=target, kind="cites", weight=round(weight, 3), note=note
        )

    # ---- 相近 ----

    def alike(self) -> list[AtlasEdge]:
        """没有引用关系但彼此接近的两点：引了同样的文献，或在谈同一件事。"""
        stars = [self.sky.stars[key] for key in sorted(self.sky.stars)]
        near: dict[str, list[tuple[float, str]]] = defaultdict(list)
        for one, other in combinations(stars, 2):
            value = self.sky.affinity(one.key, other.key)
            if value >= _FAINT and self._comparable(one, other):
                near[one.key].append((-value, other.key))
                near[other.key].append((-value, one.key))
        pairs = set()
        for key, row in near.items():
            limit = _TOGETHER if self.sky.stars[key].kind == "cited" else _ALIKE
            pairs |= {(min(key, k), max(key, k)) for _, k in sorted(row)[:limit]}
        edges = (self._likeness(a, b) for a, b in sorted(pairs))
        return [edge for edge in edges if edge]

    def _comparable(self, one: Star, other: Star) -> bool:
        """库外两篇之间，只有总被一起引用才算有关系；其余只比较有正文可查的。"""
        if one.kind == other.kind == "cited":
            return len(one.citers & other.citers) >= _NAMED
        return "library" in (one.kind, other.kind) and "cited" not in (
            one.kind,
            other.kind,
        )

    def _likeness(self, a: str, b: str) -> AtlasEdge | None:
        one, other = self.sky.stars[a], self.sky.stars[b]
        value = self.sky.affinity(a, b)
        kind, note = self._common_ground(one, other)
        if not note:
            return None
        low, high = _LOOSE
        share = min(1.0, (value - _FAINT) / (_STRONG - _FAINT))
        weight = round(low + (high - low) * share, 3)
        return AtlasEdge(source=a, target=b, kind=kind, weight=weight, note=note)

    def _common_ground(self, one: Star, other: Star) -> tuple[Likeness, str]:
        """两篇之间最有说服力的共同点，以及它算哪一种关系；说不出来时为空串。"""
        words = self.words
        if one.kind == other.kind == "cited":
            citers = [self.sky.stars[k].card for k in sorted(one.citers & other.citers)]
            return "cocited", words.citers.format(names=self._names(citers))
        topics, refs = self.shared_topics(one, other), self._shared_refs(one, other)
        about = words.topics.format(names=words.joint.join(topics)) if topics else ""
        cited = words.refs.format(names=self._names(refs)) if refs else ""
        if cited and (not about or self._bound_by_refs(one, other)):
            return "cocited", words.stop.join(filter(None, (cited, about)))
        if not about and not (one.topics and other.topics):
            # 词表是按 AI 论文编的，认不出主题的论文只好比用词；短词多半是虚词或缩写。
            terms = shared_terms(one.words, other.words, 8)
            telling = [term for term in terms if term.isascii() and len(term) > _BRIEF]
            names = words.joint.join(telling[:_NAMED])
            about = words.terms.format(names=names) if names else ""
        return "similar", words.stop.join(filter(None, (about, cited)))

    def _shared_refs(self, one: Star, other: Star) -> list[PaperCard]:
        """两篇库内论文都引用的文献，越少人引用的越靠前；只有一条时算巧合。"""
        if one.kind != "library" or other.kind != "library":
            return []
        refs = self.corpus.coupling(one.key, other.key)[1]
        cards = [PaperCard(key=ref.key, title=ref.title) for ref in refs]
        return cards if len(cards) >= _NAMED else []

    def _bound_by_refs(self, one: Star, other: Star) -> bool:
        """两篇的接近主要来自共同引用，而不是用词。"""
        strength = self.corpus.coupling(one.key, other.key)[0]
        return REFERENCES * strength > self.sky.affinity(one.key, other.key) / 2

    def shared_topics(self, one: Star, other: Star) -> list[str]:
        """两篇都谈到的具体主题，最有区分度的两个。"""
        both = one.topics.keys() & other.topics.keys() & self._rarity.keys()
        worth = {
            tid: self._rarity[tid] * min(one.topics[tid], other.topics[tid])
            for tid in both
        }
        ranked = sorted(worth, key=lambda tid: (-worth[tid], tid))[:_NAMED]
        return [TOPICS[tid].name(self.corpus.lang) for tid in ranked]

    # ---- 用词 ----

    def _short(self, key: str) -> str:
        return short_title(self.sky.stars[key].card, self.corpus.lang, _NAME)

    def _names(self, cards: Sequence[PaperCard]) -> str:
        """列出头两篇的简称，其余只报总数。"""
        words, lang = self.words, self.corpus.lang
        shown = [
            words.title.format(short_title(card, lang, _NAME))
            for card in cards[:_NAMED]
        ]
        if len(cards) > _NAMED:
            return words.many.format(*shown, n=len(cards))
        return words.pair.join(shown)


__all__ = ["relations"]
