"""整张星图：岛与今日刊的方向一致，关系都有一句说明，空白有依据，库变了图不乱。"""

from __future__ import annotations

from collections import Counter
from dataclasses import replace
from functools import cache
from typing import TYPE_CHECKING

import pytest
from atlas_kit import library as synthetic
from atlas_kit import without
from explore_library import library, paper, reference

from texlate.server.explore.atlas import IslandNote, Material, Notes, draw
from texlate.server.explore.corpus import Corpus
from texlate.server.explore.islands import islands_of
from texlate.server.explore.profile import themes_of
from texlate.server.schemas.explore import AtlasEdge, AtlasGap, PaperCard

if TYPE_CHECKING:
    from texlate.server.explore.atlas import Saved

_GROUPS = {"g1": "高效推理", "g2": "视频与智能体"}
_CLASSICS = tuple(
    reference(f"A Shared Classic Work Number {i}", f"2401.0000{i}") for i in range(1, 6)
)
#: 每个点最多给出的关系，与前端点开后展示的条数一致
_SHOWN = 12
_ISLAND_LIMIT = 40


def _silent(_key: str) -> dict[str, str]:
    """译本里没有引用过谁的话。"""
    return {}


@cache
def _crowded() -> Corpus:
    """两个方向各有四十多篇，都得拆开。"""
    return synthetic(220, 3)


def _small(**state: str) -> Corpus:
    """两个分组、四篇论文，共同引用几条经典文献。"""
    return library(
        paper("a", "Speculative Drafting", "spec", group="g1", refs=_CLASSICS),
        paper("b", "Sparse Attention", "attn", group="g1", refs=_CLASSICS[:2]),
        paper("c", "Visual Tokens in Long Videos", "video", group="g2", refs=_CLASSICS),
        paper("d", "Tool Calls", "agent", group="g2", refs=_CLASSICS[2:]),
        groups=_GROUPS,
        **state,
    )


def _with(corpus: Corpus, *papers: object) -> Corpus:
    added = {p.key: p for p in papers}  # type: ignore[attr-defined] -- 只在测试里用
    return Corpus({**corpus.papers, **added}, corpus.groups, now=corpus.now)


def _map(corpus: Corpus, old: Saved | None = None, **more: object) -> Saved:
    return draw(Material(corpus, _silent, **more), old)  # type: ignore[arg-type] -- 同上


# ---------- 岛 ----------


def test_islands_are_the_directions_shown_in_today() -> None:
    """``id``、名字与颜色和今日刊相同，用户才认得是同一个方向。"""
    corpus = _small()
    themes = {(t.id, t.name, t.hue) for t in themes_of(corpus)}
    assert {(c.id, c.name, c.hue) for c in _map(corpus).atlas.clusters} == themes


def test_every_library_paper_is_on_exactly_one_island() -> None:
    """认不出方向的论文也上图，单独放在「其他」。"""
    corpus = _with(_small(), paper("e", "Bird Migration", "bird"))
    count = Counter(key for i in islands_of(corpus, {}) for key in i.papers)
    assert count == Counter(corpus.papers.keys())
    assert _map(corpus).layout.islands["task:e"] == "other"


@pytest.mark.parametrize(("lang", "name"), [("zh", "全部论文"), ("en", "All papers")])
def test_library_without_directions_is_one_island(lang: str, name: str) -> None:
    """一个方向都归纳不出来时，全部论文在一座岛上。"""
    corpus = library(paper("e", "Bird Migration", "bird"), groups={}, lang=lang)
    assert [c.name for c in _map(corpus).atlas.clusters] == [name]


def test_crowded_direction_is_split_into_named_islands_of_one_colour() -> None:
    """几十篇挤在一座岛上看不清，拆开后仍看得出是同一个方向。"""
    corpus = _crowded()
    islands = islands_of(corpus, {})
    split = [island for island in islands if island.split]
    assert split
    assert max(len(island.papers) for island in islands) <= _ISLAND_LIMIT
    assert len({island.name for island in islands}) == len(islands)
    hues = {t.id: t.hue for t in themes_of(corpus)}
    assert all(island.hue == hues[island.id.split(".")[0]] for island in split)


def test_papers_stay_on_their_split_island_as_the_library_grows() -> None:
    """新论文并入最近的一座，旧论文不换岛。"""
    corpus = _crowded()
    fewer = without(corpus, list(corpus.papers)[-6:])
    before = {key: i.id for i in islands_of(fewer, {}) for key in i.papers}
    after = {k: i.id for i in islands_of(corpus, before) for k in i.papers}
    assert {k: after[k] for k in before} == before


# ---------- 点 ----------


def test_cited_works_need_an_address_and_are_not_owned() -> None:
    """只有标题的文献点开也无处可去；库里已有的不再作为文献出现。"""
    owned = reference("Sparse Attention", "2602.00002")
    untitled = reference("A Work Known Only by Title")
    refs = (*_CLASSICS[:1], owned, untitled)
    corpus = library(
        paper("a", "Speculative Drafting", "spec", group="g1", refs=refs),
        paper("b", "Sparse Attention", "attn", group="g1", aid="2602.00002"),
        paper("c", "Visual Tokens in Long Videos", "video", group="g2", refs=refs),
        groups=_GROUPS,
    )
    nodes = {n.key: n for n in _map(corpus).atlas.nodes}
    assert [n.key for n in nodes.values() if n.kind == "cited"] == ["arxiv:2401.00001"]
    assert nodes["task:b"].size == 2  # noqa: PLR2004 -- 库内有两篇引用它


