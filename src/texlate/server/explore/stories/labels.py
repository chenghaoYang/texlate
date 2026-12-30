"""表里的行名写成读者看得懂的：规模带上量词，方法名去掉编号、脚注和「(Ours)」。"""

from __future__ import annotations

import math
import re
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import tight
from texlate.server.explore.numerals import numerals
from texlate.server.explore.stories.naming import OURS

if TYPE_CHECKING:
    from texlate.server.explore.numerals import Numeral
    from texlate.server.explore.stories.series import Series
    from texlate.server.explore.tables import Entry

_HAN = re.compile(r"[一-鿿]")
#: 「a. 」这样的编号，和末尾的脚注记号
_LISTED = re.compile(r"^[a-z]\.\s+")
_FOOTNOTE = re.compile(r"\s*(?:\^\S+|[*∗†‡§¶]+)$")
#: 名字已经写着，「(Ours)」「Ours: 」只是多说一遍；单独的「Ours」换成方法名，后面可以跟着
#: 变体；「Alpha (our reproduction)」说的不是论文自己的方法，照原样写
_OWNED = re.compile(r"(?<=\S) ?\(ours?\)|^ours ?: ?(?=\S)", re.IGNORECASE)
_ALONE = re.compile(rf"^\(?(?:{OURS.pattern})\)?", re.IGNORECASE)
#: 「CO_2」印出来没有下划线
_LOWERED = re.compile(r"(?<=[^\W\d_])_(?=\d)")
_THIS: Final = "本文"
_WAN, _YI = 10_000, 100_000_000
#: 论点里紧跟在数量后面的量词
_COUNTED: Final = r"\s?(行|条|个|帧|步|轮|层|张|篇|人|次|项|位|词元|token)"
#: 单字母的记号当表头，写成「B=24」
_SYMBOL = re.compile(r"[A-Za-z](?:_\w)?")


def labels_of(series: Series, claim: str, name: str) -> list[str]:
    """各项的名字；规模说不清数的是什么时为空。

    ``claim`` 是讲这组数的论点，``name`` 是论文给自己的方法起的名字，没有时为空。
    """
    if series.scale:
        return _sizes(series, claim)
    return [readable_name(label, name) for label in series.labels]


def readable_name(entry: Entry, name: str) -> str:
    """一个方法或条件的名字，有中文的用中文。"""
    text = " ".join((entry.zh if _HAN.search(entry.zh) else entry.text).split())
    text = _OWNED.sub("", _FOOTNOTE.sub("", _LISTED.sub("", text)))
    text = _ALONE.sub(lambda _: name or _THIS, text, count=1)
    return tight(_LOWERED.sub("", text))


def _sizes(series: Series, claim: str) -> list[str]:
    """「10,000」写成「1万行」：量词照论点的说法；论点没说的，用表里自己的写法。"""
    texts = [label.text for label in series.labels]
    sizes = [numerals(text)[-1] for text in texts]
    said = (
        re.search(re.escape(each.text) + _COUNTED, claim)
        for each in numerals(claim)
        if any(math.isclose(each.full, size.full) for size in sizes)
    )
    if found := next(filter(None, said), None):
        return [f"{_amount(size)}{found[1]}" for size in sizes]
    if any(size.text != text for size, text in zip(sizes, texts, strict=True)):
        return [readable_name(label, "") for label in series.labels]
    if _SYMBOL.fullmatch(series.over):
        return [f"{series.over}={text}" for text in texts]
    return []


def _amount(size: Numeral) -> str:
    """整万、整亿的写成中文的说法，其余照原样。"""
    for unit, shown in ((_YI, "亿"), (_WAN, "万")):
        if not size.kind and size.value >= unit and size.value % (unit / 10) == 0:
            return f"{size.value / unit:g}{shown}"
    return size.text


__all__ = ["labels_of", "readable_name"]
