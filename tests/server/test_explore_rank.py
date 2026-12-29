"""排序：几个来源分开排，按方向取最近的一个，反馈当场生效。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from explore_library import Shelf, library, outside, paper, reference

from texlate.server.explore.facts import Candidate
from texlate.server.explore.profile import edit
from texlate.server.explore.rank import pick
from texlate.server.schemas.explore import ProfileAction

if TYPE_CHECKING:
    from collections.abc import Iterable

    from texlate.server.explore.corpus import Corpus

_GROUPS = {"fast": "推理加速", "rl": "后训练"}


def _library(**state: Any) -> Corpus:  # noqa: ANN401 -- 转交语料的可选字段
    lotus = reference("LOTUS: Semantic Operators", "2407.11111", mentions=12)
    listed = reference("A Paper Everyone Lists", "2504.22222")
    return library(
        paper(
            "a",
            "Faster Speculative Decoding",
            "spec",
            group="fast",
            aid="2611.00001",
            refs=(lotus, listed, reference("A Shared Root", "2501.33333", mentions=3)),
        ),
        paper(
            "b",
            "Sparse Attention for Long Context",
            "attn",
            group="fast",
            refs=(listed,),
        ),
        paper("c", "GRPO with Verifiable Rewards", "rl", group="rl", refs=(listed,)),
        groups=_GROUPS,
        **state,
    )


def _titles(rows: Iterable[Candidate]) -> list[str]:
    return [each.card.title for each in rows]


def test_reference_a_paper_keeps_returning_to_beats_one_that_all_list() -> None:
    shelf = Shelf(
        [
            outside("2504.22222", "A Paper Everyone Lists", days=400),
            outside("2407.11111", "LOTUS: Semantic Operators", days=400),
        ]
    )
    rows = shelf.judge(_library()).cited()
    assert _titles(rows)[0] == "LOTUS: Semantic Operators"
    assert rows[0].citing == {"task:a": 12}


def test_works_everyone_knows_are_kept_apart_from_recommendations() -> None:
    shelf = Shelf(
        [
            outside("2407.11111", "LOTUS: Semantic Operators", days=900),
            outside("2504.22222", "Attention Is All You Need", days=3000),
            outside("2501.33333", "Qwen9 Technical Report", days=100),
        ]
    )
    judge = shelf.judge(_library())
    assert _titles(judge.cited()) == ["LOTUS: Semantic Operators"]
    assert set(_titles(judge.classics())) == {
        "Attention Is All You Need",
        "Qwen9 Technical Report",
    }
    shelf.cards[0].views = 90_000
    assert _titles(shelf.judge(_library()).cited()) == []


def test_benchmark_used_in_the_experiments_counts_for_less() -> None:
    refs = tuple(
        reference(title, aid, mentions=5)
        for title, aid in (
            ("VideoBench", "2501.00001"),
            ("A Method for Videos", "2501.00002"),
        )
    )
    corpus = library(paper("v", "Long Video", "video", refs=refs), groups={})
    shelf = Shelf(
        [
            outside("2501.00001", "VideoBench: A Benchmark", days=300),
            outside("2501.00002", "A Method for Videos", days=300),
        ]
    )
    method, bench = shelf.judge(corpus).cited()
    assert method.card.title == "A Method for Videos"
    assert bench.score < method.score


def test_new_paper_is_judged_by_its_nearest_direction_not_the_average() -> None:
    shelf = Shelf(
        [
            outside("2612.00001", "Tree Drafts for Speculative Decoding", "spec"),
            outside("2612.00002", "Group Policy Rewards for Reasoning", "rl"),
            outside("2612.00003", "Where Birds Go in Winter", "bird"),
        ]
    )
    rows = {each.card.arxiv_id: each for each in shelf.judge(_library()).fresh()}
    assert rows["2612.00001"].theme == "fast"
    assert rows["2612.00001"].near == "task:a"
    assert rows["2612.00002"].theme == "rl"
    assert rows["2612.00003"].score < min(
        rows["2612.00001"].score, rows["2612.00002"].score
    )


def test_between_equally_relevant_papers_the_newer_comes_first() -> None:
    shelf = Shelf(
        [
            outside("2612.00001", "Tree Drafts, Older", "spec", days=20),
            outside("2612.00002", "Tree Drafts, Newer", "spec", days=1),
            outside("2609.00003", "Tree Drafts, Last Season", "spec", days=95),
        ]
    )
    rows = shelf.judge(_library()).fresh()
    assert _titles(rows) == ["Tree Drafts, Newer", "Tree Drafts, Older"]
    assert rows[0].among == (14, 1)


def test_citing_a_library_paper_or_sharing_references_lifts_a_new_paper() -> None:
    corpus = _library()
    cards = [
        outside("2612.00001", "Tree Drafts One", "spec"),
        outside("2612.00002", "Tree Drafts Two", "spec"),
        outside("2612.00003", "Tree Drafts Three", "spec"),
    ]
    cites = {
        "2612.00001": {"2411.99999"},
        "2612.00002": {"2407.11111", "2501.33333"},
        "2612.00003": {"2611.00001"},
    }
    direct, shared, unrelated = Shelf(cards, cites=cites).judge(corpus).fresh()
    assert direct.cites == ["task:a"]
    assert shared.shared == {"task:a": 2}
    assert unrelated.card.title == "Tree Drafts One"


def test_rejected_papers_and_muted_directions_never_appear() -> None:
    cards = [
        outside("2612.00001", "Tree Drafts", "spec"),
        outside("2612.00002", "Group Policy Rewards", "rl"),
        outside("2612.00003", "More Tree Drafts", "spec"),
    ]
    corpus = _library()
    corpus.taste.react(cards[0], "hide", "fast")
    edit(corpus, ProfileAction(action="mute", theme_id="rl"))
    assert _titles(Shelf(cards).judge(corpus).fresh()) == ["More Tree Drafts"]


def test_fewer_like_this_sinks_similar_papers_until_undone() -> None:
    cards = [
        outside("2612.00001", "Tree Drafts", "spec"),
        outside("2612.00002", "Group Policy Rewards", "rl"),
        outside("2612.00003", "More Tree Drafts", "spec"),
    ]
    corpus = _library()
    before = _titles(Shelf(cards).judge(corpus).fresh())
    assert before[-1] == "Group Policy Rewards"
    corpus.taste.react(cards[0], "less", "fast")
    assert _titles(Shelf(cards).judge(corpus).fresh()) == [
        "Group Policy Rewards",
        "More Tree Drafts",
    ]
    corpus.taste.react(cards[0], "undo", "fast")
    assert _titles(Shelf(cards).judge(corpus).fresh()) == before


def test_wanting_a_paper_brings_in_its_kind_from_outside_your_directions() -> None:
    drafts = [outside(f"2612.0000{i}", f"Tree Drafts {i}", "spec") for i in range(8)]
    video = outside("2612.00011", "Token Pruning for Long Videos", "video")
    corpus, shelf = _library(), Shelf([*drafts, video])

    def chosen() -> list[str]:
        return _titles(pick(shelf.judge(corpus).fresh(), 8))

    before = chosen()
    assert video.title not in before
    wanted = outside("2611.00009", "LongReel: Videos", "video")
    corpus.taste.react(wanted, "more", "")
    assert video.title in chosen()
    corpus.taste.react(wanted, "undo", "")
    assert chosen() == before


def test_one_wanted_paper_fills_at_most_a_third_of_a_shelf() -> None:
    def rows(month: str, **facts: Any) -> list[Candidate]:  # noqa: ANN401 -- 候选的可选字段
        cards = [outside(f"{month}.0000{i}", f"Paper {i}") for i in range(9)]
        return [
            Candidate(card, {}, {}, theme=f"t{i % 4}", **facts)
            for i, card in enumerate(cards)
        ]

    kind = rows("2612", liked=0.8, liked_key="arxiv:2611.00009", score=1)
    chosen = pick([*kind, *rows("2611", alike=0.6, score=0.7)], 8)
    assert sum(each.favoured for each in chosen) == 3  # noqa: PLR2004 -- 八篇的三分之一
    # 没有别的可选时仍然排满。
    assert len(pick(kind, 8)) == 8  # noqa: PLR2004 -- 要了八篇


def test_papers_shown_on_previous_days_give_way() -> None:
    cards = [
        outside("2612.00001", "Tree Drafts A", "spec"),
        outside("2612.00002", "Tree Drafts B", "spec"),
    ]
    judge = Shelf(cards).judge(_library(), shown={"arxiv:2612.00001": 1})
    assert _titles(judge.fresh()) == ["Tree Drafts B", "Tree Drafts A"]


def test_views_are_only_compared_between_papers_of_the_same_age() -> None:
    cards = [
        outside("2612.00001", "New", "spec", days=1, views=60),
        outside("2612.00002", "Also New", "spec", days=1, views=30),
        outside("2612.00003", "Barely Seen", "spec", days=1, views=3),
        outside("2401.00004", "Old", "spec", days=700, views=9000),
    ]
    judge = Shelf(cards).judge(_library())
    assert judge.of("2612.00001").heat == (1, 2)
    assert judge.of("2612.00002").heat == (2, 2)
    assert judge.of("2612.00003").heat is None
    assert judge.of("2401.00004").heat == (1, 1)


def test_old_papers_count_as_trending_only_when_they_are_on_the_list() -> None:
    cards = [
        outside("2612.00001", "Tree Drafts", "spec", views=60),
        outside("2401.00002", "Old Drafts", "spec", days=700, views=9000),
        outside("2401.00003", "Rediscovered Drafts", "spec", days=700, views=8000),
    ]
    shelf = Shelf(
        cards, hot=["2401.00003"], near={"task:a": ["2401.00002", "2612.00001"]}
    )
    rows = shelf.judge(_library()).trending()
    assert _titles(rows) == ["Rediscovered Drafts", "Tree Drafts"]
    assert rows[0].listed == ("hot", 1, 1)


def test_bridge_needs_both_directions_and_surveys_do_not_count() -> None:
    both = (
        "Speculative decoding with a draft model, trained by GRPO"
        " with verifiable rewards for reasoning."
    )
    cards = [
        outside("2612.00001", "Rewarding Good Drafts", both),
        outside("2612.00002", "A Survey of Drafts and Rewards", both),
        outside("2612.00003", "Tree Drafts", "spec"),
    ]
    (row,) = Shelf(cards).judge(_library()).bridges()
    assert row.card.title == "Rewarding Good Drafts"
    assert {row.theme, row.second} == {"fast", "rl"}


def test_no_direction_takes_more_than_its_share_unless_the_shelf_is_about_it() -> None:
    cards = [
        *(outside(f"2612.1000{i}", f"Drafts {i}", "spec") for i in range(9)),
        *(outside(f"2612.2000{i}", f"Rewards {i}", "rl", days=6) for i in range(9)),
    ]
    rows = Shelf(cards).judge(_library()).fresh()
    mixed = [each.theme for each in pick(rows, 8)]
    single = [each.theme for each in pick(rows, 8, mixed=False)]
    assert (mixed.count("fast"), mixed.count("rl")) == (4, 4)
    assert single.count("fast") > mixed.count("fast")


def test_single_direction_library_still_fills_the_shelf() -> None:
    corpus = library(paper("a", "Speculative Decoding", "spec"), groups={})
    cards = [outside(f"2612.1000{i}", f"Drafts {i}", "spec") for i in range(9)]
    assert len(pick(Shelf(cards).judge(corpus).fresh(), 8)) == 8  # noqa: PLR2004 -- 要了八篇


def test_shelf_stays_short_rather_than_fill_up_with_weak_candidates() -> None:
    cards = [
        outside("2612.00001", "Tree Drafts for Speculative Decoding", "spec"),
        outside("2612.00002", "Where Birds Go in Winter", "bird"),
    ]
    rows = Shelf(cards).judge(_library()).fresh()
    assert _titles(pick(rows, 8)) == ["Tree Drafts for Speculative Decoding"]
    assert pick(rows, 8, taken={each.card.key for each in rows}) == []


def test_empty_library_and_unreadable_dates_do_not_break_ranking() -> None:
    card = outside("2612.00001", "Tree Drafts", "spec")
    odd = card.model_copy(update={"arxiv_id": "2612.00002", "published": "soon"})
    judge = Shelf([card, odd]).judge(library(groups={}))
    assert judge.of("2612.00002").age is None
    assert _titles(judge.fresh()) == ["Tree Drafts"]
    assert judge.cited() == judge.bridges() == []


def test_one_paper_keeps_its_own_score_in_every_list() -> None:
    cards = [
        outside("2612.00001", "Tree Drafts", "spec", days=9, views=60),
        outside("2612.00002", "Group Policy Rewards", "rl", days=9, views=30),
    ]
    judge = Shelf(cards, hot=["2612.00002"]).judge(_library())
    fresh = judge.fresh()
    before = [each.score for each in fresh]
    judge.trending()
    judge.bridges()
    assert [each.score for each in fresh] == before