def test_recommended_papers_appear_only_next_to_what_they_resemble() -> None:
    """推荐过的新论文与某座岛足够像才上图，否则宁可不放。"""
    near = PaperCard(
        key="arxiv:2612.00001",
        title="Faster Speculative Decoding with Draft Models",
        abstract="Speculative decoding with a small draft model.",
    )
    far = PaperCard(key="arxiv:2612.00002", title="Bird Migration Across Continents")
    atlas = _map(_small(), candidates=[near, far]).atlas
    found = [(n.key, n.cluster) for n in atlas.nodes if n.kind == "candidate"]
    assert found == [("arxiv:2612.00001", "g1")]


def test_year_includes_the_month() -> None:
    """时间推移按月走；只知道年份时不假装知道月份。"""
    corpus = _small()
    dated = replace(
        corpus.papers["task:a"],
        card=corpus.papers["task:a"].card.model_copy(update={"published": "2026-07"}),
    )
    years = {n.key: n.year for n in _map(_with(corpus, dated)).atlas.nodes}
    assert (years["task:a"], years["task:b"]) == (2026.5, None)


# ---------- 关系 ----------


def test_every_relation_says_why() -> None:
    """说不出理由的两点不连线；任意两点之间最多一条。"""
    edges = _map(synthetic(60)).atlas.edges
    assert all(edge.note for edge in edges)
    pairs = Counter(frozenset((e.source, e.target)) for e in edges)
    assert max(pairs.values()) == 1


def test_citation_quotes_what_the_paper_said() -> None:
    """正文有合适的话就用原话，方向由引用者指向被引者。"""
    cited = replace(_CLASSICS[0], cite_keys=("Classic01",), mentions=4)
    corpus = library(
        paper("a", "Speculative Drafting", "spec", group="g1", refs=(cited,)),
        paper("b", "Sparse Attention", "attn", group="g1", refs=(cited,)),
        groups=_GROUPS,
    )
    said = {"task:a": {"classic01": "我们沿用推测解码的接受规则。"}}
    drawn = draw(Material(corpus, lambda key: said.get(key, {})))
    notes = {e.source: e.note for e in drawn.atlas.edges if e.kind == "cites"}
    assert notes == {
        "task:a": "Speculative Drafting写道：“我们沿用推测解码的接受规则”",
        "task:b": "Sparse Attention正文4次提到《A Shared Classic Work Number 1》",
    }


def test_citation_is_shown_rather_than_mere_likeness() -> None:
    """两篇既相似又有引用关系时，只说引用。"""
    refs = (*_CLASSICS, reference("Speculative Drafting", "2601.00001"))
    corpus = library(
        paper("a", "Speculative Drafting", "spec", aid="2601.00001", refs=_CLASSICS),
        paper("b", "Speculative Drafting Again", "spec", refs=refs),
        groups={},
    )
    between = [
        (e.source, e.kind, e.target)
        for e in _map(corpus).atlas.edges
        if {e.source, e.target} == {"task:a", "task:b"}
    ]
    assert between == [("task:b", "cites", "task:a")]


def test_opening_any_paper_shows_its_strongest_relations() -> None:
    """连线总数有限，但任何一篇引用的文献，要么全在，要么至少给出十二条。"""
    corpus = synthetic(80)
    atlas = _map(corpus).atlas
    shown = {n.key for n in atlas.nodes}
    for key in corpus.papers:
        cited = shown & corpus.references_of(key).keys()
        drawn = [e for e in atlas.edges if (e.source, e.kind) == (key, "cites")]
        assert len(drawn) >= min(_SHOWN, len(cited))


# ---------- 空白 ----------


def test_gap_rests_on_shared_ground_and_asks_about_real_papers() -> None:
    """两边都引用同样的文献，却没有一篇同时谈到两个主题；问题点名两篇论文。"""
    gap = _map(_small()).atlas.gaps[0]
    assert sorted(gap.clusters) == ["g1", "g2"]
    assert "两边都引用了《A Shared Classic Work Number 1》" in gap.text
    corpus = _small()
    titles = [corpus.papers[key].card.title for key in gap.papers]
    assert all(title in gap.question for title in titles)


def test_no_gap_without_evidence() -> None:
    """没有共同的根基，或已有论文把两边连起来，就不说是空白。"""
    apart = library(
        paper("a", "Speculative Drafting", "spec", group="g1", refs=_CLASSICS[:2]),
        paper("c", "Visual Tokens in Long Videos", "video", group="g2"),
        groups=_GROUPS,
    )
    assert _map(apart).atlas.gaps == []
    linked = _with(
        _small(),
        paper(
            "x",
            "Speculative Decoding and Sparse Attention for Visual Token Compression",
            "Speculative decoding, sparse attention, long context, long video"
            " understanding, visual token compression, tool use and function calling.",
            group="g2",
        ),
    )
    assert _map(linked).atlas.gaps == []


