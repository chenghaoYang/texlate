"""出处的核对：按编号引用、查无原文的怎么标，数怎样才算写在引文里。"""

from __future__ import annotations

from typing import Any

import pytest

from texlate.server.evidence import Pages
from texlate.server.explore.blockio import Checked, Sources, check_block, guide
from texlate.server.explore.numerals import claimed, numerals, stated
from texlate.server.schemas.blocks import MAX_CITES, Cite, iter_cites

FAST, SLOW, OUTSIDE = "task:fast", "task:slow", "arxiv:2501.00001"
SPEED = "The student encodes 256 frames at 5.8 FPS, 35% faster than the teacher."
ROW = "Student (ours)  5.8  60.9"
PAGE = f"{SPEED}\nModel  FPS  Accuracy\nTeacher  4.3  61.2\n{ROW}\n"
ABSTRACT = "We cut the cost of long videos by three times."


def cite(paper: str, page: int | None, quote: str) -> Cite:
    return Cite(paper=paper, page=page, quote=quote, found=True)


NUMBERED = Sources(
    papers={FAST: Pages({4: PAGE}), OUTSIDE: Pages({0: ABSTRACT})},
    known={SLOW},
    figures={(FAST, "3")},
    evidence={
        "E1": cite(FAST, 4, SPEED),
        "E2": cite(FAST, 4, ROW),
        "E3": cite(OUTSIDE, None, ABSTRACT),
        "E4": cite(SLOW, 7, "It needs 21 days on eight H100 GPUs."),
    },
    aliases={"论文1": FAST, "论文2": SLOW, "论文3": OUTSIDE},
    strict=True,
)


def check(**record: Any) -> Checked:  # noqa: ANN401 -- 一个 JSON 对象
    return check_block(record, NUMBERED)


def prose(text: str) -> tuple[str, list[int | None], int]:
    checked = check(type="prose", text=text)
    assert checked.block is not None
    pages = [item.page for item in checked.block.cites]
    return checked.block.text, pages, checked.dropped


