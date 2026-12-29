"""出处与数值的核对：按编号引用、折线与热图、没有依据的数怎么处理。"""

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

    def test_a_number_that_does_not_exist_is_removed_and_counted(self) -> None:
        assert prose("快 35%[E1]，更准[E9]。") == ("快 35%[1]，更准。", [4], 1)
        bars = [
            {"label": "a", "value": 5.8, "cite": "E1"},
            {"label": "b", "value": 60.9, "cite": "E2"},
            {"label": "c", "value": 1, "cite": "E9"},
        ]
        checked = check(type="bars", title="t", items=bars)
        assert checked.block is not None
        assert [bar.label for bar in checked.block.items] == ["a", "b"]
        assert checked.dropped == 1

    def test_too_many_citations_do_not_cost_the_whole_paragraph(self) -> None:
        marks = [f"[{number}]" for number in range(1, MAX_CITES + 2)]
        copied = [{"paper": FAST, "page": 4, "quote": SPEED}] * len(marks)
        checked = check(type="prose", text="快 35%" + "".join(marks), cites=copied)
        assert checked.block is not None
        assert len(checked.block.cites) == MAX_CITES
        assert checked.block.text == "快 35%" + "".join(marks[:-1])
        assert checked.dropped == 0

    def test_a_warning_cites_like_prose(self) -> None:
        text = "只比教师快 35%[E1]，更准[E9]。"
        checked = check(type="callout", tone="warning", text=text)
        assert checked.block is not None
        assert checked.block.text == "只比教师快 35%[1]，更准。"
        assert [(item.page, item.numbers) for item in checked.block.cites] == [
            (4, True)
        ]
        assert checked.dropped == 1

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


class TestNumbersNeedASource:
    def test_a_figure_without_support_is_dropped_once(self) -> None:
        items = [
            {"value": "35%", "label": "句子里就有", "cite": "E1"},
            {"value": "61.2", "label": "同一页的表里有", "cite": "E1"},
            {"value": "41%", "label": "没写过", "cite": "E1"},
            {"value": "2×", "label": "没给出处"},
            {"value": "更稳", "label": "不是数", "cite": "E1"},
        ]
        checked = check(type="stats", items=items)
        assert checked.block is not None
        assert [(item.value, item.cite.numbers) for item in checked.block.items] == [
            ("35%", True),
            ("61.2", False),
            ("更稳", False),
        ]
        assert checked.dropped == len(items) - len(checked.block.items)

    def test_a_chart_left_with_one_bar_is_not_drawn(self) -> None:
        bars = [
            {"label": "a", "value": 5.8, "cite": "E1"},
            {"label": "b", "value": 9.9, "cite": "E1"},
        ]
        lost = check(type="bars", title="t", items=bars)
        assert lost == Checked(None, 1, unfounded=True)

    def test_a_curve_is_backed_when_the_page_prints_every_point(self) -> None:
        def line(*ys: float) -> Checked:
            points = [{"x": x, "y": y} for x, y in enumerate(ys, 1)]
            series = [{"name": "a", "points": points}]
            return check(type="lines", title="t", series=series, cite="E2")

        printed = line(4.3, 5.8, 60.9)
        assert printed.block is not None
        assert printed.block.cite.numbers
        partly = line(4.3, 5.8, 77)
        assert partly.block is not None
        assert [point.y for point in partly.block.series[0].points] == [4.3, 5.8]
        assert partly.dropped == 1
        assert line(1.23, 4.56).block is None

    def test_grid_and_table_cells_without_support_are_emptied(self) -> None:
        grid = check(
            type="heatmap",
            title="t",
            x_labels=["FPS", "准确率"],
            y_labels=["老师", "学生"],
            values=[[4.3, 61.2], [5.8, 99]],
            cite="E2",
        )
        assert grid.block is not None
        assert grid.block.values == [[4.3, 61.2], [5.8, None]]
        mostly_made_up = check(
            type="heatmap",
            title="t",
            x_labels=["a", "b", "c"],
            y_labels=["d"],
            values=[[4.3, 98, 99]],
            cite="E2",
        )
        assert mostly_made_up.block is None
        cells = [
            {"text": "快 35%", "cite": "E1"},
            {"text": "99.9%", "cite": "E1"},
            {"text": "InternVL3-8B 作老师"},
        ]
        table = check(
            type="table", columns=[{"label": "x"}] * 3, rows=[{"cells": cells}]
        )
        assert table.block is not None
        assert [cell.text for cell in table.block.rows[0].cells] == [
            "快 35%",
            "",
            "InternVL3-8B 作老师",
        ]
        assert (grid.dropped, table.dropped) == (1, 1)

    def test_a_footnote_says_whether_the_numbers_before_it_are_in_the_quote(
        self,
    ) -> None:
        checked = check(
            type="prose",
            text="两篇思路相反。快 35%[E1]，准确率 72%[E2]；训练要 21 天[E4]，很贵[E1]。",
        )
        assert checked.block is not None
        assert [item.numbers for item in iter_cites(checked.block)] == [
            True,
            False,
            True,
        ]


@pytest.mark.parametrize(
    ("claim", "text", "same"),
    [
        ("80 亿", "an 8B model", True),
        ("1.3M", "1,300,000 samples", True),
        (".88", "ρ = 0.88", True),
        ("4 倍", "four times cheaper", True),
        ("21 天", "twenty-one days", True),
        ("20", "10,20,30", True),
        ("1000万", "a 10-million row table", True),
        ("3 千万", "30M samples", True),
        ("0.204 秒", "takes 204.0 ms", True),
        ("快 2.36 倍", "FA2 7.923 ETA 3.351 2.36", True),
        ("降低 34.6%", "532.3 (-34.6%)", True),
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
