"""从逐页文字里认出论文的骨架：哪几页讲方法、实验、局限，哪里开始是参考文献和附录。"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final, Literal

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping

Kind = Literal[
    "opening", "related", "method", "results", "closing", "references", "appendix"
]

#: 编号独占一行时，标题在下一行
_LONE_NUMBER: Final = re.compile(
    r"(?m)^[ ]*(\d{1,2}(?:\.\d{1,2})*\.?|[A-Z](?:\.\d{1,2})*\.?)[ ]*\n+[ ]*(?=[A-Z][a-z])"
)
#: 小型大写字母提取出来首字母是分开的：「R EFERENCES」
_SMALL_CAPS: Final = re.compile(r"\b([A-Z]) (?=[A-Z]{2})")
_NUMBERED: Final = re.compile(
    r"^\s{0,12}(\d{1,2}(?:\.\d{1,2}){0,2}|[IVX]{1,4}(?=\.)|[A-Z](?:\.\d{1,2}){0,2})\.?"
    r"\s+([A-Z][^\n]{2,70})$"
)
_BARE: Final = re.compile(
    r"^\s*(abstract|introduction|related works?|background|methods?|methodology"
    r"|experiments?|evaluation|results|discussions?|limitations?|conclusions?"
    r"|references|bibliography|appendix|appendices)"
    r"((?: and [a-z ]{4,24})?)\s*[.:]?\s*$",
    re.IGNORECASE,
)
_WORDS: Final[tuple[tuple[Kind, re.Pattern[str]], ...]] = tuple(
    (kind, re.compile(words, re.IGNORECASE))
    for kind, words in (
        ("references", r"^(references|bibliography)\b"),
        ("closing", r"limitation|discussion|conclusion|future work|broader impact"),
        ("related", r"related work|background|preliminar|prior work"),
        ("opening", r"introduction|abstract|motivation"),
        ("results", r"experiment|evaluation|result|ablation|benchmark|empirical"),
        ("appendix", r"^appendi|supplement"),
        ("method", r"method|approach|architecture|framework|algorithm|our |design"),
    )
)
_CAPTION: Final = re.compile(
    r"(?m)^\s*(Table|Figure|Fig\.)\s*([A-Z]?\.?\d{1,2})\s*[:.|]", re.IGNORECASE
)
#: 单位编号混在一行里：「1 Google, 2 Boston University」
_AFFILIATION: Final = re.compile(r",\s*\d\s")
#: 附录或小节的字母编号；I、V、X 是罗马数字
_LETTER: Final = re.compile(r"[A-HJ-UWYZ]")
_MOST_WORDS: Final = 9
#: 一页有这么多标题就是目录
_CONTENTS: Final = 12
#: 页眉至多这么长；标题之前的字比这多，才算还有上一部分的正文
_HEADER: Final = 120


@dataclass(frozen=True, slots=True)
class Outline:
    """每一页涉及的部分，以及页上有图注、表题的图表（如 ``表 2``）。"""

    kinds: Mapping[int, frozenset[Kind]]
    exhibits: Mapping[int, tuple[str, ...]]

    def pages(self, *wanted: Kind) -> list[int]:
        """涉及这些部分的页，按页序。"""
        return [page for page, kinds in self.kinds.items() if kinds & {*wanted}]


def outline(pages: Mapping[int, str]) -> Outline:
    """逐页认标题；认不出的一律沿用上一页所在的部分。"""
    passed: list[Kind] = ["opening"]
    kinds: dict[int, frozenset[Kind]] = {}
    exhibits: dict[int, tuple[str, ...]] = {}
    for number, text in pages.items():
        found = [*_headings(text)]
        if len(found) >= _CONTENTS:
            found = []
        carried = not found or found[0][0] > _HEADER
        here = {passed[-1]} if carried else set()
        for _, mark, title in found:
            passed.append(_kind(mark, title, passed[-1]))
            here.add(passed[-1])
        kinds[number] = frozenset(here)
        exhibits[number] = _exhibits(text)
    return Outline(kinds, exhibits)


def _headings(text: str) -> Iterator[tuple[int, str, str]]:
    """一页里的标题：``(前面有多少字, 编号, 题目)``，没有编号的只认常见的几种。"""
    text = _SMALL_CAPS.sub(r"\1", _LONE_NUMBER.sub(r"\1 ", text))
    before = 0
    for line in text.split("\n"):
        above, before = before, before + len(line.strip())
        if bare := _BARE.match(line):
            yield above, "", bare[1] + bare[2]
            continue
        found = _NUMBERED.match(line.rstrip())
        if found is None:
            continue
        title = found[2].strip()
        plain = title.replace(" ", "").replace("-", "")
        if (
            len(title.split()) <= _MOST_WORDS
            and not title.endswith((".", ",", ";", ":"))
            and "  " not in title
            and not _AFFILIATION.search(title)
            and sum(map(str.isalpha, plain)) >= 0.75 * len(plain)
        ):
            yield above, found[1], title


def _kind(mark: str, title: str, current: Kind) -> Kind:
    """遇到这个标题之后，正文属于哪一部分。"""
    named = next((kind for kind, words in _WORDS if words.search(title)), None)
    if named in {"closing", "references"}:
        return named
    after = current in {"closing", "references", "appendix"}
    if named == "appendix" or (after and mark[:1].isalpha()):
        return "appendix"
    # 小节沿用所在大节：实验一节里也会有「训练方法」。字母编号的小节同理。
    if after or "." in mark or _LETTER.fullmatch(mark):
        return current
    if named:
        return named
    # 作者常用方法的名字作大节标题，它们排在引言与实验之间。
    return "method" if current in {"opening", "related"} else current


def _exhibits(text: str) -> tuple[str, ...]:
    names = {
        f"{'表' if word.lower() == 'table' else '图'} {number}": None
        for word, number in _CAPTION.findall(text)
    }
    return tuple(names)


__all__ = ["Kind", "Outline", "outline"]
