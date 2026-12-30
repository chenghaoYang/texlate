"""给没有编号的参考文献认领 arXiv 论文。

文献条目常常只写会议名，而没有编号就取不到摘要，也没法点开来读。依次试三种办法：
缓存里有同题的名片，按标题查，按方法名加第一作者查发表后改过题目的。后两种会把题目发给
arXiv，调用方只交来已经公开的论文列出的文献。
"""

from __future__ import annotations

import re
from itertools import batched
from typing import TYPE_CHECKING

from texlate.server.explore.cache import DAY
from texlate.server.explore.sources import FIELDS, plain
from texlate.server.explore.text import tokens
from texlate.server.library_index import title_key

if TYPE_CHECKING:
    from collections.abc import Iterable

    from texlate.server.explore.cache import Cache
    from texlate.server.explore.references import Reference
    from texlate.server.explore.sources import Sources
    from texlate.server.schemas.explore import PaperCard

#: 查不到的隔这么久再问一次
_ABSENT = 30 * DAY
#: 一次请求并列多少篇，受网址长度限制
_TOGETHER = 10
#: 冒号后面有这么多词就只查后半：前面的方法名常带公式，按字面查不到
_ENOUGH_WORDS = 5
#: 改过题目的，年份最多差一年，新题目与摘要里至少还有两个原来的词
_YEARS, _WORDS = 1, 2


def claimed(cache: Cache, title: str) -> str:
    """这个标题认领到的 arXiv 编号；没查过或查不到为空。"""
    return cache.get("title", title_key(title)) or ""


def titles_of(cache: Cache, arxiv_id: str) -> list[str]:
    """认领到这个编号的各种题目，都是标题键。"""
    return [key for key, found in cache.items("title") if found == arxiv_id]


async def claim(sources: Sources, refs: Iterable[Reference], *, limit: int) -> None:
    """认领没有编号的文献，结果由 ``claimed`` 读出。

    每次至多联网查 ``limit`` 条，其余留到下次，论文库再大也只是多分几天。
    """
    cache = sources.cache
    unknown = {
        title_key(ref.title): ref
        for ref in refs
        if not ref.arxiv_id
        and not claimed(cache, ref.title)
        and cache.get("title", title_key(ref.title), _ABSENT) is None
    }
    if not unknown:
        return
    local = {title_key(card["title"]): aid for aid, card in cache.items("card")}
    for key in unknown.keys() & local.keys():
        cache.put("title", key, local[key])
        del unknown[key]
    for batch in batched(list(unknown.items())[:limit], _TOGETHER):
        query = " OR ".join(f'ti:"{_needle(ref.title)}"' for _, ref in batch)
        found = await sources.query(query, limit=60)
        if found is None:
            return
        hits = {title_key(card.title): card.arxiv_id for card in found}
        left = [(key, ref) for key, ref in batch if key not in hits]
        hits |= await _renamed(sources, left)
        for key, _ in batch:
            cache.put("title", key, hits.get(key, ""))


async def _renamed(
    sources: Sources, refs: list[tuple[str, Reference]]
) -> dict[str, str]:
    """发表后改过题目的：方法名和第一作者没变，年份与用词也对得上。"""
    named = [(key, ref, *who) for key, ref in refs if (who := _name_and_author(ref))]
    if not named:
        return {}
    pairs = " OR ".join(
        f'(abs:"{name}" AND au:"{author}")' for *_, name, author in named
    )
    found = await sources.query(f"({pairs}) AND {FIELDS}", limit=60) or []
    out: dict[str, str] = {}
    for key, ref, name, author in named:
        words = set(tokens(ref.title)) - set(tokens(name))
        ranked = sorted(
            (abs(int(card.published[:4]) - ref.year), -common, card.arxiv_id)
            for card in found
            if ref.year and _by(card, author) and _mentions(card, name)
            if (common := len(words & set(tokens(f"{card.title} {card.abstract}"))))
            >= _WORDS
        )
        if ranked and ranked[0][0] <= _YEARS:
            out[key] = ranked[0][2]
    return out


def _needle(title: str) -> str:
    """标题里最适合按字面查的一段。"""
    tail = plain(title.partition(":")[2])
    return tail if tail.count(" ") + 1 >= _ENOUGH_WORDS else plain(title)


def _name_and_author(ref: Reference) -> tuple[str, str] | None:
    """「方法名：说明」式标题里的方法名，和第一作者的姓。"""
    name, colon, _ = ref.title.partition(":")
    author = ref.authors.split()[-1:]
    usable = re.fullmatch(r"[A-Za-z][\w.+-]{2,}", name) and author and ref.year
    return (name, author[0]) if colon and usable and author[0].isalpha() else None


def _by(card: PaperCard, author: str) -> bool:
    first = card.authors[0].split()[-1] if card.authors else ""
    return first.lower() == author.lower()


def _mentions(card: PaperCard, name: str) -> bool:
    text = f"{card.title} {card.abstract}"
    return re.search(rf"\b{re.escape(name)}\b", text, re.IGNORECASE) is not None


__all__ = ["claim", "claimed", "titles_of"]
