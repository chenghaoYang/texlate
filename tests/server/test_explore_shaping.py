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
        assert (line.name, [point.x for point in line.points]) == ("7", [1.0, 2.0])
        assert got.block.x_scale == "linear"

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


class TestUnits:
    """带着单位写的数换算到同一个单位再画，长短才成比例。"""

    @pytest.mark.parametrize(
        ("items", "unit", "values"),
        [
            ([{"value": "1.2M"}, {"value": "800K"}], "M", [1.2, 0.8]),
            ([{"value": "12 ms"}, {"value": "1.5 s"}], "ms", [12, 1500]),
            ([{"value": "~100 min"}, {"value": "1.5 h"}], "min", [100, 90]),
            ([{"value": "71.2 ± 0.3%"}, {"value": 85.4}], "%", [71.2, 85.4]),
            ([{"value": 0}, {"value": "32K"}, {"value": "1M"}], "K", [0, 32, 1000]),
            (
                [{"value": 1.2, "unit": "M"}, {"value": 800, "unit": "K"}],
                "M",
                [1.2, 0.8],
            ),
        ],
        ids=["倍数", "时间", "除不尽的时间", "百分数", "零不用写单位", "每项自带单位"],
    )
    def test_bars_written_in_different_units_stay_in_proportion(
        self, items: list[dict[str, Any]], unit: str, values: list[float]
    ) -> None:
        got = bars(*items, strict=False)
        assert got.block is not None
        assert (got.block.unit, got.garbled) == (unit, 0)
        assert [bar.value for bar in got.block.items] == values

    @pytest.mark.parametrize(
        ("unit", "items", "values"),
        [
            ("ms", [12, "1.5 s"], [12, 1500]),
            ("词元", ["32K", "1M tokens"], [32_000]),
            ("美元/百万词元", ["$1.20", 0.35], [1.2, 0.35]),
            ("M 参数", ["1.2M", "800K"], [1.2, 0.8]),
        ],
    )
    def test_the_unit_already_stated_is_the_one_used(
        self, unit: str, items: list[Any], values: list[float]
    ) -> None:
        got = bars(*({"value": each} for each in [*items, 7]), unit=unit, strict=False)
        assert got.block is not None
        assert got.block.unit == unit
        # 没带单位的 7 就是这个单位的；数着别的东西的不算。
        assert [bar.value for bar in got.block.items] == [*values, 7]
        assert got.garbled == len(items) - len(values)

    @pytest.mark.parametrize(
        ("items", "values"),
        [
            (["71.2%", "1.2M", "85.4%"], [71.2, 85.4]),
            (["35 tok/s", "1,200 tok/min", "20 tok/s"], [35, 20]),
            (["32K", 500, "64K"], [32, 64]),
            (["12 ms", 1.5, "20 ms"], [12, 20]),
            (["71.2%", 0.65, "85.4%"], [71.2, 85.4]),
            ([800, 900, "1.2M"], [800, 900]),
        ],
        ids=[
            "种类不同",
            "每秒和每分钟",
            "不知是不是 500K",
            "不知是秒还是毫秒",
            "0.65 可能指 65%",
            "多数没写单位",
        ],
    )
    def test_a_number_that_cannot_be_converted_is_left_out(
        self, items: list[Any], values: list[float]
    ) -> None:
        got = bars(*({"value": each} for each in items), strict=False)
        assert got.block is not None
        assert [bar.value for bar in got.block.items] == values
        assert got.garbled == 1

    def test_each_axis_of_a_scatter_has_its_own_unit(self) -> None:
        points = [
            {"label": "a", "x": "32K", "y": "12 ms", "size": "7B"},
            {"label": "b", "x": "1M", "y": "1.5 s", "size": "700M"},
        ]
        labels = {"x_label": "上下文长度", "y_label": "延迟（越低越好）"}
        got = check(type="scatter", title="t", points=points, **labels, strict=False)
        assert got.block is not None
        assert [(at.x, at.y) for at in got.block.points] == [(32e3, 12), (1e6, 1500)]
        assert [at.size for at in got.block.points] == [7, 0.7]
        # 刻度自己会写成 32K、1M；毫秒要写在轴名里才知道。
        assert got.block.x_label == "上下文长度"
        assert got.block.y_label == "延迟 (越低越好, ms)"

    def test_a_point_whose_size_cannot_be_read_is_not_drawn(self) -> None:
        points = [{"label": "a", "x": n, "y": n, "size": n * 10} for n in (1, 2)]
        odd = {"label": "b", "x": 3, "y": 3, "size": "很大"}
        labels = {"x_label": "a", "y_label": "b"}
        got = check(
            type="scatter", title="t", points=[*points, odd], **labels, strict=False
        )
        assert got.block is not None
        assert [at.size for at in got.block.points] == [10, 20]
        assert got.garbled == 1

    def test_curves_with_units_of_their_own_share_one_axis(self) -> None:
        series = [
            {
                "name": "a",
                "unit": "ms",
                "points": [{"x": 1, "y": 12}, {"x": 2, "y": 9}],
            },
            {"name": "b", "points": [{"x": 1, "y": "1.5 s"}, {"x": 2, "y": "1 s"}]},
        ]
        got = check(
            type="lines", title="t", y_label="延迟", series=series, strict=False
        )
        assert got.block is not None
        assert got.block.y_label == "延迟 (ms)"
        heights = [[point.y for point in line.points] for line in got.block.series]
        assert heights == [[12, 9], [1500, 1000]]

    def test_a_grid_is_converted_and_a_dash_means_empty(self) -> None:
        names = {"x_labels": ["a", "b"], "y_labels": ["c", "d"]}
        values = [["1.2M", "800K"], ["-", "N/A"]]
        got = check(type="heatmap", title="t", values=values, **names, strict=False)
        assert got.block is not None
        assert got.block.values == [[1.2, 0.8], [None, None]]
        assert (got.block.unit, got.garbled) == ("M", 0)
        values = [["1.2M", 500], ["800K", 1.5]]
        got = check(type="heatmap", title="t", values=values, **names, strict=False)
        assert got.block is not None
        assert got.block.values == [[1.2, None], [0.8, None]]
        assert got.garbled == len([500, 1.5])

    def test_a_formula_only_goes_by_the_unit_stated(self) -> None:
        """公式按哪个单位写的，看不出来就不画。"""
        spans = {"min": "1K", "max": "128K", "step": "1K", "value": "32K"}
        outputs = [{"id": "c", "label": "成本", "expr": "n * 2"}]

        def explorer(**unit: str) -> Checked:
            inputs = [{"id": "n", "label": "词元数", **spans, **unit}]
            return check(type="explorer", title="t", inputs=inputs, outputs=outputs)

        got = explorer(unit="词元").block
        assert got is not None
        (item,) = got.inputs
        assert (item.min, item.max, item.value) == (1e3, 128e3, 32e3)
        assert explorer().block is None

    def test_a_converted_number_still_matches_its_quote(self) -> None:
        quote = "Latency is 1.5 s at batch size 8 and 12 ms at batch size 64."
        cite = Cite(paper=PAPER, page=1, quote=quote, found=True)
        sources = replace(
            SOURCES, papers={PAPER: Pages({1: quote})}, evidence={"E1": cite}
        )
        points = [{"x": 8, "y": "1.5 s"}, {"x": 64, "y": "12 ms"}]
        curve = {"type": "lines", "title": "t", "y_label": "延迟", "cite": "E1"}
        got = check_block(
            curve | {"series": [{"name": "a", "points": points}]}, sources
        )
        assert got.block is not None
        assert [at.y for at in got.block.series[0].points] == [1500, 12]
        assert got.block.cite is not None
        assert got.block.cite.numbers
        spots = [each | {"label": "a", "cite": "E1"} for each in points]
        labels = {"x_label": "批大小", "y_label": "延迟"}
        plot = check_block(
            {"type": "scatter", "title": "t", "points": spots, **labels}, sources
        )
        assert plot.block is not None
        said = plot.block.points[0].cite.said[-1]
        assert (said.text, said.written, said.why) == ("1500 ms", "1.5 s", "")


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
