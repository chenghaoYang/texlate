"""候选论文从哪来：近期的新论文、同行在读的、与库内论文相近的，以及它们引用的文献。

``gather`` 联网收集并只记编号，名片都在来源缓存里；``recall`` 把编号还原成排序要用
的材料，不联网，因此断网时照样能用上一次收集到的结果。按标题认领文献较慢，由
``trace`` 单独做，不耽误先看到别的。

用户自己上传的文件引用了谁不外传：只在这些文件里见过的文献，编号和题目都不拿去查，照
参考文献里写的显示，见 ``private``。
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from hashlib import blake2b
from itertools import batched
from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel, Field

from texlate.server.explore.claims import claim, claimed, titles_of
from texlate.server.explore.corpus import published_of
from texlate.server.explore.facts import topics_of
from texlate.server.explore.lexicon import TOPICS
from texlate.server.explore.rank import leaning_on
from texlate.server.library_index import title_key
from texlate.server.schemas.explore import PaperCard

if TYPE_CHECKING:
    from collections.abc import Callable, Collection, Iterable, Sequence

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.references import Reference
    from texlate.server.explore.sources import Sources
    from texlate.server.schemas.discover import FeedInterval, FeedSort
    from texlate.server.schemas.explore import Theme

    #: 做到哪一步，以及总进度；怎么写给用户看由调用方决定
    Report = Callable[["Stage", float], None]

#: 每个方向查这么多篇。六个检索词并列时大致是一周到两周的新论文
_PER_THEME = 200
Stage = Literal["arxiv", "alphaxiv", "references", "details"]
#: alphaXiv 的两张榜：一周热门与一个月点赞，各取前几页
Board = Literal["hot", "likes"]
_BOARDS: dict[Board, tuple[FeedSort, FeedInterval]] = {
    "hot": ("Hot", "7 Days"),
    "likes": ("Likes", "30 Days"),
}
_PAGES = 2
#: 每次给多少篇库内论文找相近的；结果缓存一周，大论文库几天之内轮完
_NEIGHBOURS = 12
#: 每次给多少条没有编号的文献按标题认领 arXiv 论文；查过的记着，几天之内轮完
_CLAIMS = 50
#: 引用文献的题目和摘要一次请求取这么多，每轮最多请求几次；还缺的下一轮接着取
_LOOKUPS, _ROUNDS = 90, 3
#: 隔了这么久，即使没有新论文也再查一次热度
_STALE = 20 * 3600.0
#: 词表的指纹：改过词表后，先前匹配好的主题作废
_LEXICON = blake2b(
    "\n".join(f"{t.id} {t.pattern.pattern}" for t in TOPICS.values()).encode(),
    digest_size=8,
).hexdigest()


class Pool(BaseModel):
    """``explore/pool.json``：最近一次收集到的 arXiv 编号。"""

    #: 上次查到新论文的时刻；``filled`` 是收集并补全资料的时刻，内容变了它就变
    at: float = 0.0
    filled: float = 0.0
    #: 收集时库里有哪些论文
    library: list[str] = Field(default_factory=list)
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
    #: 只在用户自己上传的文件里见过的候选，不拿编号去查
    private: set[str] = field(default_factory=set)


def searches(themes: Iterable[Theme]) -> list[list[str]]:
    """要到 arXiv 上查的各组检索词，每个方向一组；静音的方向不查。"""
    return [theme.queries for theme in themes if theme.queries and not theme.muted]


def lacking(
    corpus: Corpus,
    groups: Iterable[Sequence[str]],
    sources: Sources,
    pool: Pool,
    since: float,
) -> bool:
    """该不该再收集一轮：有方向还没查过新论文，库里来了新论文，或隔得太久了。"""
    return (
        corpus.now - pool.filled > _STALE
        or not corpus.papers.keys() <= set(pool.library)
        or not all(_searched(group, sources, since) for group in groups)
    )


def _searched(group: Sequence[str], sources: Sources, since: float) -> bool:
    return sources.searched(group, limit=_PER_THEME, since=since)


async def gather(  # noqa: PLR0913 -- 收集要用到的材料各不相同，都由调用方给
    corpus: Corpus,
    themes: Iterable[Theme],
    sources: Sources,
    old: Pool,
    report: Report,
    *,
    since: float = 0,
) -> Pool:
    """联网收集一轮；哪一步失败都沿用缓存或上一次的结果。

    ``since`` 是最近一次公布新论文的时刻，在它之前查到的不算新。
    """
    pool = old.model_copy(update={"library": list(corpus.papers)})
    groups = searches(themes)
    fresh: dict[str, None] = {}
    for done, group in enumerate(groups):
        report("arxiv", 0.05 + 0.3 * done / len(groups))
        found = await sources.search(group, limit=_PER_THEME, since=since)
        fresh.update(dict.fromkeys(card.arxiv_id for card in found))
    if any(_searched(group, sources, since) for group in groups):
        pool.at = corpus.now
    pool.fresh = list(fresh) or old.fresh

    report("alphaxiv", 0.4)
    pool.heat = {board: await _board(board, sources, old) for board in _BOARDS}
    pool.near = await _neighbours(corpus, sources, old)

    report("references", 0.55)
    own = [paper.card.arxiv_id for paper in corpus.papers.values()]
    cited = [ref.arxiv_id for ref in _cited(corpus, _public(corpus))]
    await _look_up(sources, [*own, *cited])
    return pool


async def _board(board: Board, sources: Sources, old: Pool) -> list[str]:
    """一张榜上的论文，名次靠前的在前。"""
    sort, interval = _BOARDS[board]
    pages = [await sources.trending(sort, interval, page) for page in range(_PAGES)]
    found = dict.fromkeys(card.arxiv_id for page in pages for card in page)
    return list(found) or old.heat.get(board, [])


async def _neighbours(
    corpus: Corpus, sources: Sources, old: Pool
) -> dict[str, list[str]]:
    """与库内论文内容相近的，每次查几篇：没查过的和最近读的在前。"""
    near = {key: ids for key, ids in old.near.items() if key in corpus.papers}
    papers = sorted(
        (paper for paper in corpus.papers.values() if paper.card.arxiv_id),
        key=lambda paper: (paper.key in near, -max(paper.opened, paper.added)),
    )[:_NEIGHBOURS]
    lists = await asyncio.gather(*(sources.similar(p.card.arxiv_id) for p in papers))
    for paper, cards in zip(papers, lists, strict=True):
        if cards:
            near[paper.key] = [card.arxiv_id for card in cards]
    return near


async def trace(corpus: Corpus, sources: Sources, report: Report) -> bool:
    """给没有编号的参考文献按标题认领 arXiv 论文；有新认到的返回真。"""
    report("references", 0.85)
    refs = _unnumbered(corpus)
    known = {ref.key for ref in refs if claimed(sources.cache, ref.title)}
    await claim(sources, refs, limit=_CLAIMS)
    found = {ref.key: aid for ref in refs if (aid := claimed(sources.cache, ref.title))}
    await _look_up(sources, found.values())
    return found.keys() > known


def _public(corpus: Corpus) -> set[str]:
    """已经公开的几篇：它们引用了谁，本来就谁都查得到。"""
    return {key for key, paper in corpus.papers.items() if paper.card.arxiv_id}


def _cited(corpus: Corpus, by: Collection[str]) -> list[Reference]:
    """``by`` 这几篇引用而库里没有的文献，最受倚重的在前。"""
    rows = corpus.missing()
    rows.sort(key=lambda row: (-leaning_on(corpus, *row), row[0]))
    return [
        corpus.reference(ref)
        for ref, citing in rows
        if not citing.keys().isdisjoint(by)
    ]


def _unnumbered(corpus: Corpus) -> list[Reference]:
    """没有编号、要拿标题去查的文献。"""
    return [ref for ref in _cited(corpus, _public(corpus)) if not ref.arxiv_id]


def private(corpus: Corpus, arxiv_id: str, sources: Sources) -> bool:
    """库外这一篇只在用户自己上传的文件里见过，不能拿它的编号去问外面。

    榜单、检索里出现过的，缓存里都有名片，不算。
    """
    if f"arxiv:{arxiv_id}" in corpus.owned() or sources.known(arxiv_id):
        return False
    ref = _cited_as(corpus, arxiv_id, sources)
    citing = {key for key in corpus.papers if ref in corpus.references_of(key)}
    return bool(citing) and citing.isdisjoint(_public(corpus))


async def _look_up(sources: Sources, ids: Iterable[str]) -> None:
    """取来这些论文的题目、作者与摘要，排在前面的先取；已经有的不占名额。"""
    wanted = [aid for aid in dict.fromkeys(ids) if aid and sources.lacks(aid)]
    for some in batched(wanted[: _LOOKUPS * _ROUNDS], _LOOKUPS):
        await sources.lookup(f"arxiv:{aid}" for aid in some)


async def enrich(ids: Iterable[str], sources: Sources, report: Report) -> None:
    """给入围的论文补上热度、机构、中文题目与参考文献。"""
    ids = list(ids)
    done = 0

    async def one(aid: str) -> None:
        nonlocal done
        await asyncio.gather(sources.describe(aid), sources.references(aid))
        done += 1
        report("details", 0.6 + 0.2 * done / len(ids))

    await asyncio.gather(*(one(aid) for aid in ids))


def recall(
    corpus: Corpus,
    pool: Pool,
    sources: Sources,
    *,
    only: Collection[str] | None = None,
) -> Material:
    """从缓存取出全部材料，不联网；已经在库里的论文不算候选。

    名片上的简介用界面语言，还没有中文介绍的保留英文。``only`` 给出时，库内论文引用的
    文献只取这几篇，给一页榜单找关系时用。
    """
    corpus.taste.recollect(sources)
    owned = corpus.owned()
    out = Material(topics=pool.topics if pool.lexicon == _LEXICON else {})

    def known(aid: str) -> bool:
        if aid not in out.cards and f"arxiv:{aid}" not in owned:
            card = sources.known(aid)
            if card is None or title_key(card.title) in owned:
                return False
            if corpus.lang == "zh":
                card.summary = sources.translated(card).summary
            out.cards[aid] = card
        return aid in out.cards

    out.fresh = [aid for aid in pool.fresh if known(aid)]
    out.heat = {k: [a for a in ids if known(a)] for k, ids in pool.heat.items()}
    out.near = {
        key: [aid for aid in ids if known(aid)]
        for key, ids in pool.near.items()
        if key in corpus.papers
    }
    public = _public(corpus)
    for key, citing in corpus.missing():
        ref = corpus.reference(key)
        aid = ref.arxiv_id or claimed(sources.cache, ref.title)
        if not aid or f"arxiv:{aid}" in owned:
            continue
        if only is not None and aid not in only:
            continue
        if not known(aid):
            out.cards[aid] = _from_reference(aid, ref)
            out.private.add(aid)
        if not public.isdisjoint(citing):
            out.private.discard(aid)
        out.cited.setdefault(aid, key)
    out.cites = {
        aid: frozenset(cited) for aid in out.cards if (cited := sources.cited_by(aid))
    }
    out.authors = _authors(corpus, sources)
    return out


def outside(corpus: Corpus, arxiv_id: str, sources: Sources) -> PaperCard | None:
    """库外一篇论文的名片，不联网；没有查过的用库内论文参考文献里写的。"""
    if card := sources.known(arxiv_id):
        return card
    ref = _cited_as(corpus, arxiv_id, sources)
    return _from_reference(arxiv_id, corpus.reference(ref)) if ref else None


def recall_one(corpus: Corpus, card: PaperCard, sources: Sources) -> Material:
    """只有一篇库外论文的材料，够说清它和论文库的关系；不联网。"""
    corpus.taste.recollect(sources)
    aid = card.arxiv_id
    ref, cited = _cited_as(corpus, aid, sources, card.title), sources.cited_by(aid)
    return Material(
        cards={aid: card},
        cited={aid: ref} if ref else {},
        cites={aid: frozenset(cited)} if cited else {},
        authors=_authors(corpus, sources),
    )


def _cited_as(corpus: Corpus, aid: str, sources: Sources, title: str = "") -> str:
    """库内论文引用它的那条文献的键：按编号、认领到的题目和它现在的题目找。"""
    titles = [*titles_of(sources.cache, aid), *([title_key(title)] if title else [])]
    return corpus.cited_as([f"arxiv:{aid}", *titles])


def _authors(corpus: Corpus, sources: Sources) -> dict[str, list[str]]:
    """各篇库内论文的作者；没有查过的为空。"""
    cards = {
        key: sources.known(paper.card.arxiv_id) if paper.card.arxiv_id else None
        for key, paper in corpus.papers.items()
    }
    return {key: card.authors if card else [] for key, card in cards.items()}


def match_topics(pool: Pool, material: Material) -> None:
    """给还没看过的论文匹配词表并记进清单。上千篇要几秒，在工作线程里做。"""
    pool.topics = material.topics = {
        aid: material.topics.get(aid) or topics_of(card)
        for aid, card in material.cards.items()
    }
    pool.lexicon = _LEXICON


def _from_reference(aid: str, ref: Reference) -> PaperCard:
    """还没联网查过的文献，先用参考文献里的信息。

    不带首页图：图在 alphaXiv 上，一显示就等于把编号发了过去。
    """
    return PaperCard(
        key=f"arxiv:{aid}",
        arxiv_id=aid,
        title=ref.title,
        published=published_of(aid) or (str(ref.year) if ref.year else ""),
    )


__all__ = [
    "Material",
    "Pool",
    "enrich",
    "gather",
    "lacking",
    "match_topics",
    "outside",
    "private",
    "recall",
    "recall_one",
    "searches",
    "trace",
]
