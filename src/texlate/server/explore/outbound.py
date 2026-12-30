"""哪些词可以发给 arXiv：只许通用的英文学术短语。

助手提议的检索词逐个在这里核对。它看过读者的问题、论文库的清单和用户自己上传的文件，
分不清哪些不该外传，所以倒过来要求：短语里的每个词都得是公开的说法——词表里有，或者
公开论文的题目和摘要里当普通小写词用过。几个普通词连起来仍可能是谁家专有的名字，或是
照抄来的，另外拦下。

随程序发布的主题词表是公开的通用写法，不会透露论文库里有什么，总是可以发。
"""

from __future__ import annotations

import re
from itertools import chain, combinations
from typing import TYPE_CHECKING, Final

from texlate.server.explore.lexicon import TOPICS, topics_in
from texlate.server.explore.retrieval import names_of

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence

    from texlate.server.explore.corpus import Corpus, LibraryPaper

    type _Words = tuple[str, ...]

_MOST: Final = 3
_LONGEST: Final = 5
#: 与问题、题目或上传文件的摘要连着这么多个词相同，就算照抄
_COPIED: Final = 4
_WORD: Final = re.compile(r"[A-Za-z0-9]+")
#: 用连字符造出来的说法多半是方法名，如 ``Image-First``
_JOINED: Final = re.compile(r"[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+")
_PLAIN: Final = re.compile(r"\b[a-z0-9]+\b")
_SUFFIX: Final = re.compile(r"\.[A-Za-z0-9]{1,5}$")
#: 公开的名字和缩写。论文里总是大写，在摘要里找不到当普通词用的时候
_NAMES: Final = frozenset(
    {
        *("2d", "3d", "4d", "api", "bert", "cnn", "cot", "cpu", "cuda"),
        *("deepseek", "dit", "gan", "gemma", "glm", "gpt", "gpu", "internvl"),
        *("kl", "llama", "llava", "lora", "lstm", "mamba", "mistral", "mixtral"),
        *("ml", "mlp", "moe", "nerf", "nlp", "npu", "ode", "olmo", "qa", "qlora"),
        *("qwen", "rgb", "rnn", "sglang", "siglip", "sql", "t5", "vae", "vit"),
        *("vllm", "vqa"),
    }
)


def _words(text: str) -> _Words:
    return tuple(word.lower() for word in _WORD.findall(text))


_PHRASES: Final = frozenset(
    _words(phrase) for topic in TOPICS.values() for phrase in (topic.en, *topic.queries)
)
_VOCABULARY: Final = _NAMES.union(*_PHRASES)
#: 公开说法里连着的一段，如 on-policy distillation 里的 ``on-policy``
_PARTS: Final = frozenset(
    phrase[start:end]
    for phrase in _PHRASES
    for start, end in combinations(range(len(phrase) + 1), 2)
)


def sendable(
    phrases: Sequence[str],
    asked: Sequence[str],
    corpus: Corpus,
    published: Iterable[str] = (),
) -> list[str]:
    """从助手提议的短语里留下可以发出去的，至多三个；一个都不合格时用词表里的说法。

    ``asked`` 是读者在这段对话里问过的话，最后一句是这次的问题；``published`` 是本机
    存着的公开题录，有短语要核对时才读。
    """
    if not phrases:
        return []
    wanted = {word for phrase in phrases for word in _words(phrase)}
    guard = _Guard(asked, corpus, _plain(wanted, corpus, published))
    kept = [" ".join(_words(phrase)) for phrase in phrases if guard.passes(phrase)]
    return list(dict.fromkeys(kept or known_phrases(asked[-1])))[:_MOST]


def known_phrases(question: str) -> list[str]:
    """问题涉及的主题在词表里的检索词。"""
    return [query for topic in topics_in(question) for query in topic.queries][:_MOST]


def _plain(wanted: set[str], corpus: Corpus, published: Iterable[str]) -> set[str]:
    """``wanted`` 里在公开文字中当普通小写词用过的。

    论文库里只有 arXiv 论文的摘要算公开；用户自己上传、没有编号的不算。
    """
    found: set[str] = set()
    abstracts = (
        paper.abstract_original
        for paper in corpus.papers.values()
        if paper.card.arxiv_id
    )
    for text in chain(abstracts, published):
        if wanted <= found:
            break
        found |= wanted.intersection(_PLAIN.findall(text))
    return found


class _Guard:
    """记下一个论文库和几句问话里不能外发的说法；``plain`` 是公开文字里的普通词。"""

    def __init__(self, asked: Sequence[str], corpus: Corpus, plain: set[str]) -> None:
        papers = list(corpus.papers.values())
        labels = [*corpus.groups.values(), *map(_file_name, papers)]
        titles = [paper.card.title for paper in papers]
        names = [name for paper in papers for name in names_of(paper.card)]
        coined = [term for text in (*asked, *titles) for term in _JOINED.findall(text)]
        own = [paper.abstract_original for paper in papers if not paper.card.arxiv_id]
        self._plain = plain
        self._copied = {*map(_words, (*asked, *titles, *own))} - _PARTS
        self._whole = {
            words
            for text in (*names, *labels, *coined)
            if len(words := _words(text)) > 1 and words not in _PARTS
        }

    def passes(self, phrase: str) -> bool:
        """这个短语能不能发出去。"""
        words = _words(phrase)
        if words in _PHRASES:
            return True
        return (
            phrase.isascii()
            and 0 < len(words) <= _LONGEST
            and all(word in self._plain or _public(word) for word in words)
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


def _within(part: _Words, whole: _Words) -> bool:
    """``whole`` 里是否连着出现 ``part``。"""
    return f" {' '.join(part)} " in f" {' '.join(whole)} "


def _copies(words: _Words, text: _Words) -> bool:
    """是否与 ``text`` 连着几个词相同；``text`` 本身很短时，整句相同才算。"""
    size = min(_COPIED, len(text))
    return size > 1 and any(
        _within(words[i : i + size], text) for i in range(len(words) - size + 1)
    )


__all__ = ["known_phrases", "sendable"]
