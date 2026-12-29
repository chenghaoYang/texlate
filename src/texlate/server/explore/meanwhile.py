"""助手还没出声时给读者看什么：各篇的要点、页上的原话、已经摘到的内容。

有的助手动笔前几十秒不报进展。这些句子本机早就知道，轮流放上来，等的时候也有东西可读。
"""

from __future__ import annotations

import re
from itertools import chain, zip_longest
from typing import TYPE_CHECKING, Final, Literal

from texlate.server.explore.excerpt import clip
from texlate.server.explore.passages import read_passages
from texlate.server.explore.text import tokens

if TYPE_CHECKING:
    from collections.abc import Collection, Iterable, Iterator

    from texlate.server.evidence import Pages
    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.extract import Evidence
    from texlate.server.explore.passages import Passage
    from texlate.server.explore.threads import Reading

    type Lang = Literal["zh", "en"]

_SENTENCE: Final = re.compile(r"(?<=[.!?])\s+(?=[A-Z])|(?<=[。！？])\s*(?=\S)")
#: 译本去掉图表编号以后剩下的空壳，如「（ (b)）」
_HUSK: Final = re.compile(r"\s*[（(]\s*\([a-z]\)\s*[）)]")
#: 太短的多半是小标题或表头
_SHORT: Final = 24
_LINE: Final = 70


def gist(paper: LibraryPaper, lang: Lang) -> str:
    """一篇论文讲什么：中文用精读的要点或已有的概括，英文用摘要第一句。"""
    card = paper.card
    takeaway = paper.insight.takeaway if paper.insight else ""
    if lang == "zh" and (known := takeaway or card.summary or card.abstract):
        return clip(known, _LINE)
    abstract = paper.abstract_original or card.abstract
    return clip(_SENTENCE.split(abstract, maxsplit=1)[0], _LINE)


def glimpses(
    paper: LibraryPaper,
    pages: Pages,
    chosen: Collection[int],
    words: Iterable[str],
    lang: Lang,
) -> list[tuple[int, str]]:
    """要读的这几页上与 ``words`` 有关的句子，每页一句，最相关的在前。

    优先从译本里取，中文界面给译文；没有译本时给 PDF 里的原文。
    """
    wanted = {*tokens("; ".join(words))}
    found: dict[int, tuple[int, str]] = {}
    for page, en, zh in [*_translated(paper)] or _printed(paper, pages, chosen):
        hits = len(wanted.intersection(tokens(en)))
        if page in chosen and hits > found.get(page, (0, ""))[0]:
            shown = zh if lang == "zh" and zh else en
            found[page] = hits, clip(_HUSK.sub("", shown), _LINE)
    ranked = sorted(found.items(), key=lambda item: (-item[1][0], item[0]))
    return [(page, text) for page, (_, text) in ranked]


def _translated(paper: LibraryPaper) -> Iterator[tuple[int, str, str]]:
    """译本里的句子，原文与译文成对。"""
    for passage in read_passages(paper.dual) if paper.dual else ():
        if passage.page is not None and passage.kind != "section_title":
            yield from ((passage.page, en, zh) for en, zh in _pairs(passage))


def _pairs(passage: Passage) -> list[tuple[str, str]]:
    """逐句对上；两边句数不同时，只用译文的第一句代表整段。"""
    en, zh = _SENTENCE.split(passage.en), _SENTENCE.split(passage.zh)
    if len(en) != len(zh):
        return [(passage.en, zh[0])]
    return [(a, b) for a, b in zip(en, zh, strict=True) if len(a) >= _SHORT]


def _printed(
    paper: LibraryPaper, pages: Pages, chosen: Iterable[int]
) -> Iterator[tuple[int, str, str]]:
    """PDF 文字里的句子，跨行的先接起来；粘着页眉的不要。"""
    for page in chosen:
        for sentence in _SENTENCE.split(" ".join(pages.pages[page].split())):
            if len(sentence) >= _SHORT and paper.card.title not in sentence:
                yield page, sentence, ""


def in_turn(readings: Iterable[Reading]) -> list[Evidence]:
    """已经摘到的原文，各篇轮流一条。"""
    rounds = zip_longest(*(reading.quotes for reading in readings))
    return [quote for quote in chain.from_iterable(rounds) if quote and quote.says]


__all__ = ["gist", "glimpses", "in_turn"]
