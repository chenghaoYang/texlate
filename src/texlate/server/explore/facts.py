"""候选与论文库的关系，逐篇算成可以核对的事实；排序与推荐理由都只从这里取。"""

from __future__ import annotations

import math
from bisect import bisect_left, bisect_right
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date
from functools import lru_cache
from typing import TYPE_CHECKING

from texlate.server.explore.grouping import (
    Centre,
    centre_of,
    features,
    named,
    weigh,
)
from texlate.server.explore.text import Vector, counts

if TYPE_CHECKING:
    from collections.abc import Collection, Mapping, Sequence

    from texlate.server.explore.candidates import Board, Material
    from texlate.server.explore.corpus import Corpus
    from texlate.server.schemas.explore import PaperCard, Theme

#: 只和差不多同龄的论文比浏览量，否则老论文永远靠前
_AGES = (2, 7, 30, 90)
#: 浏览不到这么多次时名次全凭偶然，当作没有数据
_VIEWS = 20
#: 共同文献越冷门分量越重，合计到这个数就算满；直接引用库内论文的一篇顶好几条。
#: 真实论文库的入围论文里，一成达到满分
_COUPLED, _DIRECT = 5.0, 3.0
#: 两篇论文有这么多位共同作者才算同一批人，一位多半是重名
_COAUTHORS = 2
#: 与一个方向接近到这个程度才算属于它，否则只是沾边
BELONGS = 0.45


@dataclass(slots=True)
class Candidate:
    """一篇候选和它与论文库的全部关系。"""

    card: PaperCard
    topics: dict[str, float]
    words: Vector
    #: 最接近的方向和接近程度；程度以该方向自己的论文为 1
    theme: str = ""
    fit: float = 0
    second: str = ""
    second_fit: float = 0
    #: 最像的库内论文
    near: str = ""
    alike: float = 0
    #: 文献键，引用它的库内论文及正文提到次数
    ref: str = ""
    citing: Mapping[str, int] = field(default_factory=dict)
    #: 它引用的库内论文，与各篇共同的参考文献数，以及合计的重合程度 0 到 1
    cites: list[str] = field(default_factory=list)
    shared: dict[str, int] = field(default_factory=dict)
    coupled: float = 0
    #: 提交至今的天数
    age: int | None = None
    #: 同龄论文里浏览量的名次与总数；上了 alphaXiv 哪张榜、名次与榜上总数
    heat: tuple[int, int] | None = None
    listed: tuple[Board, int, int] | None = None
    #: 与用户反馈过的论文有多像，正为喜欢；以及最像的那一篇
    liked: float = 0
    liked_key: str = ""
    #: 至少有两位共同作者的库内论文
    authors: list[str] = field(default_factory=list)
    #: 从所属方向近几天的多少篇新论文里选出：``(天数, 篇数)``
    among: tuple[int, int] | None = None
    score: float = 0

    @property
    def home(self) -> str:
        """属于哪个方向；和哪个都只是沾边时为空。"""
        return self.theme if self.fit >= BELONGS else ""

    @property
    def favoured(self) -> bool:
        """比起库里的论文，更像用户保存过或想多看的那一篇。"""
        return self.liked > self.alike

    @property
    def warmth(self) -> float | None:
        """同龄论文里浏览量超过了多少，0 到 1；没有浏览数据时为空。"""
        if self.heat is None:
            return None
        rank, total = self.heat
        return 1 - (rank - 1) / total


