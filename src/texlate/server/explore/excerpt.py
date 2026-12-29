"""从论文题目和精读里取出短而完整的话，供画像、理由与今日刊使用。"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Literal

if TYPE_CHECKING:
    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.schemas.explore import PaperCard

_CJK = re.compile(r"[⺀-鿿豈-﫿︰-﹏＀-￯]")
#: 题目冒号前两个词以内多半是方法名，保留原文；再长就是一句话，可以用译文
_NAME_WORDS = 2
#: 截断后不该留在末尾的虚词
_DANGLING = re.compile(
    r"(?:\s(?:an?|the|in|of|for|to|and|or|with|on|by|from|as|is|are|at|via|not|its)"
    r"|[的与和及对在是把被让从为])+$",
    re.IGNORECASE,
)
#: 中文没有词界，截断处往前一两个字就是连接词时，退到连接词为止
_JOINT = re.compile(r"[与和及并、，]\S{0,2}$")
#: 半句话的边界
_CLAUSE = re.compile(r"[。；;！？?]|：(?!\d)|\.(?=\s|$)")
#: 精读对论文的推断都带着这些保留说法；没有的是陈述，不能改成问句
_OPEN = re.compile(
    r"可能|未必|能否|是否|仍未知|待验证|尚不能|还需|might|may |whether|unclear|likely",
    re.IGNORECASE,
)
_QUESTION = 90
#: 比这更短的半截题目说明不了是哪篇
_TELLING = 4


def width(text: str) -> float:
    """显示宽度，以一个汉字为 1。"""
    return sum(1 if _CJK.match(ch) else 0.5 for ch in text)


def clip(text: str, limit: float) -> str:
    """截到 ``limit`` 个汉字宽，截断处用省略号，英文不从词中间断开。"""
    if width(text) <= limit:
        return text
    room, end = limit - 1, 0
    for ch in text:
        room -= width(ch)
        if room < 0:
            break
        end += 1
    cut = text[:end]
    if text[end : end + 1].isascii() and text[end : end + 1].isalnum():
        cut = re.sub(r"[A-Za-z0-9-]+$", "", cut) or cut
    cut = _JOINT.sub("", cut) if width(cut) > limit / 2 else cut
    return _DANGLING.sub("", cut.rstrip(" ，、,:：-—")) + "…"


def short_title(card: PaperCard, lang: Literal["zh", "en"], limit: float = 12) -> str:
    """论文的简称：有方法名用方法名，否则用界面语言的题目，太长时截短。"""
    head = re.split(r"[:：?？]\s", card.title + " ", maxsplit=1)[0].strip()
    named = head != card.title and head.count(" ") < _NAME_WORDS
    if named and width(head) <= max(limit, 8):
        return head
    title = card.title_zh if lang == "zh" and card.title_zh else card.title
    front = re.split(r"[:：·]", title, maxsplit=1)[0].strip()
    title = front if width(front) >= _TELLING else title
    # 「通过……实现……的高效扇出检索」这类长题目，中心语在最后。
    core = title.rpartition("的")[2]
    if width(title) > limit and _TELLING < width(core) <= limit:
        return core
    return clip(title, limit)


def first_clause(text: str) -> str:
    """第一个意思完整的分句，不含句末标点。"""
    match = _CLAUSE.search(text)
    return (text[: match.start()] if match else text).strip()


def open_question(paper: LibraryPaper, lang: Literal["zh", "en"]) -> str:
    """精读留下的一个可以继续追的问题，没有现成的就用还没定论的推断改写；没有则为空。"""
    if paper.insight is None:
        return ""
    ask = next(iter(paper.insight.questions), "")
    if not ask:
        claim = first_clause(paper.insight.insight)
        if not claim or len(claim) > _QUESTION or not _OPEN.search(claim):
            return ""
        tail = ". Does that hold up?" if lang == "en" else "，是这样吗？"
        ask = claim + tail
    name = short_title(paper.card, lang)
    return f"{name}: {ask}" if lang == "en" else f"《{name}》：{ask}"


__all__ = ["clip", "first_clause", "open_question", "short_title", "width"]
