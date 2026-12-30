"""每处引文替哪几个数作证：对得上的、对不上的，和对不上的原因。"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest

from texlate.server.evidence import Pages
from texlate.server.explore.blockio import Sources, read_block
from texlate.server.schemas.blocks import Cite, iter_cites

PAPER = "task:lite"
SPEED = "It reaches 71.2% on MATH with 8.0% more memory, and latency falls by -5.2%."
MODEL = "The encoder has 87M parameters."
PRICE = "Price ($)  10.6 ± 0.9  39.0 ± 3.7  9.6 ± 2.2  60.5 ± 13.8"
MEDALS = "Any Medal Rate (%)  23.1 ± 0.4  24.4 ± 1.2  28.4 ± 1.2  43.1 ± 1.6"
STEP = "The last step lifts MATH from 75.4% to 78.5% (+3.1 points)."
PAGE = f"{SPEED}\nTable 9: cost and results.\n{PRICE}\n{MEDALS}\nIt is 1.53×."


def _cite(page: int, quote: str) -> Cite:
    return Cite(paper=PAPER, page=page, quote=quote, found=True)


SOURCES = Sources(
    papers={PAPER: Pages({4: PAGE, 6: MODEL, 7: STEP})},
    evidence={
        "E1": _cite(4, SPEED),
        "E2": _cite(6, MODEL),
        "E3": _cite(4, PRICE),
        "E4": _cite(4, MEDALS),
        "E5": _cite(7, STEP),
    },
    strict=True,
)


def said(**record: Any) -> list[list[tuple[str, str, str]]]:  # noqa: ANN401 -- 一个 JSON 对象
    """逐处引文列出它替哪些数作证。"""
    block = read_block(record, SOURCES)
    assert block is not None
    return [
        [(each.text, each.written, each.why) for each in cite.said]
        for cite in iter_cites(block)
    ]


@pytest.mark.parametrize(
    ("text", "listed"),
    [
        ("准确率 71.2%[E1]", ("71.2%", "71.2%", "")),
        ("准确率 71.2 个百分点[E1]", ("71.2 个百分点", "71.2%", "")),
        ("准确率 71.2[E1]", ("71.2", "71.2%", "")),
        ("快了 8.0 倍[E1]", ("8.0 倍", "8.0%", "unit")),
        ("延迟 +5.2%[E1]", ("+5.2%", "-5.2%", "sign")),
        ("快 1.53 倍，占 71.2%[E1]", ("1.53 倍", "", "page")),
        ("准确率 72.1%[E1]", ("72.1%", "", "absent")),
    ],
)
def test_each_number_in_a_sentence_says_how_it_stands_against_the_quote(
    text: str, listed: tuple[str, str, str]
) -> None:
    ((first, *_),) = said(type="prose", text=text)
    assert first == listed


@pytest.mark.parametrize(
    ("text", "change", "why"),
    [
        # 原文说加上这一步涨多少，这里说去掉它掉多少
        ("78.5% → 75.4%（-3.1）", "-3.1", ""),
        ("75.4%（-3.1）", "-3.1", ""),
        ("-3.1（78.5% → 75.4%）", "-3.1", ""),
        ("75.4% → 78.5%（+3.1）", "+3.1", ""),
        # 方向写反了
        ("75.4% → 78.5%（-3.1）", "-3.1", "sign"),
        ("78.5%（-3.1）", "-3.1", "sign"),
    ],
)
def test_a_change_told_from_the_other_end_is_no_mismatch(
    text: str, change: str, why: str
) -> None:
    cells = [{"text": text, "cite": "E5"}, {"text": "71.2%", "cite": "E1"}]
    first, *_ = said(
        type="table",
        columns=[{"label": "MATH"}, {"label": "显存"}],
        rows=[{"label": name, "cells": cells} for name in ("少一步", "全部")],
    )
    assert (change, "+3.1 points", why) in first


def test_a_small_number_missing_from_the_quote_is_not_worth_a_remark() -> None:
    assert said(type="prose", text="第 3 层以后准确率 71.2%[E1]") == [
        [("71.2%", "71.2%", "")]
    ]
    nodes = [
        {"id": "a", "label": "编码", "detail": "分成 3 段，87M 个参数", "cite": "E2"},
        {"id": "b", "label": "解码"},
    ]
    edges = [{"source": "a", "target": "b"}]
    flow = said(type="flow", title="t", nodes=nodes, edges=edges)
    assert flow == [[("87M", "87M", "")]]


def test_a_number_printed_in_the_other_quote_is_not_missing_from_this_one() -> None:
    text = "87M 个参数就到 71.2%，还快了 9.7 倍[E1][E2]"
    assert said(type="prose", text=text) == [
        [("71.2%", "71.2%", ""), ("9.7 倍", "", "absent")],
        [("87M", "87M", ""), ("9.7 倍", "", "absent")],
    ]


def test_the_most_telling_reason_is_kept_with_the_quote_it_comes_from() -> None:
    listed = said(type="prose", text="87M 个参数，快了 8.0 倍[E1][E2]")
    assert listed == [[("8.0 倍", "8.0%", "unit")], [("87M", "87M", "")]]


def test_the_same_number_said_twice_is_listed_once() -> None:
    listed = said(type="prose", text="准确率 71.2%[E1]。还是 71.2%[E1]。")
    assert listed == [[("71.2%", "71.2%", "")]]


@pytest.mark.parametrize(
    ("text", "why"), [("32帧 71.2%", "page"), ("33帧 71.2%", "absent")]
)
def test_a_count_in_a_cell_may_stand_on_the_page_without_its_unit(
    text: str, why: str
) -> None:
    """表头里只印着 32，格子里写成 32 帧。"""
    sources = replace(SOURCES, papers={PAPER: Pages({4: f"Frames  32\n{PAGE}"})})
    cells = [{"text": text, "cite": "E1"}]
    block = read_block(
        {"type": "table", "columns": [{"label": "MATH"}], "rows": [{"cells": cells}]},
        sources,
    )
    assert block is not None
    [cite] = iter_cites(block)
    assert [each.why for each in cite.said] == [why, ""]


def test_numbers_in_a_chart_carry_the_unit_written_beside_them() -> None:
    items = [
        {"label": "MATH", "value": 71.2, "cite": "E1"},
        {"label": "显存", "value": 8, "cite": "E1"},
    ]
    bars = said(type="bars", title="t", unit="%", items=items)
    assert bars == [[("71.2%", "71.2%", "")], [("8%", "8.0%", "")]]
    stat = {"value": "87", "unit": "M", "label": "参数", "cite": "E2"}
    assert said(type="stats", items=[stat]) == [[("87 M", "87M", "")]]
    stat = {"value": "1.53", "unit": "倍", "label": "提速", "cite": "E1"}
    assert said(type="stats", items=[stat]) == [[("1.53倍", "", "page")]]


def test_a_point_read_from_two_rows_is_no_mismatch() -> None:
    """花费在表格的一行，奖牌率在另一行，一个点只能配一处引文。"""
    names = ("AIDE", "AIRA-dojo", "MARS 4h", "MARS 24h")
    values = zip((10.6, 39.0, 9.6, 60.5), (23.1, 24.4, 28.4, 43.1), strict=True)
    points = [
        {"label": name, "x": x, "y": y, "cite": "E3"}
        for name, (x, y) in zip(names, values, strict=True)
    ]
    axes = {"x_label": "花费 (美元)", "y_label": "奖牌率 (%)"}
    block = read_block(
        {"type": "scatter", "title": "t", "points": points} | axes, SOURCES
    )
    assert block is not None
    cites = [*iter_cites(block)]
    assert [cite.numbers for cite in cites] == [True] * 4
    assert [each.why for each in cites[0].said] == ["", "page"]


def test_a_chart_with_one_source_for_everything_lists_nothing() -> None:
    points = [{"x": 1, "y": 10.6}, {"x": 2, "y": 39.0}]
    lines = {"type": "lines", "title": "t", "x_scale": "linear", "cite": "E3"}
    grid = {"type": "heatmap", "title": "t", "values": [[10.6, 39.0]], "cite": "E3"}
    grid |= {"x_labels": ["a", "b"], "y_labels": ["c"]}
    sources = Sources(
        papers={PAPER: Pages({4: f"{PAGE} 1 2"})},
        evidence=SOURCES.evidence,
        strict=True,
    )
    for record in (lines | {"series": [{"name": "s", "points": points}]}, grid):
        block = read_block(record, sources)
        assert block is not None
        (cite,) = iter_cites(block)
        assert (cite.numbers, cite.said) == (True, [])


def test_the_assistant_cannot_vouch_for_a_number_itself() -> None:
    claimed = {"text": "72.1%", "written": "72.1%", "why": ""}
    cite = {"paper": PAPER, "page": 4, "quote": SPEED, "said": [claimed]}
    bars = [{"label": name, "value": 71.2, "cite": cite} for name in "ab"]
    assert said(type="bars", title="t", items=bars) == [[("71.2", "71.2%", "")]] * 2
    lost = cite | {"quote": "It reaches 72.1% on MATH."}
    assert said(type="prose", text="准确率 72.1%[1]", cites=[lost]) == [[]]
