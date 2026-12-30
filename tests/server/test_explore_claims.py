"""没有编号的参考文献按标题认领 arXiv 论文。"""

from __future__ import annotations

import pytest
from explore_library import outside, reference
from explore_upstream import Upstream, atom

from texlate.server.explore.claims import claim, claimed
from texlate.server.explore.references import Reference

_REFINE = "Self-refine: iterative refinement"


def _by(author: str, title: str, year: int = 2024) -> Reference:
    return Reference(key=f"title:{title}", title=title, year=year, authors=author)


@pytest.mark.asyncio
async def test_titles_match_whatever_their_punctuation_and_misses_are_remembered() -> (
    None
):
    upstream = Upstream(
        arxiv=lambda _: atom(
            ("2303.17651", "Self-Refine: Iterative Refinement", "2023-03-30"),
            ("2405.00001", "Something Else", "2024-05-01"),
        )
    )
    sources = upstream.sources()
    refs = [reference(_REFINE), reference("Mastering the game of Go")]
    await claim(sources, refs, limit=10)
    assert claimed(sources.cache, _REFINE) == "2303.17651"
    assert claimed(sources.cache, "Mastering the game of Go") == ""
    await claim(sources, refs, limit=10)
    assert len(upstream.asked) == 1


@pytest.mark.asyncio
async def test_method_name_with_a_formula_does_not_get_in_the_way() -> None:
    upstream = Upstream(
        arxiv=lambda _: atom(
            (
                "2306.14048",
                "H$_2$O: Heavy-Hitter Oracle for Fast Inference",
                "2023-06-24",
            )
        )
    )
    sources = upstream.sources()
    title = "H2o: Heavy-hitter oracle for fast inference"
    await claim(sources, [reference(title)], limit=10)
    asked = upstream.asked[0].params["search_query"]
    assert asked == 'ti:"Heavy-hitter oracle for fast inference"'
    assert claimed(sources.cache, title) == "2306.14048"


@pytest.mark.asyncio
async def test_already_known_papers_are_claimed_without_asking() -> None:
    upstream = Upstream()
    sources = upstream.sources()
    sources._remember([outside("2303.17651", "Self-Refine: Iterative Refinement")])  # noqa: SLF001 -- 直接备好缓存
    await claim(sources, [reference(_REFINE)], limit=10)
    assert claimed(sources.cache, _REFINE) == "2303.17651"
    assert upstream.asked == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("author", "year", "expected"),
    [
        ("Patel", 2024, "2407.11418"),
        ("Liana Patel", 2023, "2407.11418"),
        ("Smith", 2024, ""),
        ("Patel", 2019, ""),
    ],
)
async def test_renamed_paper_is_recognised_by_method_author_and_year(
    author: str, year: int, expected: str
) -> None:
    title = "Lotus: Enabling semantic queries over tables"
    upstream = Upstream(
        arxiv=lambda request: (
            atom()
            if "ti:" in request.url.params["search_query"]
            else atom(
                ("2407.11418", "Semantic Operators for Data", "2024-07-16"),
                about="LOTUS runs semantic queries over many tables.",
                author="Liana Patel",
            )
        )
    )
    sources = upstream.sources()
    await claim(sources, [_by(author, title, year)], limit=10)
    assert claimed(sources.cache, title) == expected


@pytest.mark.asyncio
async def test_long_lists_are_worked_through_over_several_days() -> None:
    upstream = Upstream(arxiv=lambda _: atom())
    sources = upstream.sources()
    refs = [
        reference(f"A Paper About Topic {word}") for word in ("One", "Two", "Three")
    ]
    for _ in range(3):
        await claim(sources, refs, limit=1)
    asked = [url.params["search_query"] for url in upstream.asked]
    assert [query.rsplit(" ", 1)[1] for query in asked] == ['One"', 'Two"', 'Three"']


@pytest.mark.asyncio
async def test_failed_request_is_not_mistaken_for_a_missing_paper() -> None:
    upstream = Upstream()
    sources = upstream.sources()
    await claim(sources, [reference(_REFINE)], limit=10)
    upstream.handlers["arxiv"] = lambda _: atom(
        ("2303.17651", "Self-Refine: Iterative Refinement", "2023-03-30")
    )
    await claim(sources, [reference(_REFINE)], limit=10)
    assert claimed(sources.cache, _REFINE) == "2303.17651"
