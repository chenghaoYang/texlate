"""引文的上下文：译本里引文所在的那一段，前后文与这几句的译文。

引文照抄自 PDF 页面，译本来自 LaTeX 源码：引用编号在译本里没有，公式和行末断词的写法也
不一样，所以按词比，中间容许差几处。同样的话全文不止一处时，取引文那一页上的。
"""

from __future__ import annotations

import re
import unicodedata
from difflib import SequenceMatcher
from operator import attrgetter, itemgetter
from typing import TYPE_CHECKING, Any, Final, NamedTuple

from texlate.compile.align.sent_split import sentence_groups
from texlate.core.sent_split import PROSE_KINDS
from texlate.server.explore.excerpt import tight
from texlate.server.explore.passages import read_chunks, readable
from texlate.server.schemas.passage import PassageContext

if TYPE_CHECKING:
    from collections.abc import Collection, Mapping, Sequence

    from texlate.server.explore.passages import Translation

#: 汉字各算一个词
_WORD: Final = re.compile(r"[一-鿿]|[^\W_一-鿿]+")
#: 行末断开的词
_BROKEN: Final = re.compile(r"(\w+)-\s*\n\s*(\w+)")
#: 对上的词占两边合计的这么多才算同一处；至少对上五个词，引文更短时要全对上
_ALIKE: Final = 0.7
_FEWEST: Final = 5


class _Hit(NamedTuple):
    """引文在一段文字里从哪到哪，有多像。"""

    start: int
    end: int
    likeness: float


def context_of(
    translation: Translation, quote: str, page: int
) -> PassageContext | None:
    """引文前后的文字与它那几句的译文；译本里没有这句，或引的是表格里的一行时为空。"""
    wanted = _words(_BROKEN.sub(r"\1\2", quote))
    found = []
    for chunk in read_chunks(translation):
        if chunk["kind"] not in PROSE_KINDS:
            continue
        if hit := _match(wanted, readable(chunk.get("en"), chunk.get("ph") or {})):
            # 段落记的是开头那一页，引文可能已经翻到下一页；差不多一样像的取最近的
            away = abs(chunk["page"] - page) if chunk["page"] else 1
            found.append(((away <= 1, round(hit.likeness, 1), -away), chunk))
    return _around(max(found, key=itemgetter(0))[1], quote, wanted) if found else None


def _around(
    chunk: Mapping[str, Any], quote: str, wanted: Sequence[str]
) -> PassageContext | None:
    marks, en, zh = chunk.get("ph") or {}, chunk.get("en") or "", chunk.get("zh") or ""
    pairs = [
        (readable(en[a:b], marks), readable(zh[c:d], marks))
        for (a, b), (c, d) in sentence_groups(en, zh, chunk["kind"])
    ]
    text = " ".join(sentence for sentence, _ in pairs)
    hit = _match(wanted, text)
    if hit is None:
        return None
    at, said = 0, []
    for sentence, translated in pairs:
        if at < hit.end and at + len(sentence) > hit.start and translated != sentence:
            said.append(translated)
        at += len(sentence) + 1
    quote = _mended(quote, {*_words(text)})
    first, *_, last = [*_WORD.finditer(quote)] * 2
    return PassageContext(
        # 引文自己带着的括号、句号和百分号，前后文里不再写一遍
        before=text[: hit.start].rstrip(quote[: first.start()].strip()),
        quote=quote,
        after=text[hit.end :].lstrip(quote[last.end() :].strip()),
        translation=tight(" ".join(said)),
    )


def _words(text: str) -> list[str]:
    return [_plain(word[0]) for word in _WORD.finditer(text)]


def _plain(word: str) -> str:
    """公式里的斜体字母与普通字母算同一个。"""
    return unicodedata.normalize("NFKC", word).lower()


def _match(wanted: Sequence[str], text: str) -> _Hit | None:
    """这几个词在一段文字里的位置：以连着对上最多的一处为准，附近对上的也算。"""
    words = [*_WORD.finditer(text)]
    matcher = SequenceMatcher(None, wanted, _words(text), autojunk=False)
    blocks = [block for block in matcher.get_matching_blocks() if block.size]
    if not blocks:
        return None
    core = max(blocks, key=attrgetter("size"))
    slack = len(wanted) // 3 + 6
    near = [b for b in blocks if abs(b.b - b.a - core.b + core.a) <= slack]
    first, last = near[0].b, near[-1].b + near[-1].size
    same = sum(block.size for block in near)
    likeness = 2 * same / (len(wanted) + last - first)
    if same < min(_FEWEST, len(wanted)) or likeness < _ALIKE:
        return None
    return _Hit(words[first].start(), words[last - 1].end(), likeness)


def _mended(quote: str, known: Collection[str]) -> str:
    """引文排成一行。行末断开的词，译本里连着写就接上，本来带连字符的留着。"""

    def join(cut: re.Match[str]) -> str:
        whole = cut[1] + cut[2]
        return whole if _plain(whole) in known else f"{cut[1]}-{cut[2]}"

    return " ".join(_BROKEN.sub(join, quote).split())


__all__ = ["context_of"]
