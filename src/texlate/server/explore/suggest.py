"""提问建议：从论文库现在的样子里找值得问的，不依赖助手。

几种来源轮流出：精读留下的疑问、最接近的两篇、刚加进来还没读的、一个方向里的几篇、
两个方向之间的空白。每条都写明讲的是哪几篇，点下去就只问它们。
"""

from __future__ import annotations

import re
from itertools import combinations
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import short_title, spaced, titled, width
from texlate.server.explore.gaps import ASIDES, gaps
from texlate.server.explore.islands import islands_of
from texlate.server.explore.lexicon import TOPICS
from texlate.server.explore.overlap import rarity, shared_topics
from texlate.server.explore.profile import themes_of
from texlate.server.explore.questions import puzzles
from texlate.server.explore.rounds import rounds
from texlate.server.explore.stars import Sky
from texlate.server.schemas.explore import AskSuggestion

if TYPE_CHECKING:
    from collections.abc import Collection, Iterable, Iterator

    from texlate.server.explore.corpus import Corpus, LibraryPaper

_MOST: Final = 6
#: 论文名与一整句的宽度，以汉字计
_NAME: Final = {"zh": 14, "en": 20}
_LONGEST: Final = {"zh": 44, "en": 64}
#: 近一个月入库的算刚加进来；一次至多问这么多篇
_NEW: Final = 30 * 86400
_BATCH: Final = 5
#: 一问最多限定这么多篇，见 ``AskRequest.scope``；少于三篇的方向谈不上互相印证
_SCOPE: Final = 12
_CROWD: Final = 3
#: 题目或关键词里提到的才算着重谈到；一问里至多列两个主题
_CENTRAL: Final = 2
_NAMED: Final = 2
#: 找方向之间的空白要两两比较，再多就得花上几百毫秒；星图里照样看得到
_COMPARABLE: Final = 200
_CJK: Final = re.compile(r"[一-鿿]")
#: 离开精读的上文就不知道指什么
_POINTING: Final = re.compile(
    r"[这那][些种个类一]|上述|前者|后者|该(?:方法|模型|论文|工作)"
)

_TEXT: Final = {
    "zh": {
        "pair": "{a}和{b}",
        "these": "这两篇",
        "this": "这篇",
        "versus": "{pair}都谈到{topics}，做法差在哪，哪种更好？",
        "and": "和",
        "batch": "最近加进来还没读的 {n} 篇，各解决什么问题，先读哪篇？",
        "look": "只有十分钟，{name}先看哪几张图、哪几段？",
        "proof": "{name}最重要的结论，靠哪个实验撑着？",
        "agree": "「{theme}」这 {n} 篇里，哪些结论互相印证，哪些对不上？",
        "agree_some": "「{theme}」里最近的 {n} 篇，哪些结论互相印证，哪些对不上？",
    },
    "en": {
        "pair": "{a} and {b}",
        "these": "These two",
        "this": "this paper",
        "versus": "{pair} both deal with {topics}. How do they differ, and which"
        " works better?",
        "and": " and ",
        "batch": "What does each of the {n} papers I added but have not read solve, and"
        " which should I read first?",
        "look": "With ten minutes for {name}, which figures and passages come first?",
        "proof": "Which experiment carries the main claim of {name}?",
        "agree": "Across the {n} papers in “{theme}”, which findings agree and which do"
        " not?",
        "agree_some": "Across the latest {n} papers in “{theme}”, which findings agree"
        " and which do not?",
    },
}


def suggestions(
    corpus: Corpus, asked: Collection[str], covered: Collection[frozenset[str]] = ()
) -> list[AskSuggestion]:
    """至多六条。

    问过的问题不再出现；``covered`` 是各问一起读过的几篇，同样的几篇也不再请人一起问。
    """
    ideas = _Ideas(corpus)
    doubts = ideas.doubts()
    sources = (
        doubts,
        ideas.versus(),
        doubts,
        ideas.arrivals(),
        ideas.agreement(),
        ideas.bridges(),
    )

    def fresh(idea: AskSuggestion) -> bool:
        again = len(idea.papers) > 1 and frozenset(idea.papers) in covered
        return idea.question not in asked and not again

    out: dict[str, AskSuggestion] = {}
    for idea in rounds(filter(fresh, source) for source in sources):
        out.setdefault(idea.question, idea)
        if len(out) == _MOST:
            break
    return [*out.values()]


