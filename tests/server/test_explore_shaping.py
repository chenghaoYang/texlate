"""助手把块写得不规矩时：修得好的照样画，修不好的只丢那一项，并且说得清丢了什么。"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest

from texlate.server.evidence import Pages
from texlate.server.explore.blockio import Checked, Sources, check_block
from texlate.server.schemas.blocks import Cite, iter_cites

PAPER = "task:t1"
STATED = "Our method reaches 71.2 on MATH and 85.4 on GSM8K in 2024."
SOURCES = Sources(
    papers={PAPER: Pages({1: STATED})},
    current=PAPER,
    evidence={"E1": Cite(paper=PAPER, page=1, quote=STATED, found=True)},
    strict=True,
)


def check(*, strict: bool = True, **record: Any) -> Checked:  # noqa: ANN401 -- 块的任意字段
    return check_block(record, replace(SOURCES, strict=strict))


def bars(*items: dict[str, Any], **fields: Any) -> Checked:  # noqa: ANN401 -- 同上
    listed = [{"label": "a", "cite": "E1"} | item for item in items]
    return check(type="bars", title="t", items=listed, **fields)


def table(
    columns: list[Any], *rows: list[Any], label: str = "ours", strict: bool = False
) -> Checked:
    listed = [{"label": label, "cells": cells} for cells in rows]
    return check(type="table", columns=columns, rows=listed, strict=strict)


def shown(got: Checked) -> list[list[str]]:
    assert got.block is not None
    return [[cell.text for cell in row.cells] for row in got.block.rows]


class TestFields:
    @pytest.mark.parametrize(
        "record",
        [
            {
                "type": "table",
                "columns": [{"label": "MATH"}],
                "rows": [{"label": "ours", "cells": [{"text": 71.2, "cite": "E1"}]}],
            },
            {
                "type": "stats",
                "items": [{"value": 71.2, "label": "MATH", "cite": "E1"}],
            },
            {
                "type": "stats",
                "title": None,
                "items": [
                    {"value": "71.2", "label": "MATH", "note": None, "cite": "E1"}
                ],
            },
            {
                "type": "timeline",
                "title": "进展",
                "items": [
                    {"date": 2024, "title": "这一篇", "cite": "E1"},
                    {"date": 2025, "title": "后来"},
                ],
            },
        ],
        ids=[
            "表格的数没加引号",
            "关键数字没加引号",
            "可省略的写成 null",
            "年份没加引号",
        ],
    )
    def test_nothing_is_lost_over_a_missing_quote_mark_or_a_null(
        self, record: dict[str, Any]
    ) -> None:
        got = check(**record)
        assert got.block is not None
        assert (got.dropped, got.garbled) == (0, 0)

    def test_a_curve_keeps_its_axis_of_numbers(self) -> None:
        points = [{"x": 1, "y": 71.2}, {"x": "2", "y": 85.4}]
        series = [{"name": 7, "points": points}]
        got = check(type="lines", title="t", series=series, strict=False)
        assert got.block is not None
        (line,) = got.block.series
        assert (line.name, [point.x for point in line.points]) == ("7", [1.0, "2"])

    def test_a_number_written_with_its_unit_is_still_a_number(self) -> None:
        got = bars({"value": "71.2%"}, {"value": "≈ 85.4 %"}, {"value": "2,024"})
        assert got.block is not None
        assert [bar.value for bar in got.block.items] == [71.2, 85.4, 2024]
        assert (got.block.unit, got.garbled) == ("%", 0)

    def test_a_word_it_does_not_know_falls_back_quietly(self) -> None:
        odd = {"highlight": "也许", "value": 71.2}
        got = bars(odd, {"value": 85.4}, better="up", note={"a": 1})
        assert got.block is not None
        assert (got.block.better, got.block.note) == ("", "")
        assert not got.block.items[0].highlight
        # 附注没有了要说一声；颜色和朝向少了不必说。
        assert (got.dropped, got.garbled) == (0, 1)

    def test_a_bad_item_costs_only_itself(self) -> None:
        good = ({"value": 71.2}, {"value": 85.4})
        bad = ({"value": "N/A"}, {"value": 71.2, "label": None}, {"value": [1]})
        got = bars(good[0], *bad, good[1])
        assert got.block is not None
        assert [bar.value for bar in got.block.items] == [71.2, 85.4]
        assert (got.dropped, got.garbled) == (0, len(bad))

    def test_a_curve_too_short_to_draw_costs_only_itself(self) -> None:
        whole = [{"x": 1, "y": 71.2}, {"x": 2, "y": 85.4}]
        series = [{"name": "a", "points": whole[:1]}, {"name": "b", "points": whole}]
        got = check(type="lines", title="t", series=series, strict=False)
        assert got.block is not None
        assert ([line.name for line in got.block.series], got.garbled) == (["b"], 1)

    def test_a_bad_citation_does_not_shift_the_others(self) -> None:
        cites = [["x"], {"page": "第1页", "quote": "71.2 on MATH"}]
        got = check(type="prose", text="一句[1]，另一句[2]。", cites=cites)
        assert got.block is not None
        assert got.block.text == "一句[1]，另一句[2]。"
        assert [cite.found for cite in got.block.cites] == [False, True]
        alone = check(type="prose", text="一句[1]。", cites=cites[1])
        assert alone.block is not None
        assert [cite.page for cite in iter_cites(alone.block)] == [1]


class TestTables:
    @pytest.mark.parametrize(
        "heading", ["方法", "", {"label": ""}, {"label": "Method"}]
    )
    def test_a_heading_for_the_row_names_is_not_a_column(self, heading: object) -> None:
        columns = [heading, "MATH", {"label": "GSM8K"}]
        got = table(columns, ["71.2", 85.4], [{"text": "70.1"}, {"text": "80.0"}])
        assert got.block is not None
        assert [column.label for column in got.block.columns] == ["MATH", "GSM8K"]
        assert shown(got) == [["71.2", "85.4"], ["70.1", "80.0"]]
        assert got.garbled == 0

    def test_a_short_row_ends_in_empty_cells(self) -> None:
        got = table(["甲", "乙", "丙"], ["1", None, "3"], ["4"])
        assert shown(got) == [["1", "", "3"], ["4", "", ""]]
        assert got.garbled == 0
        # 只有一行时，说不准少的是哪一格，不去动表头。
        lone = table(["甲", "乙"], ["1"])
        assert shown(lone) == [["1", ""]]

    def test_a_comparison_never_loses_the_paper_of_its_first_column(self) -> None:
        columns = [{"label": "这一篇", "paper": PAPER}, "MATH"]
        got = table(columns, ["1"], ["2"])
        assert got.block is not None
        assert [column.label for column in got.block.columns] == ["这一篇", "MATH"]
        assert shown(got) == [["1", ""], ["2", ""]]

    def test_a_row_with_cells_to_spare_is_left_out(self) -> None:
        got = table(["甲", "乙"], ["1", "2"], ["3", "4", "5"])
        assert (shown(got), got.garbled) == ([["1", "2"]], 1)

    def test_a_table_without_a_single_filled_cell_is_not_drawn(self) -> None:
        assert table(["甲"], [None], [{}]) == Checked(None, garbled=1)
        cells = [{"text": "99.9%", "cite": "E1"}]
        assert table(["甲"], cells, strict=True) == Checked(None, dropped=1)


class TestTooMany:
    def test_the_first_ones_are_kept_and_the_rest_are_counted(self) -> None:
        many = [{"value": 71.2, "label": f"第{n}个"} for n in range(30)]
        got = bars(*many)
        assert got.block is not None
        assert [bar.label for bar in got.block.items] == [f"第{n}个" for n in range(24)]
        assert (got.block.omitted, got.garbled) == (6, 0)
        items = [{"value": "71.2", "label": "a", "cite": "E1"}] * 8
        stats = check(type="stats", items=items)
        assert stats.block is not None
        assert (len(stats.block.items), stats.block.omitted) == (6, 2)

    def test_the_assistant_cannot_say_how_many_were_left_out(self) -> None:
        got = bars({"value": 71.2}, {"value": 85.4}, omitted=9)
        assert got.block is not None
        assert got.block.omitted == 0

    def test_a_flow_that_is_too_big_is_not_cut_in_half(self) -> None:
        nodes = [{"id": f"n{n}", "label": "a"} for n in range(17)]
        edges = [{"source": "n0", "target": "n1"}]
        got = check(type="flow", title="t", nodes=nodes, edges=edges)
        assert got == Checked(None, garbled=1)


@pytest.mark.parametrize("strict", [True, False])
@pytest.mark.parametrize(
    "record",
    [
        {"type": ["prose"], "text": "a"},
        {"type": {"a": 1}, "text": "a"},
        {"text": "没有类型"},
        {"type": "prose", "text": ["a"], "cites": {"page": 1}},
        {"type": "stats", "items": {"value": "5"}},
        {"type": "bars", "title": "t", "items": [{"label": "a", "value": "NaN"}]},
        {
            "type": "heatmap",
            "title": "t",
            "x_labels": ["a"],
            "y_labels": ["b"],
            "values": [[1e400]],
        },
        {"type": "heatmap", "title": "t", "x_labels": ["a"], "values": 5},
        {"type": "papers", "items": [{"paper": ["a"], "reason": 1}]},
        {"type": "tree", "title": "t", "root": {"children": "b"}},
        {"type": "explorer", "title": "t", "inputs": [], "outputs": []},
        {"type": "table", "columns": [], "rows": "没有"},
    ],
    ids=str,
)
def test_what_cannot_be_read_at_all_is_counted_apart_from_what_was_refuted(
    record: dict[str, Any], *, strict: bool
) -> None:
    """格式不对不等于没通过核对，页面要分开说；一块作废也不能连累整份回答。"""
    got = check(**record, strict=strict)
    assert (got.block, got.dropped) == (None, 0)
    assert got.garbled > 0
