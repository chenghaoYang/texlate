"""候选论文从哪来：近期的新论文、同行在读的、与库内论文相近的，以及它们引用的文献。

``gather`` 联网收集并只记编号，名片都在来源缓存里；``recall`` 把编号还原成排序要用
的材料，不联网，因此断网时照样能用上一次收集到的结果。
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from hashlib import blake2b
from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel, Field

from texlate.server.explore.alphaxiv import thumbnail
from texlate.server.explore.claims import claim, claimed
from texlate.server.explore.corpus import published_of
from texlate.server.explore.facts import topics_of
from texlate.server.explore.lexicon import TOPICS
from texlate.server.explore.rank import leaning_on
from texlate.server.library_index import title_key
from texlate.server.schemas.explore import PaperCard

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable

    from texlate.server.explore.alphaxiv import Interval, Sort
    from texlate.server.explore.corpus import Corpus, Reference
    from texlate.server.explore.sources import Sources
    from texlate.server.schemas.explore import Theme

    Report = Callable[[str, float], None]

#: 每个方向查这么多篇。六个检索词并列时大致是一周到两周的新论文
_PER_THEME = 200
#: alphaXiv 的两张榜：一周热门与一个月点赞，各取前几页
Board = Literal["hot", "likes"]
_BOARDS: dict[Board, tuple[Sort, Interval]] = {
    "hot": ("Hot", "7 Days"),
    "likes": ("Likes", "30 Days"),
}
_PAGES = 2
#: 每次给多少篇库内论文找相近的；结果缓存一周，大论文库几天之内轮完
_NEIGHBOURS = 12
#: 每次给多少条没有编号的文献按标题认领 arXiv 论文；查过的记着，几天之内轮完
_CLAIMS = 50
#: 需要补全摘要的引用文献，一次请求取完
_LOOKUPS = 90
#: 词表的指纹：改过词表后，先前匹配好的主题作废
_LEXICON = blake2b(
    "\n".join(f"{t.id} {t.pattern.pattern}" for t in TOPICS.values()).encode(),
    digest_size=8,
).hexdigest()


class Pool(BaseModel):
    """``explore/pool.json``：最近一次收集到的 arXiv 编号。"""

    at: float = 0
    fresh: list[str] = Field(default_factory=list)
    heat: dict[Board, list[str]] = Field(default_factory=dict)
    #: 库内论文键到内容相近的论文
    near: dict[str, list[str]] = Field(default_factory=dict)
    #: 各篇命中的主题；匹配词表较慢，收集时算好。词表改过就作废
    topics: dict[str, dict[str, float]] = Field(default_factory=dict)
    lexicon: str = ""


@dataclass(slots=True)
class Material:
    """排序所需的名片与关系。``cards`` 的键是 arXiv 编号，不含已经在库里的。"""

    cards: dict[str, PaperCard] = field(default_factory=dict)
    topics: dict[str, dict[str, float]] = field(default_factory=dict)
    fresh: list[str] = field(default_factory=list)
    heat: dict[Board, list[str]] = field(default_factory=dict)
    near: dict[str, list[str]] = field(default_factory=dict)
    #: 被引文献的编号到它的文献键
    cited: dict[str, str] = field(default_factory=dict)
    #: 候选引用的 arXiv 编号；还没有查过的不在其中
    cites: dict[str, frozenset[str]] = field(default_factory=dict)
    #: 库内论文的作者
    authors: dict[str, list[str]] = field(default_factory=dict)


async def gather(
    corpus: Corpus, themes: list[Theme], sources: Sources, old: Pool, report: Report
) -> Pool:
    """联网收集一轮；哪一步失败都沿用缓存或上一次的结果。"""
    pool = Pool(at=corpus.now, near=dict(old.near))
    pool.topics, pool.lexicon = old.topics, old.lexicon
    report("正在查 arXiv 上的新论文", 0.05)
    wanted = [theme for theme in themes if theme.queries and not theme.muted]
    fresh: dict[str, None] = {}
    for done, theme in enumerate(wanted, start=1):
        found = await sources.search(theme.queries, limit=_PER_THEME)
        fresh.update(dict.fromkeys(card.arxiv_id for card in found))
        report("正在查 arXiv 上的新论文", 0.05 + 0.3 * done / len(wanted))
    pool.fresh = list(fresh) or old.fresh

    report("正在看同行在读什么", 0.4)
    for board, (sort, interval) in _BOARDS.items():
        pages = [
            card.arxiv_id
            for page in range(_PAGES)
            for card in await sources.trending(sort, interval, page)
        ]
        pool.heat[board] = list(dict.fromkeys(pages)) or old.heat.get(board, [])
    lately = sorted(
        (paper for paper in corpus.papers.values() if paper.card.arxiv_id),
        key=lambda paper: (paper.key in pool.near, -max(paper.opened, paper.added)),
    )[:_NEIGHBOURS]
    lists = await asyncio.gather(*(sources.similar(p.card.arxiv_id) for p in lately))
    for paper, cards in zip(lately, lists, strict=True):
        if cards:
            pool.near[paper.key] = [card.arxiv_id for card in cards]
    pool.near = {key: ids for key, ids in pool.near.items() if key in corpus.papers}

    report("正在核对你的论文引用了谁", 0.55)
    refs = [
        corpus.reference(ref)
        for ref, citing in sorted(
            corpus.missing(), key=lambda row: (-leaning_on(corpus, *row), row[0])
        )
    ]
    await claim(sources, refs, limit=_CLAIMS)
    ids = [ref.arxiv_id or claimed(sources.cache, ref.title) for ref in refs]
    own = [paper.card.arxiv_id for paper in corpus.papers.values()]
    named = [aid for aid in dict.fromkeys(ids) if aid][:_LOOKUPS]
    await sources.lookup(f"arxiv:{aid}" for aid in (*own, *named) if aid)
    return pool


async def enrich(ids: Iterable[str], sources: Sources, report: Report) -> None:
    """给入围的论文补上热度、机构、中文题目与参考文献。"""
    ids = list(ids)
    done = 0

    async def one(aid: str) -> None:
        nonlocal done
        await asyncio.gather(sources.describe(aid), sources.references(aid))
        done += 1
        report("正在补全入围论文的资料", 0.65 + 0.25 * done / len(ids))

    await asyncio.gather(*(one(aid) for aid in ids))


def recall(corpus: Corpus, pool: Pool, sources: Sources) -> Material:
    """从缓存取出全部材料，不联网；已经在库里的论文不算候选。"""
    owned = corpus.owned()
    out = Material(topics=pool.topics if pool.lexicon == _LEXICON else {})

    def known(aid: str) -> bool:
        if aid not in out.cards and f"arxiv:{aid}" not in owned:
            card = sources.known(aid)
            if card is None or title_key(card.title) in owned:
                return False
            out.cards[aid] = card
        return aid in out.cards

    out.fresh = [aid for aid in pool.fresh if known(aid)]
    out.heat = {k: [a for a in ids if known(a)] for k, ids in pool.heat.items()}
    out.near = {key: [a for a in ids if known(a)] for key, ids in pool.near.items()}
    for key, _ in corpus.missing():
        ref = corpus.reference(key)
        aid = ref.arxiv_id or claimed(sources.cache, ref.title)
        if not aid or f"arxiv:{aid}" in owned:
            continue
        if not known(aid):
            out.cards[aid] = _from_reference(aid, ref)
        out.cited.setdefault(aid, key)
    out.cites = {
        aid: frozenset(cited) for aid in out.cards if (cited := sources.cited_by(aid))
    }
    for key, paper in corpus.papers.items():
        card = sources.known(paper.card.arxiv_id) if paper.card.arxiv_id else None
        out.authors[key] = card.authors if card else []
    return out


def match_topics(pool: Pool, material: Material) -> None:
    """给还没看过的论文匹配词表并记进清单。上千篇要几秒，在工作线程里做。"""
    pool.topics = material.topics = {
        aid: material.topics.get(aid) or topics_of(card)
        for aid, card in material.cards.items()
    }
    pool.lexicon = _LEXICON


def _from_reference(aid: str, ref: Reference) -> PaperCard:
    """还没联网查过的文献，先用参考文献里的信息。"""
    return PaperCard(
        key=f"arxiv:{aid}",
        arxiv_id=aid,
        title=ref.title,
        published=published_of(aid) or (str(ref.year) if ref.year else ""),
        image=thumbnail(aid),
    )


__all__ = ["Material", "Pool", "enrich", "gather", "match_topics", "recall"]
