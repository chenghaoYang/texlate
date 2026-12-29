"""从逐页文字认出论文的骨架。"""

from __future__ import annotations

import pytest

from texlate.server.explore.sections import outline

_BODY = "We study how small models learn from large ones in practice.\n" * 4


def test_each_page_is_labelled_with_every_part_it_touches() -> None:
    found = outline(
        {
            1: f"A Title\nAbstract\n{_BODY}\n1 Introduction\n{_BODY}",
            2: f"2 Related Work\n{_BODY}\n3 Frame Distillation\n{_BODY}",
            3: _BODY,
            4: f"4 Experiments\n4.1 Training Methods\n{_BODY}",
            5: f"5 Conclusion and Limitations\n{_BODY}\nReferences\n[1] A. Author.",
            6: f"A Prompt Details\n{_BODY}",
        }
    )
    assert found.kinds[1] == {"opening"}
    assert found.kinds[2] == {"related", "method"}
    assert found.kinds[3] == {"method"}
    assert found.kinds[4] == {"results"}
    assert found.kinds[5] == {"closing", "references"}
    assert found.kinds[6] == {"appendix"}
    assert found.pages("closing", "appendix") == [5, 6]


def test_text_carried_over_from_the_page_before_keeps_its_part() -> None:
    found = outline(
        {
            1: f"1 Introduction\n{_BODY}",
            2: f"{_BODY}\n2 Method\n{_BODY}",
            3: f"Published as a conference paper\n3 Experiments\n{_BODY}",
        }
    )
    assert found.kinds == {1: {"opening"}, 2: {"opening", "method"}, 3: {"results"}}


@pytest.mark.parametrize(
    "heading",
    [
        "4 Experiments",
        "4\n\nExperiments",
        "IV. EXPERIMENTS",
        "4 E XPERIMENTS",
        "Experiments",
        "4. Experiments and Results",
    ],
)
def test_headings_are_read_however_the_page_was_typeset(heading: str) -> None:
    pages = {1: f"1 Introduction\n{_BODY}", 2: f"{heading}\n{_BODY}"}
    assert "results" in outline(pages).kinds[2]


@pytest.mark.parametrize(
    "line",
    [
        "1 Google Research, 2 Boston University",
        "3 results were removed because the judge could not decide on them.",
        "4 GPT-4o 71.2 65.3 88.0",
        "2 Experiments show that this holds,",
    ],
)
def test_lines_that_only_look_like_headings_change_nothing(line: str) -> None:
    pages = {1: f"1 Introduction\n{_BODY}", 2: f"{line}\n{_BODY}"}
    assert outline(pages).kinds[2] == {"opening"}


def test_a_contents_page_does_not_move_the_paper_into_its_appendix() -> None:
    names = ("Introduction", "Method", "Experiments", "Conclusion", "References")
    listed = "\n".join(f"{n} {name}" for n, name in enumerate(names * 3, 1))
    found = outline({1: "Abstract", 2: listed, 3: _BODY})
    assert found.kinds[3] == {"opening"}


def test_exhibits_are_known_by_the_page_that_carries_their_caption() -> None:
    found = outline(
        {
            1: "Figure 1: Overview.\nAs Table 2 shows, it works.",
            2: "Table 2: Latency.\nTable 3. Accuracy.\nFig. A1: More.",
        }
    )
    assert found.exhibits == {1: ("图 1",), 2: ("表 2", "表 3", "图 A1")}
