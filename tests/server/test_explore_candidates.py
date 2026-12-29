"""候选的收集与还原：发出去什么、断网怎么办、哪些不算候选。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any
from urllib.parse import unquote_plus

import httpx
import pytest
from explore_library import library, paper, reading, reference
from explore_upstream import Upstream, atom

from texlate.server.explore import candidates as candidates_mod
from texlate.server.explore.candidates import Pool, gather, match_topics, recall
from texlate.server.explore.profile import edit, themes_of
from texlate.server.schemas.explore import ProfileAction

if TYPE_CHECKING:
    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.sources import Sources

_NEW = ("2612.00001", "Tree Drafts for Speculative Decoding", "2026-12-28")
_ROOT = ("2501.33333", "A Shared Root", "2025-01-10")


def _library(**state: Any) -> Corpus:  # noqa: ANN401 -- 转交语料的可选字段
    refs = (
        reference("A Shared Root", "2501.33333", mentions=3),
        reference("A Conference Paper Without a Number"),
        reference("Sparse Attention for Long Context"),
    )
    return library(
        paper(
            "a",
            "Zebra Secret Title of My Draft",
            "spec",
            group="g1",
            aid="2611.00001",
            refs=refs,
            insight=reading("只有我知道的想法。"),
        ),
        paper("b", "Sparse Attention for Long Context", "attn", group="g1"),
        groups={"g1": "机密分组 confidential-lab"},
        **state,
    )


def _arxiv(request: httpx.Request) -> httpx.Response:
    asked = request.url.params
    if "id_list" in asked:
        return atom(_ROOT)
    return atom(_NEW) if "abs:" in asked["search_query"] else atom()


def _alphaxiv(request: httpx.Request) -> httpx.Response:
    similar = "similar" in request.url.path
    record = {
        "universal_paper_id": "2610.00009" if similar else "2612.00002",
        "title": "Close to Yours" if similar else "Everyone Reads This",
    }
    return httpx.Response(200, json=[record] if similar else {"papers": [record]})


async def _gather(corpus: Corpus, sources: Sources, old: Pool | None = None) -> Pool:
    stages: list[float] = []
    pool = await gather(
        corpus, themes_of(corpus), sources, old or Pool(), lambda _, p: stages.append(p)
    )
    assert stages == sorted(stages)
    return pool


@pytest.mark.asyncio
async def test_candidates_come_from_new_papers_boards_neighbours_and_references() -> (
    None
):
    corpus = _library()
    sources = Upstream(arxiv=_arxiv, alphaxiv=_alphaxiv).sources()
    material = recall(corpus, await _gather(corpus, sources), sources)
    assert material.fresh == ["2612.00001"]
    assert material.heat["hot"] == material.heat["likes"] == ["2612.00002"]
    assert material.near == {"task:a": ["2610.00009"]}
    assert material.cited == {"2501.33333": "arxiv:2501.33333"}


@pytest.mark.asyncio
async def test_nothing_private_is_sent_out() -> None:
    corpus = _library()
    (theme,) = themes_of(corpus)
    edit(corpus, ProfileAction(action="rename", theme_id=theme.id, name="我的私房方向"))
    upstream = Upstream(arxiv=_arxiv, alphaxiv=_alphaxiv)
    await _gather(corpus, upstream.sources())
    sent = " ".join(unquote_plus(str(url)) for url in upstream.asked).lower()
    assert "speculative decoding" in sent
    private = ("zebra", "secret", "confidential", "机密", "私房", "只有我", "task:")
    assert not [word for word in private if word in sent]


@pytest.mark.asyncio
async def test_failed_sources_keep_the_previous_results() -> None:
    corpus = _library()
    old = Pool(
        fresh=["2612.00007"], heat={"hot": ["2612.00008"]}, near={"task:a": ["1"]}
    )
    pool = await _gather(corpus, Upstream().sources(), old)
    assert (pool.fresh, pool.heat["hot"], pool.near) == (
        old.fresh,
        ["2612.00008"],
        old.near,
    )


@pytest.mark.asyncio
async def test_library_papers_are_never_candidates() -> None:
    corpus = library(
        paper("a", "Tree Drafts for Speculative Decoding", "spec"),
        paper("b", "Everyone Knows Me", "attn", aid="2612.00002"),
        groups={},
    )
    sources = Upstream(arxiv=_arxiv, alphaxiv=_alphaxiv).sources()
    material = recall(corpus, await _gather(corpus, sources), sources)
    assert material.fresh == []
    assert material.heat["hot"] == []


def test_references_never_looked_up_fall_back_to_the_bibliography() -> None:
    material = recall(_library(), Pool(), Upstream().sources())
    card = material.cards["2501.33333"]
    assert (card.title, card.published) == ("A Shared Root", "2025-01")
    assert material.cited == {"2501.33333": "arxiv:2501.33333"}


@pytest.mark.asyncio
async def test_topics_are_matched_once_until_the_lexicon_changes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    corpus = _library()
    sources = Upstream(arxiv=_arxiv, alphaxiv=_alphaxiv).sources()
    pool = await _gather(corpus, sources)
    match_topics(pool, recall(corpus, pool, sources))
    assert "speculative-decoding" in pool.topics["2612.00001"]
    monkeypatch.setattr(candidates_mod, "topics_of", lambda _: {"stale": 1.0})
    match_topics(pool, recall(corpus, pool, sources))
    assert "speculative-decoding" in pool.topics["2612.00001"]
    pool.lexicon = "older"
    match_topics(pool, recall(corpus, pool, sources))
    assert pool.topics["2612.00001"] == {"stale": 1.0}
