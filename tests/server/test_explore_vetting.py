"""图表里的数要有依据：查不到的数、名称、附注和标题怎么处理。"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest

from texlate.server.evidence import Pages
from texlate.server.explore.blockio import Checked, Sources, check_block
from texlate.server.schemas.blocks import Cite

FAST, SLOW = "task:fast", "task:slow"
SPEED = "The student encodes 256 frames at 5.8 FPS, 35% faster than the teacher."
ROW = "Student (ours)  5.8  60.9"
PAGE = (
    f"{SPEED}\nModel  FPS  Accuracy\nTeacher  4.3  61.2\n{ROW}\n"
    "\nWe thank 12 reviewers.\nPage 93.\n"
)
SETUP = "All runs use 512 clips and 98.4% of the training split."


def cite(paper: str, page: int, quote: str) -> Cite:
    return Cite(paper=paper, page=page, quote=quote, found=True)


SOURCES = Sources(
    papers={FAST: Pages({4: PAGE, 9: SETUP}), SLOW: Pages({7: "It takes 777 days."})},
    evidence={
        "E1": cite(FAST, 4, SPEED),
        "E2": cite(FAST, 4, ROW),
        "E3": cite(FAST, 9, SETUP),
    },
    strict=True,
)


def check(**record: Any) -> Checked:  # noqa: ANN401 -- 一个 JSON 对象
    return check_block(record, SOURCES)


def stats(*items: dict[str, Any], **more: Any) -> Any:  # noqa: ANN401 -- 核对过的块
    whole = [{"label": "速度", "cite": "E1"} | item for item in items]
    return check(type="stats", items=whole, **more)


def bars(*values: float, **more: Any) -> Checked:  # noqa: ANN401 -- 其余字段
    items = [
        {"label": label, "value": value, "cite": "E2"}
        for label, value in zip("甲乙丙", values, strict=False)
    ]
    return check(**{"type": "bars", "title": "t", "items": items} | more)


class TestNumbers:
    def test_only_numbers_found_near_their_source_stay(self) -> None:
        items = [
            {"value": "35%"},
            {"value": "61.2", "label": "同一页的表里有"},
            {"value": "41%", "label": "没写过"},
            {"value": "2×", "label": "没给出处", "cite": None},
            {"value": "更稳", "label": "不是数"},
        ]
        got = stats(*items)
        assert [(item.value, item.cite.numbers) for item in got.block.items] == [
            ("35%", True),
            ("61.2", False),
            ("更稳", False),
        ]
        assert got.dropped == len(items) - len(got.block.items)

    def test_a_short_number_elsewhere_on_the_page_proves_nothing(self) -> None:
        """致谢里的 12 和页码 93 都印在那一页上。"""
        assert bars(12, 93) == Checked(None, 2)
        assert bars(4.3, 5.8, 60.9).dropped == 1

    def test_the_unit_written_beside_a_value_counts(self) -> None:
        got = stats({"value": "35", "unit": "%"}, {"value": "5.8", "unit": "FPS"})
        assert [item.cite.numbers for item in got.block.items] == [True, True]
        assert stats({"value": "35", "unit": "ms"}).block is None
        assert bars(35, 5.8, unit="ms").block is None

    def test_a_chart_left_with_one_bar_is_not_drawn(self) -> None:
        assert bars(5.8, 9.9) == Checked(None, 1)

    def test_every_point_of_a_curve_is_printed_on_the_page(self) -> None:
        def line(*points: tuple[float | str, float]) -> Checked:
            series = [{"name": "a", "points": [{"x": x, "y": y} for x, y in points]}]
            return check(type="lines", title="t", series=series, cite="E2")

        printed = line((256, 4.3), (12, 5.8), ("第一轮", 60.9))
        assert printed.block is not None
        assert printed.block.cite.numbers
        found = [(256, 4.3), (12, 5.8)]
        made_up = [(35, 77), (999, 60.9), ("999 步", 61.2)]
        partly = line(*found, *made_up)
        assert partly.block is not None
        points = partly.block.series[0].points
        assert [(point.x, point.y) for point in points] == found
        assert partly.dropped == len(made_up)
        assert line((256, 1.23), (12, 4.56)).block is None

    def test_a_grid_empties_what_it_cannot_find(self) -> None:
        def grid(*values: list[float]) -> Checked:
            return check(
                type="heatmap",
                title="t",
                x_labels=["a", "b", "c"][: len(values[0])],
                y_labels=["甲", "乙"][: len(values)],
                values=values,
                cite="E2",
            )

        got = grid([4.3, 61.2], [5.8, 99])
        assert got.block is not None
        assert got.block.values == [[4.3, 61.2], [5.8, None]]
        assert got.dropped == 1
        assert grid([4.3, 98, 99]).block is None

    def test_a_table_cell_empties_what_it_cannot_find(self) -> None:
        cells = {
            "快 35%": "快 35%",
            "99.9%": "",
            "InternVL3-8B 作老师": "InternVL3-8B 作老师",
            "训练时用了 512 段视频": "训练时用了 512 段视频",
            "比老师大约高出 98.7 分": "",
            "训练要 777 天，见另一篇": "",
        }
        got = check(
            type="table",
            columns=[{"label": "x"}] * len(cells),
            rows=[{"cells": [{"text": text, "cite": "E1"} for text in cells]}],
        )
        assert got.block is not None
        shown = [cell.text for cell in got.block.rows[0].cells]
        assert shown == [*cells.values()]
        assert got.dropped == shown.count("")

    def test_a_cell_without_a_source_may_not_state_a_result(self) -> None:
        cells = [{"text": "大约高出 98.7 分"}, {"text": "没有比较"}]
        got = check(type="table", columns=[{"label": "x"}] * 2, rows=[{"cells": cells}])
        assert got.block is not None
        assert [cell.text for cell in got.block.rows[0].cells] == ["", "没有比较"]


class TestWords:
    @pytest.mark.parametrize(
        ("note", "kept"),
        [
            ("256 帧，batch 为 512", "256 帧，batch 为 512"),
            ("比教师快 90%, batch=513", ""),
            ("取 98.4% 的训练集。比教师快 91.3%。", "取 98.4% 的训练集。"),
            ("256 帧（教师要 777 天）", "256 帧"),
            ("按公式推算，教师要 41.3 小时", "按公式推算，教师要 41.3 小时"),
            ("只在 InternVL3-8B 上，测了 3 次", "只在 InternVL3-8B 上，测了 3 次"),
        ],
    )
    def test_a_note_loses_only_the_words_with_a_made_up_number(
        self, note: str, kept: str
    ) -> None:
        got = stats({"value": "5.8", "note": note})
        (item,) = got.block.items
        assert (item.value, item.note, item.cite.numbers) == ("5.8", kept, True)
        assert got.dropped == (note != kept)
        assert bars(5.8, 60.9, note=note).block.note == kept

    @pytest.mark.parametrize(
        ("shown", "kept"),
        [((), "512 段视频"), (("E1",), ""), (("E1", "E3"), "512 段视频")],
        ids=["通读全文", "没给它看", "给它看过"],
    )
    def test_a_condition_counts_where_the_assistant_could_have_read_it(
        self, shown: tuple[str, ...], kept: str
    ) -> None:
        """只看了摘录的，别的页上印着同一个数是碰巧；通读过的，哪一页都可能是它的依据。"""
        evidence = {code: SOURCES.evidence[code] for code in shown}
        quoted = cite(FAST, 4, SPEED).model_dump()
        stat = {"label": "速度", "value": "5.8", "note": "512 段视频", "cite": quoted}
        got = check_block(
            {"type": "stats", "items": [stat]}, replace(SOURCES, evidence=evidence)
        )
        assert got.block is not None
        (item,) = got.block.items
        assert (item.value, item.note) == ("5.8", kept)

    def test_a_name_that_is_only_a_made_up_number_takes_the_item_along(self) -> None:
        got = stats(
            {"value": "5.8", "label": "学生（98.7%）"},
            {"value": "35%", "label": "98.7 分的那个"},
            {"value": "256", "label": "帧数", "unit": "帧，快 91.3%"},
        )
        assert [(item.label, item.unit) for item in got.block.items] == [
            ("学生", ""),
            ("帧数", "帧"),
        ]

    @pytest.mark.parametrize(
        ("title", "kept"),
        [
            ("学生 5.8 FPS，约快 35%", "学生 5.8 FPS，约快 35%"),
            ("准确率超过 60%", "准确率超过 60%"),
            ("学生更快，还高出 98.7 分", "学生更快"),
            ("学生高出 98.7 分", "甲 · 乙"),
        ],
    )
    def test_a_title_never_states_a_number_nobody_printed(
        self, title: str, kept: str
    ) -> None:
        got = bars(5.8, 60.9, title=title)
        assert got.block is not None
        assert got.block.title == kept
        assert got.dropped == (title != kept)

    def test_a_grid_or_column_named_after_a_made_up_number_is_not_drawn(self) -> None:
        grid = check(
            type="heatmap",
            title="t",
            x_labels=["FPS", "98.7 分"],
            y_labels=["学生"],
            values=[[5.8, 60.9]],
            cite="E2",
        )
        assert grid == Checked(None, 1)
        rows = [{"label": "学生", "cells": [{"text": "快"}, {"text": "准"}]}]
        columns = [{"label": "速度"}, {"label": "98.7 分"}]
        table = check(type="table", columns=columns, rows=rows)
        assert table == Checked(None, 1)