# ---------- 整张图 ----------


def test_same_library_is_drawn_the_same_way() -> None:
    """重画一遍，点、线、岛与位置都一样。"""
    first = _map(synthetic(40))
    again = _map(synthetic(40), first)
    still = {"built_at"}
    assert again.atlas.model_dump(exclude=still) == first.atlas.model_dump(
        exclude=still
    )
    assert again.layout == first.layout


def test_tidying_twice_changes_nothing() -> None:
    """用户连点两次「重新整理」，第二次图不应再动。"""
    corpus = synthetic(40)
    grown = draw(
        Material(corpus, _silent), _map(without(corpus, list(corpus.papers)[-3:]))
    )
    once = draw(Material(corpus, _silent), grown, tidy=True)
    twice = draw(Material(corpus, _silent), once, tidy=True)
    assert twice.layout == once.layout


def test_signature_follows_everything_that_shapes_the_map() -> None:
    """论文、分组、语言、候选与标注，任何一样变了都要重画。"""
    corpus = _small()
    card = PaperCard(key="arxiv:2612.00001", title="Another Paper")
    seen = {
        Material(corpus, _silent).signature,
        Material(_small(lang="en"), _silent).signature,
        Material(without(corpus, ["task:d"]), _silent).signature,
        Material(
            Corpus(corpus.papers, {**_GROUPS, "g1": "改过的名字"}), _silent
        ).signature,
        Material(corpus, _silent, candidates=[card]).signature,
        Material(corpus, _silent, notes=Notes(built_at=1)).signature,
    }
    assert Material(_small(), _silent).signature in seen
    assert len(seen) == 6  # noqa: PLR2004 -- 上面六种情形各不相同


# ---------- 助手的标注 ----------


def _annotated(**notes: object) -> Notes:
    return Notes(agent="claude", model="test", built_at=1, **notes)  # type: ignore[arg-type] -- 同上


def test_assistant_summary_lasts_while_the_island_is_mostly_the_same() -> None:
    """换掉一半以上的论文后，旧概述不再可信，改回本机写的那句。"""
    note = IslandNote(summary="助手写的概述。", papers=["task:a", "task:b"])
    notes = _annotated(islands={"g1": note})

    def summary(corpus: Corpus) -> str:
        atlas = _map(corpus, notes=notes).atlas
        return next(c.summary for c in atlas.clusters if c.id == "g1")

    assert summary(_small()) == "助手写的概述。"
    newcomers = [
        paper(name, f"Speculative Drafting {name}", "spec", group="g1")
        for name in ("x", "y", "z")
    ]
    assert summary(_with(_small(), *newcomers)) != "助手写的概述。"


def test_assistant_does_not_rename_the_users_groups() -> None:
    """分组的名字是用户起的，只有拆出来的岛才用助手的名字。"""
    note = IslandNote(name="别的名字", papers=["task:a", "task:b"])
    atlas = _map(_small(), notes=_annotated(islands={"g1": note})).atlas
    assert {c.id: c.name for c in atlas.clusters} == _GROUPS
    corpus = _crowded()
    part = next(i for i in islands_of(corpus, {}) if i.split)
    note = IslandNote(name="助手起的名字", papers=part.papers)
    atlas = _map(corpus, notes=_annotated(islands={part.id: note})).atlas
    assert {c.id: c.name for c in atlas.clusters}[part.id] == "助手起的名字"


def test_assistant_relations_take_precedence_and_need_both_papers() -> None:
    """标注过的关系盖过本机算的；论文删掉后，关于它的标注不再出现。"""

    def edge(target: str) -> AtlasEdge:
        return AtlasEdge(
            source="task:a", target=target, kind="extends", weight=1, note="延伸。"
        )

    notes = _annotated(edges=[edge("task:b"), edge("task:gone")])
    edges = _map(_small(), notes=notes).atlas.edges
    between = [e.kind for e in edges if {e.source, e.target} == {"task:a", "task:b"}]
    assert between == ["extends"]
    assert all(e.target != "task:gone" for e in edges)


def test_assistant_gap_replaces_the_local_one_for_the_same_pair() -> None:
    """同一对岛只说一处空白；岛不在了，写给它的空白也不再出现。"""

    def gap(name: str, clusters: list[str]) -> AtlasGap:
        return AtlasGap(
            id=name, title=name, text="。", clusters=clusters, question="？"
        )

    notes = _annotated(gaps=[gap("好", ["g2", "g1"]), gap("旧", ["g1", "gone"])])
    assert [g.title for g in _map(_small(), notes=notes).atlas.gaps] == ["好"]


def test_a_gap_the_assistant_turned_down_is_not_shown() -> None:
    """程序凑出来、助手看过说不通的，不再摆出来。"""
    (gap,) = _map(_small()).atlas.gaps
    assert _map(_small(), notes=_annotated(judged=[gap.id])).atlas.gaps == []