class TestNumberedEvidence:
    def test_marks_become_footnotes_in_reading_order(self) -> None:
        text, pages, dropped = prose("快 35%[E1]，要训 21 天 [E4, E1]。只看摘要【E3】")
        assert text == "快 35%[1]，要训 21 天[2][1]。只看摘要[3]"
        assert pages == [4, 7, None]
        assert dropped == 0

    def test_a_mark_after_the_full_stop_still_belongs_to_that_sentence(self) -> None:
        checked = check(type="prose", text="快 35%。[E1]准确率 60.9。 [E2]")
        assert checked.block is not None
        assert checked.block.text == "快 35%[1]。准确率 60.9[2]。"
        assert [item.numbers for item in checked.block.cites] == [True, True]
        copied = [{"paper": FAST, "page": 4, "quote": quote} for quote in (SPEED, ROW)]
        text = "快 35%。[1]准确率 60.9。[2]"
        checked = check(type="prose", text=text, cites=copied)
        assert checked.block is not None
        assert [item.numbers for item in checked.block.cites] == [True, True]

    @pytest.mark.parametrize("kind", ["prose", "callout"])
    def test_a_sentence_without_a_source_keeps_a_mark_that_says_so(
        self, kind: str
    ) -> None:
        checked = check(type=kind, text="快 35%[E1]，更准[E9]。")
        assert checked.block is not None
        assert checked.block.text == "快 35%[1]，更准[2]。"
        assert [
            (item.found, item.numbers, item.page, item.quote)
            for item in checked.block.cites
        ] == [(True, True, 4, SPEED), (False, False, None, "")]
        assert checked.dropped == 0

    def test_a_bar_without_a_source_is_removed_and_counted(self) -> None:
        bars = [
            {"label": "a", "value": 5.8, "cite": "E1"},
            {"label": "b", "value": 60.9, "cite": "E2"},
            {"label": "c", "value": 1, "cite": "E9"},
        ]
        checked = check(type="bars", title="t", items=bars)
        assert checked.block is not None
        assert [bar.label for bar in checked.block.items] == ["a", "b"]
        assert checked.dropped == 1

    def test_a_cell_left_without_a_source_is_not_one_whose_source_is_wrong(
        self,
    ) -> None:
        cells = [
            {"text": "没看到单独对照", "cite": ""},
            {"text": "两篇都没有说", "cite": "E9"},
            {"text": "准确率 60.9", "cite": ""},
        ]
        checked = check(
            type="table",
            columns=[{"label": name} for name in "abc"],
            rows=[{"label": "代价", "cells": cells}],
        )
        assert checked.block is not None
        [row] = checked.block.rows
        assert [cell.text for cell in row.cells] == [
            "没看到单独对照",
            "两篇都没有说",
            "",
        ]
        assert row.cells[0].cite is None
        assert row.cells[1].cite is not None
        assert not row.cells[1].cite.found
        assert checked.dropped == 1

    def test_too_many_citations_do_not_cost_the_whole_paragraph(self) -> None:
        marks = [f"[{number}]" for number in range(1, MAX_CITES + 2)]
        copied = [{"paper": FAST, "page": 4, "quote": SPEED}] * len(marks)
        checked = check(type="prose", text="快 35%" + "".join(marks), cites=copied)
        assert checked.block is not None
        assert len(checked.block.cites) == MAX_CITES
        assert checked.block.text == "快 35%" + "".join(marks[:-1])
        assert checked.dropped == 0

    @pytest.mark.parametrize(
        "block",
        [
            {
                "type": "timeline",
                "items": [
                    {"date": "2025", "title": "a", "detail": "快 35%", "cite": "E1"},
                    {"date": "2026", "title": "b", "detail": "快 90%", "cite": "E1"},
                ],
            },
            {
                "type": "tree",
                "root": {
                    "label": "r",
                    "detail": "快 35%",
                    "cite": "E1",
                    "children": [{"label": "s", "detail": "快 90%", "cite": "E1"}],
                },
            },
            {
                "type": "papers",
                "items": [
                    {"paper": "论文1", "reason": "快 35%", "cite": "E1"},
                    {"paper": "论文1", "reason": "快 90%", "cite": "E1"},
                ],
            },
        ],
        ids=lambda block: block["type"],
    )
    def test_events_branches_and_picks_lead_back_to_the_text(
        self, block: dict[str, Any]
    ) -> None:
        checked = check(title="t", **block)
        assert checked.block is not None
        found = [(item.page, item.numbers) for item in iter_cites(checked.block)]
        assert found == [(4, True), (4, False)]

    def test_short_names_become_paper_keys_and_stray_marks_become_the_source(
        self,
    ) -> None:
        checked = check(
            type="timeline",
            title="两步",
            items=[
                {
                    "date": "2025",
                    "title": "a",
                    "detail": "先压缩 [E1]",
                    "paper": "论文1",
                },
                {"date": "2026", "title": "b", "detail": "再蒸馏", "paper": "论文9"},
            ],
        )
        assert checked.block is not None
        first, second = checked.block.items
        assert (first.paper, first.detail) == (FAST, "先压缩")
        assert first.cite.quote == SPEED
        assert (second.paper, second.cite) == ("", None)

    def test_a_quote_that_is_not_in_the_paper_is_shown_as_not_found(self) -> None:
        """抄来的原话留给读者看；页码是助手自己说的，不留。"""
        made_up = {"paper": FAST, "page": 4, "quote": "90% faster than the teacher"}
        unused = {"paper": FAST, "page": 4, "quote": "never mentioned"}
        checked = check(type="prose", text="快 90%[1]。", cites=[made_up, unused])
        assert checked.block is not None
        assert checked.block.text == "快 90%[1]。"
        assert checked.block.cites == [Cite(paper=FAST, quote=made_up["quote"])]
        stranger = made_up | {"paper": "task:nobody"}
        items = [
            {"date": "2026", "title": "蒸馏", "detail": "快 90%", "cite": stranger}
        ]
        checked = check(type="timeline", title="t", items=items * 2)
        assert checked.block is not None
        assert checked.block.items[0].cite == Cite(quote=made_up["quote"])

    def test_a_story_built_by_the_program_drops_what_it_cannot_find(self) -> None:
        sources = Sources(papers=NUMBERED.papers, evidence=NUMBERED.evidence)
        record = {"type": "prose", "text": "快 35%[E1]，更准[E9]。"}
        checked = check_block(record, sources)
        assert checked.block is not None
        assert checked.block.text == "快 35%[1]，更准。"
        assert len(checked.block.cites) == checked.dropped == 1

    def test_a_quotation_always_shows_words_that_are_in_the_paper(self) -> None:
        checked = check(type="quote", text="35% faster, amazingly", cite="E1")
        assert checked.block is not None
        assert checked.block.text == SPEED
        checked = check(type="quote", text="35% faster than the teacher", cite="E1")
        assert checked.block is not None
        assert checked.block.text == "35% faster than the teacher"

    def test_quotes_from_an_abstract_carry_no_page(self) -> None:
        copied = {"paper": "论文3", "page": 1, "quote": "the cost of long videos"}
        checked = check(
            type="stats", items=[{"value": "3 倍", "label": "成本", "cite": copied}]
        )
        assert checked.block is not None
        (item,) = checked.block.items
        assert (item.cite.found, item.cite.page, item.cite.paper) == (
            True,
            None,
            OUTSIDE,
        )

    def test_the_model_is_never_shown_two_ways_to_cite(self) -> None:
        copied, numbered = guide(), guide(numbered=True)
        for mark in ('"quote":', '"page":', '"cites":'):
            assert mark in copied
            assert mark not in numbered
        for mark in ('"cite":"E3"', "[E3]"):
            assert mark not in copied
            assert mark in numbered


