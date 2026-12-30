"""引文的上下文：在译本里找到引文那一段，前后文照原文，译文只取引文那几句。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import pytest
from dual_kit import marked, write_dual

from texlate.server.explore.context import context_of
from texlate.server.explore.passages import Translation
from texlate.server.schemas.passage import PassageContext

if TYPE_CHECKING:
    from pathlib import Path


def _found(
    folder: Path,
    quote: str,
    *chunks: dict[str, Any],
    page: int = 1,
    **pages: dict[str, int],
) -> PassageContext | None:
    return context_of(Translation(write_dual(folder, [*chunks], **pages)), quote, page)


def test_a_quote_comes_with_its_surroundings_and_its_own_translation(
    tmp_path: Path,
) -> None:
    found = _found(
        tmp_path,
        "It reaches 91.3% on all tasks.",
        {
            "en": "We train one model. It reaches 91.3% on all tasks. That took a day.",
            "zh": "我们训练了一个模型。它在全部任务上达到 91.3%。训练用了一天。",
        },
    )
    assert found == PassageContext(
        before="We train one model. ",
        quote="It reaches 91.3% on all tasks.",
        after=" That took a day.",
        translation="它在全部任务上达到91.3%。",
    )


def test_a_clause_is_shown_inside_its_sentence_without_repeated_punctuation(
    tmp_path: Path,
) -> None:
    sentence = {"en": "The small model (87M) reaches 91.3%, the best so far.", "zh": ""}
    found = _found(tmp_path, "(87M) reaches 91.3%", sentence)
    assert found
    assert found.before + found.quote + found.after == sentence["en"]
    assert (found.before, found.after) == ("The small model ", ", the best so far.")


def test_citations_formulas_and_broken_lines_do_not_hide_a_quote(
    tmp_path: Path,
) -> None:
    """页面上有引用编号、斜体字母和行末断开的词，译本里没有。"""
    text = (
        "This acceleration saves [[MATH_1]] steps on state-of-the-art models[[CITE_1]]."
    )
    found = _found(
        tmp_path,
        "This acceler-\nation saves 𝑘 = 4 steps on state-of-\nthe-art models [12, 31].",
        marked(f"{text} More follows.", side="en", MATH_1="$k=4$", CITE_1=r"~\cite{a}"),
    )
    assert found
    assert found.quote == (
        "This acceleration saves 𝑘 = 4 steps on state-of-the-art models [12, 31]."
    )
    assert found.after == " More follows."


@pytest.mark.parametrize(
    ("page", "after"), [(1, " Abstract."), (6, " Results."), (7, " Results.")]
)
def test_the_same_words_are_looked_for_on_the_cited_page_first(
    tmp_path: Path, page: int, after: str
) -> None:
    """段落记的是开头那一页，引文可能已经翻到下一页。"""
    same = "It reaches 91.3% on all tasks."
    chunks = [{"en": f"{same} {rest}"} for rest in ("Abstract.", "Results.")]
    places = {"s0": {"o": 1}, "s1": {"o": 6}}
    found = _found(tmp_path, same, *chunks, page=page, **places)
    assert found
    assert found.after == after


def test_a_paragraph_whose_page_is_off_is_still_found(tmp_path: Path) -> None:
    chunk = {"en": "It reaches 91.3% on all tasks."}
    assert _found(tmp_path, chunk["en"], chunk, page=5, s0={"o": 2})


@pytest.mark.parametrize(
    ("quote", "chunk"),
    [
        ("LLM cost ↓  64.5  63.9", {"en": "LLM calls drop from 64.5 to 63.9 a task."}),
        ("Ours 91.3 88.1 70.2", {"kind": "table_text", "en": "Ours 91.3 88.1 70.2"}),
        ("— | —", {"en": "Nothing in common."}),
    ],
)
def test_a_table_row_is_not_mistaken_for_a_sentence(
    tmp_path: Path, quote: str, chunk: dict[str, Any]
) -> None:
    """碰巧有几个相同的词和数不算同一处；表格里的一行看原文的截图更清楚。"""
    assert _found(tmp_path, quote, chunk) is None


def test_a_sentence_left_in_the_original_has_no_translation(tmp_path: Path) -> None:
    text = "It reaches 91.3% on all tasks."
    found = _found(tmp_path, text, {"en": text, "zh": text})
    assert found
    assert not found.translation
