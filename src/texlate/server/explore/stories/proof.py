"""落稿前的核对：每处引文都要在原文 PDF 里逐字找到，数也要写在引文里。

找不到的出处去掉；一则故事的出处全丢了，或引作主角的那句原话对不上，就不用它。
"""

from __future__ import annotations

import asyncio
from dataclasses import replace
from typing import TYPE_CHECKING

from texlate.server.evidence import Pages, squash
from texlate.server.explore.blockio import Sources, read_block
from texlate.server.schemas.blocks import QuoteBlock, iter_cites

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.originals import Originals
    from texlate.server.explore.stories.desk import Draft
    from texlate.server.schemas.blocks import Block, Cite

#: 引文截短后至少还剩这么多个词、这么多个字符，才认得出是哪一句
_WORDS, _CHARS = 5, 24


async def read_originals(
    originals: Originals, corpus: Corpus, keys: Iterable[str]
) -> dict[str, Pages]:
    """这几篇里库内论文的分页原文；读不出来的给空的。"""
    papers = [corpus.papers[key] for key in sorted(corpus.papers.keys() & set(keys))]
    found = await asyncio.gather(*(originals.pages(paper) for paper in papers))
    return {
        paper.key: pages or Pages({})
        for paper, pages in zip(papers, found, strict=True)
    }


def proven(draft: Draft, originals: Mapping[str, Pages]) -> Draft | None:
    """核对过的同一则故事；站不住时为空。"""
    before = [block.model_copy(deep=True) for block in draft.blocks]
    for cite in iter_cites(before):
        _trim(cite, originals)
    sources = Sources(papers=originals, known=draft.papers)
    blocks = [found for block in before if (found := _checked(block, sources))]
    lost = any(isinstance(b, QuoteBlock) for b in before) and not any(
        isinstance(b, QuoteBlock) for b in blocks
    )
    if not blocks or lost or (iter_cites(before) and not iter_cites(blocks)):
        return None
    return replace(draft, blocks=blocks)


def _checked(block: Block, sources: Sources) -> Block | None:
    found = read_block(block.model_dump(), sources)
    # 整句里的角标和公式在 PDF 里写法不同，只核对得了其中一段；那一段对上了，
    # 整句就还照译本里的原文显示。
    if (
        isinstance(block, QuoteBlock)
        and isinstance(found, QuoteBlock)
        and squash(found.cite.quote) in squash(block.text)
    ):
        found.text = block.text
    return found


def _trim(cite: Cite, originals: Mapping[str, Pages]) -> None:
    """整段对不上时，截成其中对得上的最长一截：公式、断行处常有一两个字符不同。"""
    pages = originals.get(cite.paper)
    if pages is None or pages.locate(cite.quote, cite.page):
        return
    words = cite.quote.split()
    for size in range(len(words) - 1, _WORDS - 1, -1):
        for start in range(len(words) - size + 1):
            part = " ".join(words[start : start + size])
            if len(part) >= _CHARS and pages.locate(part, cite.page):
                cite.quote = part
                return


__all__ = ["proven", "read_originals"]