@pytest.mark.parametrize(
    ("claim", "text", "same"),
    [
        ("80 亿", "an 8B model", True),
        ("1.3M", "1,300,000 samples", True),
        ("32K", "a window of 32768 tokens", True),
        (".88", "ρ = 0.88", True),
        ("4 倍", "four times cheaper", True),
        ("21 天", "twenty-one days", True),
        ("20", "10,20,30", True),
        ("1000万", "a 10-million row table", True),
        ("3 千万", "30M samples", True),
        ("0.204 秒", "takes 204.0 ms", True),
        ("快 2.36 倍", "FA2 7.923 ETA 3.351 2.36", True),
        ("降低 34.6%", "532.3 (-34.6%)", True),
        ("降到 1/728", "a 728x cost saving", True),
        ("降到 1/728", "728 times cheaper", True),
        ("降到 1/728", "1/728 of the cost", True),
        ("20", "10–20 runs", True),
        ("3", "Qwen3 is the base", False),
        ("35%", "about 34.6%", False),
        ("没有数", "12 runs", False),
    ],
)
def test_numbers_are_compared_by_value_not_by_spelling(
    claim: str, text: str, *, same: bool
) -> None:
    assert stated(numerals(claim), numerals(text)) is same


@pytest.mark.parametrize(
    ("claim", "text"),
    [
        ("8 万", "a context of 8K tokens"),
        ("8B", "a model with 8M parameters"),
        ("5 亿", "5 billion tokens"),
        ("35 倍", "35% faster"),
        ("204 秒", "takes 204 ms"),
        ("16%", "16 GB of cache"),
        ("100%", "as shown in Table 1"),
        ("50%", "half a day"),
        ("5%", "a 0.05 learning rate"),
        ("1", "on 100 videos"),
        ("+3.2", "changes by -3.2 points"),
        ("1/728", "a 329x cost saving"),
        ("1/728", "we label 728 samples"),
        ("1/728", "a 728-dimensional embedding"),
    ],
)
def test_the_same_digits_in_another_unit_or_direction_do_not_count(
    claim: str, text: str
) -> None:
    """量级、单位或正负不同，数写得一样也不是一回事。"""
    assert not stated(numerals(claim), numerals(text))


def test_figures_inside_a_name_are_not_claims() -> None:
    names = "INTELLECT-4 接 InternVL3-8B 和 Qwen3，"
    assert [number.value for number in claimed(names + "快 1.5 倍")] == [1.5]


def test_a_date_or_a_ratio_is_not_read_as_a_fraction() -> None:
    values = [number.value for number in claimed("2026/1/30 起，每 11/16 张")]
    assert values == [2026, 1, 30, 11, 16]
    (part,) = claimed("成本降到 1/728，")
    assert (part.value, part.kind, part.text) == (728, "times", "1/728")
