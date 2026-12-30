"""正文里的角标：把资料编号换成 ``[1]``、认出每个角标管着哪半句、理好查无原文的。

``[1]`` 指同一块 ``cites`` 里的第一处出处。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final

from texlate.server.schemas.blocks import MAX_CITES, CalloutBlock, ProseBlock

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator

    from texlate.server.schemas.blocks import Cite

#: 用角标带出处的两种块
MARKED: Final = (ProseBlock, CalloutBlock)
type Marked = ProseBlock | CalloutBlock

ID: Final = re.compile(r"E\d+")
#: 一处或并列几处编号，方括号有时写成全角的
_LIST: Final = r"[\[【]\s*E\d+(?:\s*[,，、;；/和-]\s*E\d+)*\s*[\]】]"
IDS: Final = re.compile(rf"\s?{_LIST}")
_MARK: Final = re.compile(r"\s?\[(\d{1,2})\]")
#: 写到句号后面的角标，读起来像是下一句的
_LATE: Final = re.compile(rf"([。！？；，、.!?;,]+)((?: ?(?:{_LIST}|\[\d{{1,2}}\]))+)")
#: 半句话到角标或句末为止
_STOP: Final = re.compile(r"(?:\s?\[\d{1,2}\])+|[。！？；;\n]|[.!?](?=\s|$)|$")


@dataclass(frozen=True, slots=True)
class Clause:
    """半句话和紧跟着它的角标；``end`` 是再添角标时该写的位置。"""

    text: str
    marks: tuple[int, ...]
    end: int


def clauses(text: str) -> Iterator[Clause]:
    """逐个半句。"""
    start = 0
    for stop in _STOP.finditer(text):
        said = text[start : stop.start()].strip()
        marks = tuple(map(int, _MARK.findall(stop[0])))
        if said:
            yield Clause(said, marks, stop.end() if marks else stop.start())
        start = stop.end()


def unmarked(text: str) -> str:
    """去掉全部角标的正文。"""
    return _MARK.sub("", text).strip()


def number_marks(
    record: dict[str, Any], cited: Callable[[str], Cite]
) -> dict[str, Any]:
    """角标一律写在句号前；``[E3]`` 改成 ``[1]``，并按先后列出 ``cited`` 给出的原文。"""
    text = record.get("text")
    if not isinstance(text, str):
        return record
    order: dict[str, int] = {}

    def renumber(mark: re.Match[str]) -> str:
        names = ID.findall(mark[0])
        for name in names:
            if len(order) < MAX_CITES:
                order.setdefault(name, len(order) + 1)
        numbers = dict.fromkeys(order.get(name) for name in names)
        return "".join(f"[{number}]" for number in numbers if number)

    text = IDS.sub(renumber, _LATE.sub(r"\2\1", text))
    cites = {"cites": [cited(name) for name in order]} if order else {}
    return record | {"text": text} | cites


def keep_cites(block: Marked, good: Callable[[Cite, bool], bool]) -> None:
    """只留下 ``good`` 认可的出处，角标改到新的序号，指向空处的角标去掉。

    ``good`` 收到一处出处，和正文里有没有角标指着它。
    """
    used = {int(number) for number in _MARK.findall(block.text)}
    kept = [
        number
        for number, cite in enumerate(block.cites, 1)
        if good(cite, number in used)
    ]
    order = {number: place for place, number in enumerate(kept, 1)}

    def renumber(mark: re.Match[str]) -> str:
        number = order.get(int(mark[1]))
        return f"[{number}]" if number else ""

    block.text = _MARK.sub(renumber, block.text).strip()
    block.cites = [block.cites[number - 1] for number in kept]


__all__ = [
    "ID",
    "IDS",
    "MARKED",
    "Clause",
    "Marked",
    "clauses",
    "keep_cites",
    "number_marks",
    "unmarked",
]
