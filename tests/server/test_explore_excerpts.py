"""一页原文切成能单独引用的一条条：正文一句一条，表格一行一条，读不通的不给。"""

from __future__ import annotations

from texlate.server.evidence import TABLES, Pages
from texlate.server.explore.editor.excerpts import Excerpt, cut

_PROSE = """\
3.2 Verification Cost
We verify every branch of the tree in one pass, following Chen et al. (2023) and
the cost model in Eq. 4. The verifier is self-attention only, e.g. it has no feed-
forward layers. This saves 2.3 GB of memory on a single A100.
"""
_TABLE = """\
Table 2: Accuracy and latency of every drafter we compare on code.
Method          Accuracy    Latency
TreeDraft           71.2        412
Vanilla             70.8        950
"""


def _texts(*pages: str) -> list[str]:
    found = Pages(dict(enumerate(pages, 1)))
    return [each.text for each in cut(found, found.pages)]


def test_prose_is_cut_into_whole_sentences() -> None:
    assert _texts(_PROSE) == [
        (
            "We verify every branch of the tree in one pass, following Chen et al."
            " (2023) and the cost model in Eq. 4."
        ),
        "The verifier is self-attention only, e.g. it has no feedforward layers.",
        "This saves 2.3 GB of memory on a single A100.",
    ]


def test_a_section_title_explains_the_sentence_below_it() -> None:
    (first, *rest) = cut(Pages({1: _PROSE}), [1])
    assert (first.page, first.lead) == (1, "3.2 Verification Cost")
    assert {each.lead for each in rest} == {""}


def test_words_broken_at_the_line_end_follow_the_papers_own_spelling() -> None:
    later = "A feed-forward layer is slow. Every feed-forward layer costs memory twice."
    assert _texts(_PROSE, later)[1].endswith("it has no feed-forward layers.")


def test_a_table_is_cut_into_rows_headed_by_its_columns() -> None:
    title, *rows = cut(Pages({1: _TABLE}), [1])
    assert title.text.startswith("Table 2: Accuracy and latency")
    assert rows == [
        Excerpt(1, "TreeDraft  71.2  412", "Method  Accuracy  Latency"),
        Excerpt(1, "Vanilla  70.8  950"),
    ]


def test_tables_listed_below_a_two_column_page_are_read_too() -> None:
    body = "We compare all of the drafters on the same set of prompts."
    page = f"{body}\n{TABLES}\nTreeDraft  71.2  412"
    assert _texts(page) == [body, "TreeDraft  71.2  412"]


def test_labels_inside_a_figure_are_not_sentences() -> None:
    page = "Draft\nmodel\nverify all\nthe branches\nin one\npass now\n\n" + _PROSE
    assert _texts(page) == _texts(_PROSE)


def test_only_the_chosen_pages_are_cut_in_order() -> None:
    pages = Pages(
        {
            1: "The first page says one thing.",
            2: "The second page says another thing.",
            3: "The third page says a third thing.",
        }
    )
    assert [each.page for each in cut(pages, [3, 1])] == [1, 3]


def test_every_excerpt_can_be_found_on_its_page() -> None:
    pages = Pages({1: _PROSE, 2: "Method  Acc  Lat\nTreeDraft  71.2  412"})
    found = cut(pages, pages.pages)
    assert len(found) == 4  # noqa: PLR2004 -- 三句正文，一行表格
    assert all(pages.locate(each.text, each.page) == each.page for each in found)
