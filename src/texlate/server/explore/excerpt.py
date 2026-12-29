"""从论文题目和精读里取出短而完整的话，供画像、理由与今日刊使用。"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Literal

if TYPE_CHECKING:
    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.schemas.explore import PaperCard

_CJK = re.compile(r"[⺀-鿿豈-﫿︰-﹏＀-￯]")
#: 题目冒号前通常是方法名；再长就是一句话而不是名字了
_NAME = 28
#: 半句话的边界
_CLAUSE = re.compile(r"[。；;！？?]|：(?!\d)|\.(?=\s|$)")
#: 精读对论文的推断都带着这些保留说法；没有的是陈述，不能改成问句
_OPEN = re.compile(
    r"可能|未必|能否|是否|仍未知|待验证|尚不能|还需|might|may |whether|unclear|likely",
    re.IGNORECASE,
)
_QUESTION = 90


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
    return cut.rstrip(" ，、,:：-—") + "…"


def short_title(card: PaperCard, lang: Literal["zh", "en"], limit: float = 12) -> str:
    """论文的简称：有方法名用方法名，否则用界面语言的题目截短。"""
    head = re.split(r"[:：?？]\s", card.title + " ", maxsplit=1)[0].strip()
    if head != card.title and len(head) <= _NAME and width(head) <= max(limit, 8):
        return head
    title = card.title_zh if lang == "zh" and card.title_zh else card.title
    named = re.split(r"[:：]", title, maxsplit=1)[0].strip()
    return clip(named if width(named) >= 4 else title, limit)  # noqa: PLR2004 -- 太短的开头说明不了是哪篇


def first_clause(text: str) -> str:
    """第一个意思完整的分句，不含句末标点。"""
    match = _CLAUSE.search(text)
    return (text[: match.start()] if match else text).strip()


def open_question(paper: LibraryPaper, lang: Literal["zh", "en"]) -> str:
    """精读里还没有定论的推断，写成一个可以继续追的问题；没有则为空。"""
    claim = first_clause(paper.insight.insight) if paper.insight else ""
    if not claim or len(claim) > _QUESTION or not _OPEN.search(claim):
        return ""
    name = short_title(paper.card, lang)
    if lang == "en":
        return f"{name}: {claim}. Does that hold up?"
    return f"《{name}》：{claim}，是这样吗？"


__all__ = ["clip", "first_clause", "open_question", "short_title", "width"]
