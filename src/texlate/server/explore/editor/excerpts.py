"""把一页原文切成一条条能单独引用的话：正文一句一条，表格一行一条。

助手按编号引用，不必自己抄。每一条都是那一页上连续的原文，切好后再逐条在原文里找一遍，
找不到的不给；图里零散的字、公式的碎片也不给。
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final, Literal

from texlate.server.evidence import TABLES
from texlate.server.explore.widening import is_row

if TYPE_CHECKING:
    from collections.abc import Collection, Iterator, Mapping

    from texlate.server.evidence import Pages

    _Kind = Literal["", "row", "header", "title", "digits", "words"]

#: 表格的格子之间至少空两格；表头至少三格，两格的多半是排版
_GAP: Final = re.compile(r"\s{2,}")
_CELLS: Final = 3
#: 句末：后面空一格，再接大写字母、引号或括号；常见缩写和人名的缩写不算
_STOP: Final = re.compile(
    r"(?<!\bal\.)(?<!\be\.g\.)(?<!\bi\.e\.)(?<!\bvs\.)(?<!\bcf\.)(?<!\bFig\.)"
    r"(?<!\bFigs\.)(?<!\bSec\.)(?<!\bEq\.)(?<!\bEqs\.)(?<!\bTab\.)(?<!\bApp\.)"
    r"(?<!\bNo\.)(?<!\bapprox\.)(?<!\b[A-Z]\.)(?<=[.!?])[”\")]*\s+(?=[A-Z“\"(\[•])"
)
#: 小节标题独占一行；图注、表题和列表各自另起一段
_HEADING: Final = re.compile(
    r"^(?:\d{1,2}(?:\.\d{1,2}){0,3}\.?|[A-Z](?:\.\d{1,2}){1,3}\.?)\s+[A-Z][^.]{2,70}$"
)
_OPENS: Final = re.compile(r"^(?:Table|Figure|Fig\.|Algorithm)\s*[A-Z]?\d|^[•●▪]")
#: 断在行末的词：前后都是字母，后一半小写
_BROKEN: Final = re.compile(r"([A-Za-z]+)-\s([a-z]+)")
_SPELLING: Final = re.compile(r"[a-z]+(?:-[a-z]+)*")
_PLAIN: Final = re.compile(r"\b[A-Za-z][a-z]{4,}\b")
_WORD: Final = re.compile(r"[^\W\d_]{2,}")
#: 一条至少有这么多个词、至多这么多个字符；更长的多半是没有句号的公式或名单
_FEWEST, _LONGEST = 5, 700
#: 一段文字平均每行不到这么多字，是图里的标签，不是正文
_NARROW: Final = 28


@dataclass(frozen=True, slots=True)
class Excerpt:
    """一条原文；``lead`` 是它上面的小节标题或表头，只帮着看懂，不能引用。"""

    page: int
    text: str
    lead: str = ""


def cut(pages: Pages, chosen: Collection[int]) -> list[Excerpt]:
    """选中的几页切成的各条，按先后排。"""
    hyphened = _hyphened(pages)
    return [
        each
        for page in sorted(chosen)
        for each in _page(page, pages.pages[page], hyphened)
        if pages.locate(each.text, page) == page
    ]


def _hyphened(pages: Pages) -> dict[str, str]:
    """这篇论文里多半带连字符写的词，如 ``selfattention`` 写作 ``self-attention``。"""
    seen = Counter(
        word
        for text in pages.pages.values()
        for word in _SPELLING.findall(text.lower())
    )
    joined = ((word.replace("-", ""), word) for word in seen if "-" in word)
    return {plain: word for plain, word in joined if seen[word] >= seen[plain]}


def _page(page: int, text: str, hyphened: Mapping[str, str]) -> Iterator[Excerpt]:
    body, _, rows = text.partition(TABLES)
    lead = ""
    for part in (*_parts(body), *_parts(rows)):
        if isinstance(part, _Lead):
            lead = part.text
            continue
        for said in part.split():
            whole = _mended(said, hyphened)
            if len(whole) <= _LONGEST and len(_WORD.findall(whole)) >= part.fewest:
                yield Excerpt(page, whole, lead)
                lead = ""


@dataclass(frozen=True, slots=True)
class _Lead:
    """小节标题或表头。"""

    text: str


@dataclass(frozen=True, slots=True)
class _Row:
    """表格的一行；行名可能只有一个词。"""

    text: str
    fewest: int = 1

    def split(self) -> list[str]:
        return [self.text]


@dataclass(frozen=True, slots=True)
class _Paragraph:
    """一段正文的各行。"""

    lines: list[str]
    fewest: int = _FEWEST

    def split(self) -> list[str]:
        """逐句断开；一行没有几个字的是图里的标签，不要。"""
        if sum(map(len, self.lines)) < _NARROW * len(self.lines):
            return []
        whole = " ".join(" ".join(self.lines).split())
        return [part.strip() for part in _STOP.split(whole)]


def _parts(text: str) -> Iterator[_Lead | _Row | _Paragraph]:
    """一页里的标题、表格行和段落。"""
    lines: list[str] = []
    header = ""
    for line in (*text.splitlines(), ""):
        kind, plain = _read(line)
        if lines and (kind not in {"words", "digits"} or _OPENS.match(plain)):
            yield _Paragraph(lines)
            lines = []
        match kind:
            case "row":
                if header:
                    yield _Lead(header)
                yield _Row(plain)
            case "title":
                yield _Lead(plain)
            case "words":
                lines.append(plain)
        header = plain if kind == "header" else ""


def _read(line: str) -> tuple[_Kind, str]:
    """这一行是什么，以及收拾过空格的文字；格子之间留两个空格。"""
    cells = [cell for cell in _GAP.split(line.strip()) if cell]
    plain = "  ".join(cells)
    if is_row(line):
        return ("row" if len(cells) > 1 else "digits"), plain
    if len(cells) >= _CELLS:
        return "header", plain
    if _HEADING.match(plain):
        return "title", plain
    return ("words" if plain else ""), plain


def _mended(text: str, hyphened: Mapping[str, str]) -> str:
    """接上断在行末的词，再补回丢了的连字符：看这篇论文别处怎么写。"""

    def spelled(found: re.Match[str]) -> str:
        word = found[0]
        return word[0] + hyphened.get(word.lower(), word)[1:]

    return _PLAIN.sub(spelled, _BROKEN.sub(r"\1\2", text))


__all__ = ["Excerpt", "cut"]
