"""星图上的点：库内论文、它们反复引用而不在库里的文献、推荐过的新论文，以及两两有多近。

文献只有标题、没有 arXiv 编号的不上图：没有稳定的论文键，点开也无处可去。
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final, Literal

from texlate.server.explore.corpus import published_of
from texlate.server.explore.crowd import Chart
from texlate.server.explore.grouping import centre_of, weigh
from texlate.server.explore.lexicon import TOPICS
from texlate.server.explore.text import cosine
from texlate.server.library_index import title_key
from texlate.server.schemas.explore import PaperCard

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping, Sequence

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.islands import Island
    from texlate.server.explore.references import Reference
    from texlate.server.explore.text import Vector

type Kind = Literal["library", "cited", "candidate"]

#: 点的占地，库内论文为 1；其余画得小一些
_ROOM: Final[dict[Kind, float]] = {"library": 1.0, "cited": 0.74, "candidate": 0.74}

#: 文献的总数随论文数的平方根增长；一座岛最多占到自己应得份额的一倍半多
_CITED: Final = 6
_SHARE: Final = 1.6
#: 选文献时，被某一篇反复提到比被多篇顺带提到更说明问题
_EMPHASIS: Final = 0.65
_ENOUGH: Final = 3
#: 已经在图上的文献略占优势，免得排名相近的几条来回替换
_FAMILIAR: Final = 0.08
#: 别的岛引用它的篇数超过原来那座的一倍半，才搬过去
_MOVE: Final = 1.5

_CANDIDATES: Final = 12
_PER_ISLAND: Final = 4
_FITTING: Final = 0.2

_KEYWORDS: Final = 4


@dataclass(frozen=True, slots=True)
class Star:
    """一个点。``citers`` 是引用它的库内论文；``topics`` 是词表主题的分量。"""

    key: str
    kind: Kind
    island: str
    card: PaperCard
    citers: frozenset[str]
    words: Vector
    topics: Mapping[str, float]

    @property
    def year(self) -> float | None:
        """带月份小数的年份：2026 年 7 月是 2026.5；只知道年份时不带小数。"""
        year, _, month = self.card.published.partition("-")
        if not year.isdigit():
            return None
        return round(int(year) + (int(month[:2]) - 1) / 12, 3) if month else int(year)

    def keywords(self, lang: str) -> list[str]:
        """具体的主题；没有就用宽泛的，词表完全认不出时用论文自己的关键词。"""
        ranked = sorted(self.topics, key=lambda tid: (-self.topics[tid], tid))
        specific = [tid for tid in ranked if not TOPICS[tid].broad]
        words = [TOPICS[tid].name(lang) for tid in specific or ranked]
        return (words or self.card.topics)[:_KEYWORDS]


class Sky:
    """某一刻的全部点。"""

    def __init__(
        self,
        corpus: Corpus,
        islands: Sequence[Island],
        shown: Mapping[str, str],
        candidates: Iterable[PaperCard] = (),
    ) -> None:
        """``shown`` 是上一张图里各点所在的岛，用来让取舍与归属保持稳定。"""
        self.corpus = corpus
        self.home = {key: island.id for island in islands for key in island.papers}
        self._near: dict[tuple[str, str], float] = {}
        stars = [
            *self._library(),
            *self._cited(shown),
            *self._candidates(islands, candidates),
        ]
        self.stars = {star.key: star for star in sorted(stars, key=lambda s: s.key)}

    def chart(self) -> Chart:
        """布局的输入。"""
        return Chart(
            {key: star.island for key, star in self.stars.items()},
            {key: _ROOM[star.kind] for key, star in self.stars.items()},
            self.affinity,
        )

    # ---- 两两有多近 ----

    def affinity(self, a: str, b: str) -> float:
        """两个点的接近程度，0 到 1；与先后次序无关。"""
        corpus = self.corpus
        if a in corpus.papers and b in corpus.papers:
            return corpus.affinity(a, b)
        pair = (a, b) if a < b else (b, a)
        if pair not in self._near:
            self._near[pair] = round(self._compare(*pair), 6)
        return self._near[pair]

    def _compare(self, a: str, b: str) -> float:
        one, other = self.stars[a], self.stars[b]
        alike = cosine(one.words, other.words)
        if "cited" not in (one.kind, other.kind):
            return 0.6 * min(1.0, 3 * alike)
        # 文献只有标题可比，内容的分量减半，主要看引用关系。
        return 0.3 * min(1.0, 2 * alike) + self._bond(one, other)

    def _bond(self, one: Star, other: Star) -> float:
        """引用带来的接近：被论文反复提到，或总与另一条文献一起被引用。"""
        if one.kind == other.kind == "cited":
            both = len(one.citers & other.citers)
            return 0.4 * both / math.sqrt(len(one.citers) * len(other.citers))
        for paper, ref in ((one, other), (other, one)):
            if paper.key in ref.citers:
                return 0.5 * max(0.3, self.corpus.emphasis(paper.key, ref.key))
        return 0.0

    # ---- 三类点 ----

    def _library(self) -> list[Star]:
        citers: dict[str, set[str]] = {}
        for source, target in self.corpus.citations_within():
            citers.setdefault(target, set()).add(source)
        return [
            Star(
                key,
                "library",
                self.home[key],
                paper.card,
                frozenset(citers.get(key, ())),
                self.corpus.vector(key),
                paper.topics,
            )
            for key, paper in self.corpus.papers.items()
        ]

    def _cited(self, shown: Mapping[str, str]) -> list[Star]:
        """值得上图的文献，每座岛有名额，免得全被一个方向占满。"""
        corpus = self.corpus
        total = round(_CITED * math.sqrt(len(corpus.papers)))
        size = Counter(self.home.values())
        room = {
            island: math.ceil(_SHARE * total * count / len(corpus.papers)) + 1
            for island, count in size.items()
        }
        ranked = sorted(
            ((ref, citers) for ref, citers in corpus.cocited() if ref.arxiv_id),
            key=lambda row: (-self._standing(*row, shown), row[0].key),
        )
        out: list[Star] = []
        for ref, citers in ranked:
            if len(out) == total:
                break
            island = self._claim(ref.key, citers, shown)
            if room[island]:
                room[island] -= 1
                out.append(self._star(ref, citers, island))
        return out

    def _standing(
        self, ref: Reference, citers: Sequence[str], shown: Mapping[str, str]
    ) -> float:
        strongest = max(self.corpus.emphasis(key, ref.key) for key in citers)
        breadth = min(1.0, (len(citers) - 1) / _ENOUGH)
        familiar = _FAMILIAR * (ref.key in shown)
        return _EMPHASIS * strongest + (1 - _EMPHASIS) * breadth + familiar

    def _claim(self, key: str, citers: Sequence[str], shown: Mapping[str, str]) -> str:
        """文献归到引用它最多的岛；原来的岛只要没被明显超过就不搬。"""
        count = Counter(self.home[citer] for citer in citers)
        weight: defaultdict[str, float] = defaultdict(float)
        for citer in citers:
            weight[self.home[citer]] += self.corpus.emphasis(citer, key)
        best = max(count, key=lambda island: (count[island], weight[island], island))
        before = shown.get(key, "")
        return before if _MOVE * count[before] >= count[best] else best

    def _star(self, ref: Reference, citers: Sequence[str], island: str) -> Star:
        topics = weigh([(ref.title, 1.0)])
        card = PaperCard(
            key=ref.key,
            arxiv_id=ref.arxiv_id,
            title=ref.title,
            authors=[ref.authors] if ref.authors else [],
            published=published_of(ref.arxiv_id) or str(ref.year or ""),
        )
        words = self.corpus.space.embed([(ref.title, 1.0)])
        return Star(ref.key, "cited", island, card, frozenset(citers), words, topics)

    def _candidates(
        self, islands: Sequence[Island], cards: Iterable[PaperCard]
    ) -> list[Star]:
        """推荐过、又与某座岛足够接近的新论文；已在库中或已作为文献上图的不重复。"""
        corpus = self.corpus
        owned = corpus.owned()
        known = {ref.key for ref, _ in corpus.cocited()}
        centres = [(i.id, centre_of(corpus, i.name, i.papers)) for i in islands]
        found: list[tuple[float, Star]] = []
        for card in {card.key: card for card in cards}.values():
            if card.key in owned or card.key in known or title_key(card.title) in owned:
                continue
            parts = [(card.title, 3.0), (card.abstract or card.summary, 1.0)]
            words, topics = corpus.space.embed(parts), weigh(parts)
            fit, island = max((c.closeness(topics, words), i) for i, c in centres)
            if fit >= _FITTING:
                star = Star(
                    card.key, "candidate", island, card, frozenset(), words, topics
                )
                found.append((fit, star))
        found.sort(key=lambda row: (-row[0], row[1].key))
        room = Counter({island.id: _PER_ISLAND for island in islands})
        out: list[Star] = []
        for _, star in found:
            if room[star.island] and len(out) < _CANDIDATES:
                room[star.island] -= 1
                out.append(star)
        return out


__all__ = ["Kind", "Sky", "Star"]
