"""提问建议的写法：每一问都点名说的是哪几篇，发出去以后单独当标题也读得懂。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Final, Literal

from texlate.server.explore.excerpt import mention, naming, short_title, tight, width
from texlate.server.schemas.explore import AskSuggestion

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence

    from texlate.server.schemas.explore import PaperCard

#: 一问最好不超过一行，这么宽，以汉字计；名字太长时宁可折行，也不省掉名字
_LONGEST: Final = {"zh": 44, "en": 64}
#: 一问里至多说两个主题；三篇以内逐个点名，写不下时只点两篇
_TOPICS: Final = 2
_NAMED: Final = (3, 2)

_TEXT: Final = {
    "zh": {
        "versus": "{names}都谈到{topics}，做法差在哪，哪种更好？",
        "differ": "{names}的做法差在哪，哪种更好？",
        "clash": "{names}的结论，哪些互相印证，哪些对不上？",
        "numbers": "{names}报告的数能直接比吗，谁的更好？",
        "relate": "{names}有什么关系，哪些做法可以互相借鉴？",
        "first": "{names}各解决什么问题，先读哪篇？",
        "abstract": "{name}的主要结论是什么，摘要里有哪些依据，还缺什么？",
        "left": "{name}：{question}",
        "look": "只有十分钟，{name}先看哪几张图、哪几段？",
        "proof": "{name}最重要的结论，靠哪个实验撑着？",
        "batch": "最近加进来还没读的{n}篇，各解决什么问题，先读哪篇？",
        "agree": "“{theme}”这{n}篇里，哪些结论互相印证，哪些对不上？",
        "agree_some": "“{theme}”里最近的{n}篇，哪些结论互相印证，哪些对不上？",
        "and": "和",
    },
    "en": {
        "versus": "{names} both deal with {topics}. How do they differ, and which"
        " works better?",
        "differ": "How do {names} differ, and which works better?",
        "clash": "Which findings of {names} agree, and which do not?",
        "numbers": "Can the numbers in {names} be compared directly, and whose are"
        " better?",
        "relate": "How are {names} related, and what could they borrow from each"
        " other?",
        "first": "What problem does each of {names} solve, and which should I read"
        " first?",
        "abstract": "What does {name} claim, what does its abstract offer in support,"
        " and what is missing?",
        "left": "{name}: {question}",
        "look": "With ten minutes for {name}, which figures and passages come first?",
        "proof": "Which experiment carries the main claim of {name}?",
        "batch": "What does each of the {n} papers I added but have not read solve, and"
        " which should I read first?",
        "agree": "Across the {n} papers in “{theme}”, which findings agree and which do"
        " not?",
        "agree_some": "Across the latest {n} papers in “{theme}”, which findings agree"
        " and which do not?",
        "and": " and ",
    },
}


class Asking:
    """用界面语言把一个问题写成一句。"""

    def __init__(
        self, cards: Mapping[str, PaperCard], lang: Literal["zh", "en"]
    ) -> None:
        """``cards`` 是可能提到的论文，库内库外都可以。"""
        self._cards, self._lang, self._words = cards, lang, _TEXT[lang]

    def idea(self, kind: str, papers: Sequence[str], **parts: object) -> AskSuggestion:
        """``kind`` 类的一问，空处填 ``parts``。"""
        text = self._words[kind].format(**parts)
        return AskSuggestion(question=tight(text), papers=[*papers])

    def alone(self, kind: str, key: str) -> AskSuggestion:
        """只问一篇。"""
        return self.idea(kind, [key], name=mention(self._cards[key], self._lang))

    def left(self, key: str, question: str) -> AskSuggestion:
        """一篇精读留下的疑问；没提到是哪篇的，把名字写在前面。"""
        card = self._cards[key]
        if short_title(card, self._lang).lower() in question.lower():
            return AskSuggestion(question=question, papers=[key])
        name = mention(card, self._lang)
        return self.idea("left", [key], name=name, question=question)

    def contrast(
        self, papers: Sequence[str], topics: Sequence[str] = ()
    ) -> AskSuggestion:
        """几篇的做法差在哪；``topics`` 是都谈到的主题，写不下时先少说它们。"""
        most = min(len(topics), _TOPICS)
        joined = [self._words["and"].join(topics[:n]) for n in range(most, 0, -1)]
        shared = [("versus", topics) for topics in joined]
        return self._fitting(papers, *shared, ("differ", ""))

    def joint(self, kind: str, papers: Sequence[str]) -> AskSuggestion:
        """合起来问几篇。"""
        return self._fitting(papers, (kind, ""))

    def _fitting(self, papers: Sequence[str], *forms: tuple[str, str]) -> AskSuggestion:
        """几种写法里第一个写得下的；都写不下时用最后一个，它最短。"""
        cards = [self._cards[key] for key in papers]
        ideas = [
            self.idea(
                kind, papers, names=naming(cards, self._lang, most), topics=topics
            )
            for kind, topics in forms
            for most in _NAMED
        ]
        fits = (each for each in ideas if width(each.question) <= _LONGEST[self._lang])
        return next(fits, ideas[-1])


__all__ = ["Asking"]
