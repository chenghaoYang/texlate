"""论文的简称与显示宽度，供画像、理由与今日刊使用。"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Literal

if TYPE_CHECKING:
    from texlate.server.schemas.explore import PaperCard

_CJK = re.compile(r"[⺀-鿿豈-﫿︰-﹏＀-￯]")
_SEAM = re.compile(r"(?<=[A-Za-z0-9])(?=[一-鿿])|(?<=[一-鿿])(?=[A-Za-z0-9])")
#: 题目冒号前两个词以内多半是方法名，保留原文；再长就是一句话，可以用译文
_NAME_WORDS = 2
_REPORT = re.compile(r"\s+technical report$", re.IGNORECASE)
#: 截断后不该留在末尾的虚词
_DANGLING = re.compile(
    r"(?:\s(?:an?|the|in|of|for|to|and|or|with|on|by|from|as|is|are|at|via|not|its)"
    r"|[的与和及对在是把被让从为])+$",
    re.IGNORECASE,
)
#: 中文没有词界，截断处往前一两个字就是连接词时，退到连接词为止
_JOINT = re.compile(r"[与和及并、，]\S{0,2}$")
#: 比这更短的半截题目说明不了是哪篇
_TELLING = 4


def width(text: str) -> float:
    """显示宽度，以一个汉字为 1。"""
    return sum(1 if _CJK.match(ch) else 0.5 for ch in text)


def spaced(text: str) -> str:
    """拼接出来的句子里，中文与西文、数字之间补上空格。"""
    return _SEAM.sub(" ", text)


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


def nickname(title: str) -> str:
    """题目里的名字：冒号前的方法名，或技术报告讲的那个模型；没有起名字的论文为空。"""
    head = re.split(r"[:：?？]\s", title + " ", maxsplit=1)[0].strip()
    head = _REPORT.sub("", head)
    return head if head != title and head.count(" ") < _NAME_WORDS else ""


def short_title(card: PaperCard, lang: Literal["zh", "en"], limit: float = 12) -> str:
    """论文的简称：有方法名用方法名，否则用界面语言的题目，太长时截短。"""
    name = nickname(card.title)
    if name and width(name) <= max(limit, 8):
        return name
    title = card.title_zh if lang == "zh" and card.title_zh else card.title
    front = re.split(r"[:：·]", title, maxsplit=1)[0].strip()
    title = front if width(front) >= _TELLING else title
    # 「通过……实现……的高效扇出检索」这类长题目，中心语在最后。
    core = title.rpartition("的")[2]
    if width(title) > limit and _TELLING < width(core) <= limit:
        return core
    return clip(title, limit)


def titled(name: str, lang: Literal["zh", "en"]) -> str:
    """句子里提到一篇论文时的写法：方法名直接写，题目加书名号。"""
    if name.isascii() and name.count(" ") < _NAME_WORDS:
        return name
    return f"《{name}》" if lang == "zh" else f"“{name}”"


__all__ = ["clip", "nickname", "short_title", "spaced", "titled", "width"]