class _Ideas:
    """一座论文库里值得问的，每种来源各自按值得问的程度排好。"""

    def __init__(self, corpus: Corpus) -> None:
        self._corpus = corpus
        self._words = _TEXT[corpus.lang]
        themes = themes_of(corpus)
        self._themes = [theme for theme in themes if not theme.muted]
        muted = {key for theme in themes if theme.muted for key in theme.papers}
        #: 不含用户不想再看的方向
        self._shown = corpus.papers.keys() - muted

    def doubts(self) -> Iterator[AskSuggestion]:
        """各方向轮流出一篇，方向里最近打开或入库的在前；每篇先只出一个问题。"""
        themed = [theme.papers for theme in self._themes]
        alone = self._shown.difference(*themed)
        yield from rounds(
            rounds(self._about(paper) for paper in self._recent(papers))
            for papers in (*themed, alone)
        )

    def versus(self) -> Iterator[AskSuggestion]:
        """最接近、又都着重谈到同样主题的两篇。"""
        corpus, papers = self._corpus, self._corpus.papers
        rare = rarity([paper.topics for paper in papers.values()])
        pairs = combinations(sorted(self._shown), 2)
        for one, other in sorted(pairs, key=lambda p: (-corpus.affinity(*p), p)):
            mine, others = papers[one].topics, papers[other].topics
            found = shared_topics(mine, others, rare, _CENTRAL)
            names = [TOPICS[t].name(corpus.lang) for t in found if t not in ASIDES]
            if names:
                yield self._contrast(one, other, names[:_NAMED])

    def arrivals(self) -> Iterator[AskSuggestion]:
        """刚加进来还没读的几篇，一起问。"""
        since = self._corpus.now - _NEW
        waiting = [
            paper.key
            for paper in self._recent(self._shown)
            if not paper.read and paper.added > since
        ][:_BATCH]
        if len(waiting) > 1:
            yield self._idea("batch", waiting, n=len(waiting))

    def agreement(self) -> Iterator[AskSuggestion]:
        """一个方向里的论文，说法是否一致。"""
        for theme in self._themes:
            papers = [paper.key for paper in self._recent(theme.papers)][:_SCOPE]
            if len(papers) >= _CROWD:
                kind = "agree" if len(papers) == len(theme.papers) else "agree_some"
                yield self._idea(kind, papers, theme=theme.name, n=len(papers))

    def bridges(self) -> Iterator[AskSuggestion]:
        """一个方向的做法能不能用到另一个方向，见 ``gaps``；只取它的头一问。"""
        if len(self._corpus.papers) > _COMPARABLE:
            return
        islands = islands_of(self._corpus, {})
        for gap in gaps(Sky(self._corpus, islands, {}), islands):
            if self._shown.issuperset(gap.papers):
                first = re.match(r"[^？?]+[？?]", gap.question)
                question = first[0] if first else gap.question
                yield AskSuggestion(question=question, papers=gap.papers)

    # ---------- 用到的论文 ----------

    def _recent(self, keys: Iterable[str]) -> list[LibraryPaper]:
        papers = (self._corpus.papers[key] for key in keys)
        return sorted(papers, key=lambda p: (-max(p.opened, p.added), p.key))

    # ---------- 写成问题 ----------

    def _about(self, paper: LibraryPaper) -> Iterator[AskSuggestion]:
        """只问这一篇：先是精读留下的疑问，再问从哪读起、结论靠什么撑着。"""
        for question in _left_open(paper):
            if self._readable(question):
                yield AskSuggestion(question=question, papers=[paper.key])
        name = self._name(paper.key) or self._words["this"]
        if not paper.read:
            yield self._idea("look", [paper.key], name=name)
        yield self._idea("proof", [paper.key], name=name)

    def _readable(self, question: str) -> bool:
        """界面语言写的，单独拿出来也看得懂。"""
        ours = bool(_CJK.search(question)) == (self._corpus.lang == "zh")
        return ours and not _POINTING.search(question)

    def _idea(self, kind: str, papers: list[str], **parts: object) -> AskSuggestion:
        text = self._words[kind].format(**parts)
        return AskSuggestion(question=spaced(text), papers=papers)

    def _contrast(self, one: str, other: str, topics: list[str]) -> AskSuggestion:
        """比较两篇；几个主题写不下时只留最能说明问题的一个。"""
        pair, joint = self._pair(one, other), self._words["and"]
        full, brief = (
            self._idea("versus", [one, other], pair=pair, topics=joint.join(names))
            for names in (topics, topics[:1])
        )
        return full if width(full.question) <= _LONGEST[self._corpus.lang] else brief

    def _pair(self, one: str, other: str) -> str:
        a, b = self._name(one), self._name(other)
        words = self._words
        return words["pair"].format(a=a, b=b) if a and b else words["these"]

    def _name(self, key: str) -> str:
        """论文的叫法；只剩半截题目时为空，界面上另有它的名字。"""
        lang = self._corpus.lang
        name = short_title(self._corpus.papers[key].card, lang, _NAME[lang])
        return "" if name.endswith("…") else titled(name, lang)


def _left_open(paper: LibraryPaper) -> list[str]:
    """精读时想接着问的，和从推断里看出来的疑问。"""
    asked = paper.reading.followups if paper.reading else []
    return [*dict.fromkeys([*asked, *(each.question for each in puzzles(paper))])]


__all__ = ["suggestions"]
