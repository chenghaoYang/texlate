"""封面图案参数。"""

from __future__ import annotations

import pytest

from texlate.server.schemas.art import HUES, art_of
from texlate.server.schemas.explore import PaperCard


@pytest.mark.parametrize(
    ("title", "motif"),
    [
        ("Sparse Attention for Long Context Transformers", "lattice"),
        ("SWE-Agent: Agents for Software Engineering", "orbit"),
        ("Low-Rank Quantization of Vision Transformers", "strata"),
        ("Direct Preference Optimization", "terrain"),
        ("A Survey of Benchmarks", "field"),
    ],
)
def test_motif_follows_the_most_specific_topic(title: str, motif: str) -> None:
    assert art_of("arxiv:1", title).motif == motif


def test_same_paper_always_gets_the_same_cover() -> None:
    card = PaperCard(key="arxiv:2408.03314", title="Scaling Test-Time Compute")
    assert card.art == PaperCard.model_validate_json(card.model_dump_json()).art
    assert card.art.hue in HUES


def test_theme_colour_wins_over_the_motif_default() -> None:
    theme = HUES[5]
    assert art_of("arxiv:1", "Attention", hue=theme).hue == theme
