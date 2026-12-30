"""提问建议：从论文库现在的样子里找值得问的，不依赖助手。

没选论文时几种来源轮流出：精读留下的疑问、最接近的两篇、刚加进来还没读的、一个方向里的
几篇。选了论文就只围着它们。每条都写明讲的是哪几篇，点下去就只问它们。
"""

from __future__ import annotations

import re
from functools import cached_property
from itertools import combinations, islice
from typing import TYPE_CHECKING, Final

from texlate.server.explore.asking import Asking
from texlate.server.explore.facts import topics_of
from texlate.server.explore.gaps import ASIDES
from texlate.server.explore.lexicon import TOPICS
from texlate.server.explore.overlap import rarity, shared_topics
from texlate.server.explore.profile import themes_of
from texlate.server.explore.questions import puzzles
from texlate.server.explore.related import near_outside
from texlate.server.explore.rounds import rounds
from texlate.server.schemas.explore import SCOPE_LIMIT

if TYPE_CHECKING:
    from collections.abc import Callable, Collection, Iterable, Iterator, Sequence

    from texlate.server.explore.candidates import Material
    from texlate.server.explore.corpus import Corpus, LibraryPaper
    from texlate.server.schemas.explore import AskSuggestion, PaperCard

    type Fresh = Callable[[AskSuggestion], bool]

_MOST: Final = 6
#: 近一个月入库的算刚加进来；一次至多问这么多篇
_NEW: Final = 30 * 86400
_BATCH: Final = 5
#: 少于三篇的方向谈不上互相印证
_CROWD: Final = 3
#: 题目或关键词里提到的才算着重谈到
_CENTRAL: Final = 2
#: 围着一篇问时，先出几个精读留下的疑问、和几篇比；库外的和几篇比
_DOUBTS, _PAIRS, _NEAR = 3, 2, 2
_CJK: Final = re.compile(r"[一-鿿]")
#: 离开精读的上文就不知道指什么
_POINTING: Final = re.compile(
    r"[这那][些种个类一]|上述|前者|后者|该(?:方法|模型|论文|工作)"
)


def suggestions(
    corpus: Corpus, asked: Collection[str], covered: Collection[frozenset[str]] = ()
) -> list[AskSuggestion]:
    """就全库问的，至多六条。

    问过的问题不再出现；``covered`` 是各问一起读过的几篇，同样的几篇也不再请人一起问。
    """
    ideas, fresh = _Ideas(corpus), _fresh(asked, covered)
    doubts = ideas.doubts()
    sources = (doubts, ideas.versus(), doubts, ideas.arrivals(), ideas.agreement())
    return _first(rounds(filter(fresh, source) for source in sources))


def suggestions_about(
    corpus: Corpus,
    chosen: Sequence[PaperCard],
    asked: Collection[str],
    covered: Collection[frozenset[str]] = (),
    material: Material | None = None,
) -> list[AskSuggestion]:
    """围着读者选的几篇问的，至多六条；选了几篇就只比这几篇，一起读过也可以再问。

    只选了库外的一篇时，``material`` 是它的材料，见 ``recall_one``。
    """
    ideas, keys = _Ideas(corpus, chosen), [card.key for card in chosen]
    if len(keys) > 1:
        return _first(filter(_fresh(asked), ideas.among(keys)))
    fresh = _fresh(asked, covered)
    if material:
        return _first(filter(fresh, ideas.beside(keys[0], material)))
    return _first(row for key in keys for row in ideas.about(key, fresh))


def _fresh(asked: Collection[str], covered: Collection[frozenset[str]] = ()) -> Fresh:
    """还没问过，也没有把同样的几篇一起读过。"""

    def fresh(idea: AskSuggestion) -> bool:
        again = len(idea.papers) > 1 and frozenset(idea.papers) in covered
        return idea.question not in asked and not again

    return fresh


def _first(ideas: Iterable[AskSuggestion]) -> list[AskSuggestion]:
    out: dict[str, AskSuggestion] = {}
    for idea in ideas:
        out.setdefault(idea.question, idea)
        if len(out) == _MOST:
            break
    return [*out.values()]


