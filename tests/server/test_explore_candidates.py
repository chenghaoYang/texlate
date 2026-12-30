"""候选的收集与还原：发出去什么、断网怎么办、哪些不算候选。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any
from urllib.parse import unquote_plus

import httpx
import pytest
from explore_library import library, paper, reading, reference
from explore_upstream import Upstream, atom

from texlate.server.explore import candidates as candidates_mod
from texlate.server.explore.candidates import (
    Pool,
    enrich,
    gather,
    match_topics,
    outside,
    recall,
    recall_one,
    trace,
)
from texlate.server.explore.profile import edit, themes_of
from texlate.server.explore.rank import Judge
from texlate.server.explore.reasons import Explainer
from texlate.server.explore.shelves import shortlist
from texlate.server.explore.stories.desk import Desk
from texlate.server.library_index import title_key
from texlate.server.schemas.explore import PaperCard, ProfileAction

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
            reading=reading("只有我知道的想法。"),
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
async def test_cited_papers_get_their_own_titles_a_few_at_a_time(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """每轮只查几篇，库内论文自己先查；查到过的不再占名额，后面的才轮得到。"""
    monkeypatch.setattr(candidates_mod, "_LOOKUPS", 2)
    monkeypatch.setattr(candidates_mod, "_ROUNDS", 1)
    ids = [f"2501.0000{n}" for n in range(4)]
    refs = tuple(reference(f"tree drafts, part {aid}", aid) for aid in ids)
    draft = paper("a", "TreeDraft: Trees", "spec", aid="2611.00001", refs=refs)
    corpus = library(draft, groups={})

    def answer(request: httpx.Request) -> httpx.Response:
        asked = request.url.params.get("id_list", "")
        named = filter(None, asked.split(","))
        return atom(*((aid, f"Tree Drafts, Part {aid}", "2025-01-10") for aid in named))

    sources = Upstream(arxiv=answer).sources()
    found = []
    for _ in range(3):
        material = recall(corpus, await _gather(corpus, sources), sources)
        found.append(sum(c.title.startswith("Tree") for c in material.cards.values()))
    assert found == [1, 3, 4]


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
async def test_titles_are_looked_up_for_public_papers_only() -> None:
    drafts = (reference("Quill: A Paper Only My Draft Cites"),)
    listed = (reference("Heron: A Paper Without a Number"),)
    corpus = library(
        paper("mine", "My Own Draft", "spec", refs=drafts),
        paper("a", "TreeDraft: Trees", "spec", aid="2611.00001", refs=listed),
        groups={},
    )
    upstream = Upstream(arxiv=lambda _: atom())
    assert not await trace(corpus, upstream.sources(), lambda *_: None)
    sent = " ".join(unquote_plus(str(url)) for url in upstream.asked)
    assert "A Paper Without a Number" in sent
    assert "Quill" not in sent
    assert "Only My Draft Cites" not in sent


@pytest.mark.asyncio
async def test_what_only_uploads_cite_is_suggested_but_never_asked_about() -> None:
    """自己上传的几篇都引用的照样推荐，用参考文献里的写法；编号不往外发，图也不取。"""
    ours = reference("quill: drafts on paper", "2501.00001", mentions=9)
    both = reference("Heron: Trees of Drafts", "2501.00002", mentions=9)
    corpus = library(
        paper("mine", "My Own Draft", "spec", refs=(ours, both)),
        paper("next", "My Next Draft", "spec", refs=(ours,)),
        paper("a", "TreeDraft: Trees", "spec", aid="2611.00001", refs=(both,)),
        groups={},
    )
    upstream = Upstream(arxiv=lambda _: atom(), alphaxiv=lambda _: httpx.Response(404))
    sources = upstream.sources()
    material = recall(corpus, await _gather(corpus, sources), sources)
    themes = themes_of(corpus)
    judge = Judge(corpus, themes, material, today=corpus.today)
    desk = Desk(corpus, themes, material, judge, Explainer(corpus, themes))
    assert {each.card.arxiv_id for each in judge.cited()} == {
        ours.arxiv_id,
        "2501.00002",
    }
    await enrich(shortlist(desk), sources, lambda *_: None)
    sent = " ".join(str(url) for url in upstream.asked)
    assert both.arxiv_id in sent
    assert ours.arxiv_id not in sent
    card = material.cards[ours.arxiv_id]
    assert (card.title, card.image) == ("quill: drafts on paper", "")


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


def test_one_paper_is_introduced_by_whoever_knows_it_best() -> None:
    corpus, sources = _library(), Upstream().sources()
    assert outside(corpus, "2612.00001", sources) is None
    cited = outside(corpus, "2501.33333", sources)
    assert cited is not None
    assert cited.title == "A Shared Root"
    known = cited.model_copy(update={"title": "A Shared Root, Revised"})
    sources._remember([known])  # noqa: SLF001 -- 当作联网查到过
    assert outside(corpus, "2501.33333", sources) == known


def test_one_paper_is_matched_to_the_reference_that_names_only_its_title() -> None:
    corpus, sources = _library(), Upstream().sources()
    title = "A Conference Paper Without a Number"
    card = PaperCard(key="arxiv:2502.00002", arxiv_id="2502.00002", title=title)
    renamed = card.model_copy(update={"title": "A Journal Paper"})
    ((_, ref),) = recall_one(corpus, card, sources).cited.items()
    assert corpus.reference(ref).title == title
    assert recall_one(corpus, renamed, sources).cited == {}
    sources.cache.put("title", title_key(title), card.arxiv_id)
    assert recall_one(corpus, renamed, sources).cited == {card.arxiv_id: ref}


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
