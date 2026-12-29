"""名篇的惯用叫法：按题目查，写法略有出入也认得。"""

from __future__ import annotations

import pytest

from texlate.server.explore.excerpt import nickname
from texlate.server.explore.known import _KNOWN, known_name


@pytest.mark.parametrize(
    ("title", "name"),
    [
        (
            "Learning Transferable Visual Models From Natural Language Supervision",
            "CLIP",
        ),
        ("Attention is all you need", "Transformer"),
        (
            "Score-based generative modeling through stochastic differential equations",
            "Score SDE",
        ),
        ("An image is worth 16×16 words", ""),
        ("Attention Is Not All You Need", ""),
        ("", ""),
    ],
)
def test_a_famous_paper_goes_by_the_name_people_use(title: str, name: str) -> None:
    assert known_name(title) == name


def test_the_table_only_lists_papers_whose_title_does_not_name_them() -> None:
    assert [title for title, name in _KNOWN.items() if nickname(title) == name] == []