class _Ideas:
    """值得问的，每种来源各自按值得问的程度排好。"""

    def __init__(self, corpus: Corpus, chosen: Sequence[PaperCard] = ()) -> None:
        """``chosen`` 是读者选的，可以有库外的。"""
        self._corpus = corpus
        inside = corpus.papers
        cards = {key: paper.card for key, paper in inside.items()}
        self._say = Asking(cards | {card.key: card for card in chosen}, corpus.lang)
        self._topics = {key: paper.topics for key, paper in inside.items()}
        self._topics |= {c.key: topics_of(c) for c in chosen if c.key not in inside}
        themes = themes_of(corpus)
        self._themes = [theme for theme in themes if not theme.muted]
        muted = {key for theme in themes if theme.muted for key in theme.papers}
        #: 不含用户不想再看的方向
        self._shown = inside.keys() - muted

    # ---------- 就全库问 ----------

    def doubts(self) -> Iterator[AskSuggestion]:
        """各方向轮流出一篇，方向里最近打开或入库的在前；每篇先只出一个问题。"""
        themed = [theme.papers for theme in self._themes]
        alone = self._shown.difference(*themed)
        yield from rounds(
            rounds(
                (*self._left_open(paper), *self._basics(paper))
                for paper in self._recent(papers)
            )
            for papers in (*themed, alone)
        )

    def versus(self) -> Iterator[AskSuggestion]:
        """库里最接近、又都着重谈到同样主题的两篇。"""
        return self._contrasts(combinations(sorted(self._shown), 2))

    def arrivals(self) -> Iterator[AskSuggestion]:
        """刚加进来还没读的几篇，一起问。"""
        since = self._corpus.now - _NEW
        waiting = [
            paper.key
            for paper in self._recent(self._shown)
            if not paper.read and paper.added > since
        ][:_BATCH]
        if len(waiting) > 1:
            yield self._say.idea("batch", waiting, n=len(waiting))

    def agreement(self) -> Iterator[AskSuggestion]:
        """一个方向里的论文，说法是否一致；读者自己的分组只算已经归进去的。"""
        for theme in self._themes:
            grouped = theme.id in self._corpus.groups
            filed = [
                paper.key
                for paper in self._recent(theme.papers)
                if not grouped or paper.group_id == theme.id
            ]
            papers = filed[:SCOPE_LIMIT]
            if len(papers) >= _CROWD:
                kind = "agree" if len(papers) == len(filed) else "agree_some"
                yield self._say.idea(kind, papers, theme=theme.name, n=len(papers))

    # ---------- 围着选中的问 ----------

    def about(self, key: str, fresh: Fresh) -> Iterator[AskSuggestion]:
        """库内的一篇：精读留下的疑问，和最接近的几篇比，再问从哪看起、结论靠什么。"""
        paper, others = self._corpus.papers[key], self._shown - {key}
        doubts = filter(fresh, self._left_open(paper))
        pairs = filter(fresh, self._contrasts((key, other) for other in others))
        yield from islice(doubts, _DOUBTS)
        yield from islice(pairs, _PAIRS)
        yield from filter(fresh, self._basics(paper))
        yield from doubts
        yield from pairs

    def beside(self, key: str, material: Material) -> Iterator[AskSuggestion]:
        """库外的一篇：和库里关系最实在的比；它自己只有摘要，就问摘要里有什么依据。"""
        ranked = near_outside(self._corpus, material)
        near = [other for other in ranked if other in self._shown][:_NEAR]
        pairs = iter([self._together(key, other) for other in near])
        yield from islice(pairs, 1)
        yield self._say.alone("abstract", key)
        yield from pairs

    def among(self, keys: Sequence[str]) -> Iterator[AskSuggestion]:
        """选中的几篇合起来问，再两两相比。"""
        inside = self._corpus.papers
        yield self._together(*keys)
        if self._shared(keys, 0):
            yield self._say.joint("clash", keys)
            if inside.keys() >= {*keys}:
                yield self._say.joint("numbers", keys)
        if not all(key in inside and inside[key].read for key in keys):
            yield self._say.joint("first", keys)
        yield from self._contrasts(combinations(keys, 2))

    # ---------- 用到的论文 ----------

    def _recent(self, keys: Iterable[str]) -> list[LibraryPaper]:
        papers = (self._corpus.papers[key] for key in keys)
        return sorted(papers, key=lambda p: (-max(p.opened, p.added), p.key))

    def _left_open(self, paper: LibraryPaper) -> Iterator[AskSuggestion]:
        """精读时想接着问的，和从推断里看出来的疑问；单独拿出来看不懂的不要。"""
        asked = paper.reading.followups if paper.reading else []
        found = [*asked, *(each.question for each in puzzles(paper))]
        for question in dict.fromkeys(found):
            ours = bool(_CJK.search(question)) == (self._corpus.lang == "zh")
            if ours and not _POINTING.search(question):
                yield self._say.left(paper.key, question)

    def _basics(self, paper: LibraryPaper) -> Iterator[AskSuggestion]:
        """没有疑问可问时，问从哪读起、结论靠什么撑着。"""
        if not paper.read:
            yield self._say.alone("look", paper.key)
        yield self._say.alone("proof", paper.key)

    # ---------- 互相比 ----------

    @cached_property
    def _rare(self) -> dict[str, float]:
        """库里几乎全谈一件事时，两篇照样可以就这件事比，所以多常见都算。"""
        return rarity([paper.topics for paper in self._corpus.papers.values()], most=1)

    def _shared(self, keys: Sequence[str], least: float = _CENTRAL) -> list[str]:
        """几篇都谈到的主题，用界面语言；``least`` 是在每篇里至少要有的分量。"""
        found = shared_topics((self._topics[key] for key in keys), self._rare, least)
        return [TOPICS[t].name(self._corpus.lang) for t in found if t not in ASIDES]

    def _together(self, *keys: str) -> AskSuggestion:
        """几篇谈到同一件事时比做法，不相干的问有什么关系。"""
        if self._shared(keys, 0):
            return self._contrast(*keys)
        return self._say.joint("relate", keys)

    def _contrast(self, *keys: str) -> AskSuggestion:
        return self._say.contrast(keys, self._shared(keys))

    def _contrasts(self, pairs: Iterable[tuple[str, str]]) -> Iterator[AskSuggestion]:
        """有共同主题的才比，最接近的在前；有库外的一对说不出多近，排在后面。"""

        def apart(pair: tuple[str, str]) -> tuple[float, tuple[str, str]]:
            known = self._corpus.papers.keys() >= {*pair}
            return -self._corpus.affinity(*pair) if known else 0, pair

        for pair in sorted(pairs, key=apart):
            if self._shared(pair):
                yield self._contrast(*pair)


__all__ = ["suggestions", "suggestions_about"]
