"""哪些词可以发给 arXiv：只许通用的英文学术短语。

助手提议的检索词逐个在这里核对，论文库的题目、分组名、文件名、方法名和读者的原话都
不能混在里面。随程序发布的主题词表是公开的通用写法，不会透露论文库里有什么，总是
可以发。
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Final

from texlate.server.explore.lexicon import TOPICS, topics_in
from texlate.server.explore.retrieval import names_of

if TYPE_CHECKING:
    from collections.abc import Sequence

    from texlate.server.explore.corpus import Corpus, LibraryPaper

    type _Words = tuple[str, ...]

_MOST: Final = 3
_LONGEST: Final = 5
#: 与问题或题目连着这么多个词相同，就算照抄
_COPIED: Final = 4
_WORD: Final = re.compile(r"[A-Za-z0-9]+")
#: 用连字符造出来的说法多半是方法名，如 ``Image-First``
_JOINED: Final = re.compile(r"[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+")
_PLAIN: Final = re.compile(r"\b[a-z]{2,}\b")
_SUFFIX: Final = re.compile(r"\.[A-Za-z0-9]{1,5}$")


def _words(text: str) -> _Words:
    return tuple(word.lower() for word in _WORD.findall(text))


_PHRASES: Final = frozenset(
    _words(phrase) for topic in TOPICS.values() for phrase in (topic.en, *topic.queries)
)
_VOCABULARY: Final = frozenset(word for phrase in _PHRASES for word in phrase)


def sendable(phrases: Sequence[str], asked: Sequence[str], corpus: Corpus) -> list[str]:
    """从助手提议的短语里留下可以发出去的，至多三个；一个都不合格时用词表里的说法。

    ``asked`` 是读者在这段对话里问过的话，最后一句是这次的问题。
    """
    if not phrases:
        return []
    guard = _Guard(asked, corpus)
    kept = [" ".join(_words(phrase)) for phrase in phrases if guard.passes(phrase)]
    return list(dict.fromkeys(kept or known_phrases(asked[-1])))[:_MOST]


def known_phrases(question: str) -> list[str]:
    """问题涉及的主题在词表里的检索词。"""
    return [query for topic in topics_in(question) for query in topic.queries][:_MOST]


class _Guard:
    """记下一个论文库和几句问话里不能外发的说法。"""

    def __init__(self, asked: Sequence[str], corpus: Corpus) -> None:
        papers = list(corpus.papers.values())
        labels = [*corpus.groups.values(), *map(_file_name, papers)]
        titles = [paper.card.title for paper in papers]
        names = [name for paper in papers for name in names_of(paper.card)]
        coined = [term for text in (*asked, *titles) for term in _JOINED.findall(text)]
        self._copied = [_words(text) for text in (*asked, *titles)]
        self._whole = {
            words
            for text in (*names, *labels, *coined)
            if len(words := _words(text)) > 1 and not _known(words)
        }
        # 某篇摘要里当普通小写词用过的，不会是谁家专有的名字。
        plain = {
            word for paper in papers for word in _PLAIN.findall(paper.abstract_original)
        }
        named = {word for text in (*titles, *labels) for word in _words(text)}
        for text in asked:
            named |= {w.lower() for w in _WORD.findall(text) if not w.islower()}
        self._named = named - plain

    def passes(self, phrase: str) -> bool:
        """这个短语能不能发出去。"""
        words = _words(phrase)
        if words in _PHRASES:
            return True
        return (
            phrase.isascii()
            and 0 < len(words) <= _LONGEST
            and all(_public(word) for word in self._named.intersection(words))
            and not any(_within(name, words) for name in self._whole)
            and not any(_copies(words, text) for text in self._copied)
        )


def _public(word: str) -> bool:
    """词表里的词，或词表认得的缩写，如 ``RL``、``GRPO``。"""
    if word in _VOCABULARY or word.removesuffix("s") in _VOCABULARY:
        return True
    return bool(topics_in(word) or topics_in(word.upper()))


def _file_name(paper: LibraryPaper) -> str:
    """上传时的文件名，不含扩展名。"""
    return _SUFFIX.sub("", str(paper.row.get("source_name") or ""))


def _known(words: _Words) -> bool:
    """公开说法里的一段，如 ``on-policy`` 之于 on-policy distillation。"""
    return any(_within(words, phrase) for phrase in _PHRASES)


def _within(part: _Words, whole: _Words) -> bool:
    size = len(part)
    return any(whole[i : i + size] == part for i in range(len(whole) - size + 1))


def _copies(words: _Words, text: _Words) -> bool:
    """是否与 ``text`` 连着几个词相同；``text`` 本身很短时，整句相同才算。"""
    size = min(_COPIED, len(text))
    return size > 1 and any(
        _within(words[i : i + size], text) for i in range(len(words) - size + 1)
    )


__all__ = ["known_phrases", "sendable"]