class Facts:
    """同一批材料里，每篇候选的关系只算一次。"""

    def __init__(
        self,
        corpus: Corpus,
        themes: Sequence[Theme],
        material: Material,
        today: date,
    ) -> None:
        """先算好各方向、各库内论文的中心，以及同龄论文的浏览量分布。"""
        self._corpus = corpus
        self._material = material
        self._today = today
        self._centres = {
            theme.id: centre_of(corpus, theme.name, theme.papers)
            for theme in themes
            if theme.papers
        }
        self._reach = {
            theme.id: _reach(corpus, theme, self._centres[theme.id])
            for theme in themes
            if theme.papers
        }
        #: 用户选了、库里还没有论文的方向，各包含哪些主题
        self._wished = {
            theme.id: {topic.id for topic in named(theme.name)}
            for theme in themes
            if not theme.papers
        }
        self._peers = {
            key: Centre(features(paper.topics), corpus.vector(key))
            for key, paper in corpus.papers.items()
        }
        self._citing = dict(corpus.missing())
        self._references = _references(corpus)
        self._listed = _best_places(material.heat)
        self._views = self._by_age()
        self._marks = [
            (key, mark.pull, self._as_centre(mark.card))
            for key, mark in corpus.taste.papers.items()
            if mark.pull
        ]
        self._seen: dict[str, Candidate] = {}

    def of(self, aid: str) -> Candidate:
        """某个 arXiv 编号的候选；编号必须在材料里。"""
        if aid not in self._seen:
            self._seen[aid] = self._measure(aid, self._material.cards[aid])
        return self._seen[aid]

    def between(self, each: Candidate, key: str) -> float:
        """候选与某篇库内论文的内容有多接近，0 到 1。"""
        return self._peers[key].closeness(each.topics, each.words)

    def _measure(self, aid: str, card: PaperCard) -> Candidate:
        corpus = self._corpus
        topics, words = self._read(card)
        out = Candidate(card, topics, words, age=age_of(card, self._today))
        fits = [
            (centre.closeness(topics, words) / self._reach[tid], tid)
            for tid, centre in self._centres.items()
        ]
        fits += [(_within(topics, own), tid) for tid, own in self._wished.items()]
        fits.sort(reverse=True)
        if fits:
            out.fit, out.theme = fits[0]
        if len(fits) > 1:
            out.second_fit, out.second = fits[1]
        for key in corpus.space.nearest(words, 8):
            alike = self.between(out, key)
            if alike > out.alike:
                out.alike, out.near = alike, key
        out.ref = self._material.cited.get(aid, "")
        out.citing = self._citing.get(out.ref, {})
        self._couple(out, self._material.cites.get(aid, frozenset()))
        out.heat = self._place(out)
        out.listed = self._listed.get(aid)
        for key, pull, centre in self._marks:
            alike = pull * centre.closeness(topics, words)
            if key != card.key and abs(alike) > abs(out.liked):
                out.liked, out.liked_key = alike, key
        out.authors = [
            key
            for key, names in self._material.authors.items()
            if len(set(names) & set(card.authors)) >= _COAUTHORS
        ]
        return out

    def _couple(self, each: Candidate, cites: Collection[str]) -> None:
        """它与库内论文的引用关系：直接引用的，以及共同引用了哪些文献。"""
        weight = 0.0
        for aid in cites:
            citing = self._references.get(aid, ())
            for key in citing:
                each.shared[key] = each.shared.get(key, 0) + 1
            weight += 1 / math.log2(2 + len(citing)) if citing else 0
        for key, paper in self._corpus.papers.items():
            if paper.card.arxiv_id and paper.card.arxiv_id in cites:
                each.cites.append(key)
                weight += _DIRECT
        each.coupled = min(1.0, weight / _COUPLED)

    # ---- 文字 ----

    def _read(self, card: PaperCard) -> tuple[dict[str, float], Vector]:
        """一张名片的主题与向量；主题多半在收集候选时已经匹配好。"""
        topics = self._material.topics.get(card.arxiv_id)
        if topics is None:
            topics = topics_of(card)
        return topics, self._corpus.space.project(_words(*_texts(card)))

    def _as_centre(self, card: PaperCard) -> Centre:
        topics, words = self._read(card)
        return Centre(features(topics), words)

    # ---- 浏览量 ----

    def _by_age(self) -> dict[int, list[int]]:
        views: dict[int, list[int]] = defaultdict(list)
        for card in self._material.cards.values():
            age = age_of(card, self._today)
            if age is not None and (card.views or 0) >= _VIEWS:
                views[bisect_left(_AGES, age)].append(card.views or 0)
        return {bucket: sorted(found) for bucket, found in views.items()}

    def _place(self, each: Candidate) -> tuple[int, int] | None:
        views = each.card.views or 0
        if each.age is None or views < _VIEWS:
            return None
        found = self._views[bisect_left(_AGES, each.age)]
        return len(found) - bisect_right(found, views) + 1, len(found)


def topics_of(card: PaperCard) -> dict[str, float]:
    """名片里各主题的分量。逐条匹配词表，每篇约需三毫秒，成批的放在后台做。"""
    return _topics(*_texts(card))


def age_of(card: PaperCard, today: date) -> int | None:
    """提交至今的天数；只知道年或年月时按正中算，日期读不出为空。"""
    middle = {4: "-07-01", 7: "-15"}.get(len(card.published), "")
    try:
        return max(0, (today - date.fromisoformat(card.published + middle)).days)
    except ValueError:
        return None


def _texts(card: PaperCard) -> tuple[str, str]:
    return card.title, card.abstract or card.summary


@lru_cache(maxsize=4096)
def _topics(title: str, abstract: str) -> dict[str, float]:
    return weigh(((title, 3.0), (abstract, 1.0)))


@lru_cache(maxsize=4096)
def _words(title: str, abstract: str) -> Vector:
    return counts(((title, 3.0), (abstract, 1.0)))


def _reach(corpus: Corpus, theme: Theme, centre: Centre) -> float:
    """这个方向自己的论文平均有多接近中心；题材杂的方向标准相应放低。"""
    own = [
        centre.closeness(corpus.papers[key].topics, corpus.space.shared(key))
        for key in theme.papers
    ]
    return max(0.35, sum(own) / len(own))


def _within(topics: Mapping[str, float], own: Collection[str]) -> float:
    """一篇论文谈的主题有多少落在这个范围里，0 到 1。"""
    total = sum(topics.values())
    return sum(topics.get(tid, 0.0) for tid in own) / total if total else 0.0


def _best_places(
    heat: Mapping[Board, Sequence[str]],
) -> dict[str, tuple[Board, int, int]]:
    """各篇在榜上的位置；上了两张榜的取靠前的一张。"""
    out: dict[str, tuple[Board, int, int]] = {}
    for board, ids in heat.items():
        for place, aid in enumerate(ids, start=1):
            if aid not in out or place < out[aid][1]:
                out[aid] = (board, place, len(ids))
    return out


def _references(corpus: Corpus) -> dict[str, list[str]]:
    """库内论文引用过的 arXiv 编号，以及是哪些论文引用的。"""
    out: dict[str, list[str]] = defaultdict(list)
    for paper in corpus.papers.values():
        for ref in paper.references:
            if ref.arxiv_id:
                out[ref.arxiv_id].append(paper.key)
    return dict(out)


__all__ = ["BELONGS", "Candidate", "Facts", "age_of", "topics_of"]
