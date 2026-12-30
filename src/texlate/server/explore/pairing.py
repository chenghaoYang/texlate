"""图表里的数配没配对：柱子写着 Student，引的却是说 Teacher 的那一行、那一句。

数和引文都查得到，只有对象是反的。两个名字都照原文的写法出现，才看得出来；其余的程序判断
不了，所以界面只说这个数印在引文里，不说这句话对。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from typing import TYPE_CHECKING, Final

from texlate.server.explore.numerals import numerals
from texlate.server.explore.stories.sentences import sentences
from texlate.server.explore.widening import is_row
from texlate.server.schemas.blocks import (
    BarsBlock,
    Cite,
    ScatterBlock,
    StatsBlock,
    TableBlock,
)

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator, Sequence

    from texlate.server.schemas.blocks import Block, Said

#: 名字里的词；连字符后面多是型号，两边常写得不一样，拆开来比
_WORD: Final = re.compile(r"[A-Za-z][A-Za-z0-9]+")
_PLURAL: Final = re.compile(r"(?<=[a-z]{3})s$")
#: 当名字用的词：里面有大写字母或数字，或者不在句首却以大写开头
_PROPER: Final = re.compile(r"[A-Za-z]+[A-Z0-9][A-Za-z0-9]*|(?<=\S\s|\S-)[A-Z][a-z]+")
#: 小写也算名字的几种角色，和它们在中文里的写法
_ROLES: Final = {
    "学生": "student",
    "教师": "teacher",
    "老师": "teacher",
    "基线": "baseline",
    "人类": "human",
}
#: 名字到括号、逗号为止，后面的是条件
_HEAD: Final = re.compile(r"[（(，,：:]")
_HAN: Final = re.compile(r"[\u4e00-\u9fff]")
_COMMON: Final = re.compile(r"\b[a-z]+\b")
#: 拿来作比较的那一个：“Relative to Full Image, TF reduces…”说的是别人
_COMPARED: Final = re.compile(
    r"\b(?i:relative to|compared (?:to|with)|than|over|versus|vs\.?|against|unlike)\s+"
    r"(?:the\s+)?(?:[A-Z0-9][\w.+-]*\s?)+"
)
#: 表格一行的行名：到第一个单独的数为止
_ROW_NAME: Final = re.compile(r"(?:(?!\s[^\w\s(\[]*\d).)*")
#: 没写名字，却可能就在说这一项；“our approach (LiteFrame)”已经写明了是谁
_STANDS_IN: Final = re.compile(
    r"\b(?:it|its|we|ours|(?:our|this|the proposed) (?:\w+ )?"
    r"(?:method|model|approach|framework|system|variant)(?!\s*\())\b",
    re.IGNORECASE,
)


@dataclass(frozen=True, slots=True)
class _Item:
    """图表里的一个数：它在各条轴上的名字，和它的出处。"""

    names: tuple[str, ...]
    cite: Cite


def check_pairs(block: Block, around: Callable[[Cite], str]) -> None:
    """写着、说的却像是同一块里另一项的数，就地标成 ``row``。"""
    items = [_Item(names, cite) for names, cite in _labelled(block) if cite.found]
    quoted = _words(*(item.cite.quote for item in items))
    for item in items:
        cite = item.cite
        if is_row(cite.quote):
            astray = _on_anothers_row(item, items)
            wrong = cite.said if astray else []
        else:
            rivals = _rivals(item, items, quoted | _words(around(cite)))
            wrong = [each for each in cite.said if _of_a_rival(each, cite, rivals)]
            astray = bool(wrong)
        for said in wrong:
            said.why = said.why or "row"
        cite.numbers = cite.numbers and not astray


def _labelled(block: Block) -> Iterator[tuple[tuple[str, ...], Cite]]:
    """块里带名字又有出处的数。"""
    named: Iterator[tuple[tuple[str, ...], Cite | None]] = iter(())
    if isinstance(block, BarsBlock):
        named = (((bar.label, bar.group), bar.cite) for bar in block.items)
    elif isinstance(block, StatsBlock):
        named = (((stat.label,), stat.cite) for stat in block.items)
    elif isinstance(block, ScatterBlock):
        named = (((point.label,), point.cite) for point in block.points)
    elif isinstance(block, TableBlock):
        named = (
            ((row.label, column.label), cell.cite)
            for row in block.rows
            for column, cell in zip(block.columns, row.cells, strict=False)
        )
    yield from ((names, cite) for names, cite in named if cite)


# ---------- 引的是表格里的一行 ----------


def _on_anothers_row(item: _Item, items: Sequence[_Item]) -> bool:
    """引的那一行写着别人的名字，自己的名字在别人引的那一行上。"""
    mine, row = _words(*item.names), _words(_row_name(item.cite.quote))
    if mine & _words(item.cite.quote):
        return False
    near = [
        each
        for each in items
        if each.cite.paper == item.cite.paper and is_row(each.cite.quote)
    ]
    return any(row & _words(*each.names) for each in near) and any(
        mine & _words(_row_name(each.cite.quote)) for each in near
    )


def _row_name(quote: str) -> str:
    found = _ROW_NAME.match(quote)
    return found[0] if found else ""


# ---------- 引的是正文里的话 ----------


@dataclass(frozen=True, slots=True)
class _Rivals:
    """一条轴上：这一项的名字，和别的几项的名字里它没有的词。"""

    mine: frozenset[str]
    others: list[frozenset[str]]


def _rivals(item: _Item, items: Sequence[_Item], known: set[str]) -> list[_Rivals]:
    """``known`` 是原文里出现过的词：原文不用这个名字时，说不准哪一句在说它。"""
    found = []
    for axis, name in enumerate(item.names):
        head, mine = _head(name), frozenset(_words(name))
        if head and head <= known:
            names = {each.names[axis] for each in items}
            others = [rest for each in names if (rest := _head(each) - mine)]
            found.append(_Rivals(mine, others))
    return found


def _of_a_rival(said: Said, cite: Cite, rivals: Sequence[_Rivals]) -> bool:
    """写着这个数的每一句，是不是都只写了别的一项的名字。"""
    near = [
        sentence
        for sentence in sentences(cite.quote)
        if said.written in {each.text for each in numerals(sentence)}
    ]
    return bool(near) and all(_names_a_rival(sentence, rivals) for sentence in near)


def _names_a_rival(sentence: str, rivals: Sequence[_Rivals]) -> bool:
    if _STANDS_IN.search(sentence):
        return False
    words, about = _words(sentence), _COMPARED.sub(" ", sentence)
    proper = _words(*_PROPER.findall(about)) | _words(about) & {*_ROLES.values()}
    return any(
        not axis.mine & words and any(other <= proper for other in axis.others)
        for axis in rivals
    )


@lru_cache(maxsize=1024)
def _head(name: str) -> frozenset[str]:
    """名字本身的词，不带后面的条件；条件前面没有英文时取全部。"""
    return frozenset(_named(_HEAD.split(name)[0]) or _named(name))


def _named(text: str) -> set[str]:
    """当名字用的词；中文里夹着的小写英文只是普通名词，“挑 token”不叫 token。"""
    if _HAN.search(text):
        roles = {*_ROLES.values()}
        text = _COMMON.sub(lambda word: word[0] if word[0] in roles else " ", text)
    return _words(text)


def _words(*texts: str) -> set[str]:
    """几段话里的英文词，大小写和单复数不分。"""
    text = " ".join(texts)
    for role, word in _ROLES.items():
        text = text.replace(role, f" {word} ")
    return {_PLURAL.sub("", word.lower()) for word in _WORD.findall(text)}


__all__ = ["check_pairs"]
