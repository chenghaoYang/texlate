"""可视化内容块的流式解析、出处核对与结构检查。"""

from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest
from pydantic import TypeAdapter, ValidationError

from texlate.server.evidence import Pages
from texlate.server.explore.blockio import (
    _SHAPES,
    ObjectStream,
    Sources,
    check_block,
    guide,
    read_block,
)
from texlate.server.explore.expression import evaluate
from texlate.server.schemas.blocks import Block, iter_cites

PAPER = "task:t1"
SOURCES = Sources(
    papers={
        PAPER: Pages(
            {
                1: "We propose sparse attention for long contexts.",
                4: "Accuracy rises from 61.2 to 74.5 on MATH with 1,024 samples.",
            }
        )
    },
    current=PAPER,
    known={"arxiv:2501.00001"},
    figures={(PAPER, "fig2")},
)


def cite(quote: str, page: int = 4) -> dict[str, Any]:
    return {"page": page, "quote": quote}


def read(record: dict[str, Any]) -> Block | None:
    return read_block(record, SOURCES)


class TestObjectStream:
    def test_objects_arrive_as_soon_as_they_close_however_the_text_is_cut(self) -> None:
        text = '说明\n```json\n[{"a": "}{\\""},\n{"b": {"c": 1}}]\n```'
        stream = ObjectStream()
        assert [item for char in text for item in stream.feed(char)] == [
            {"a": '}{"'},
            {"b": {"c": 1}},
        ]
        assert ObjectStream().feed(text) == [{"a": '}{"'}, {"b": {"c": 1}}]

    def test_unescaped_latex_is_repaired_and_other_damage_is_counted(self) -> None:
        stream = ObjectStream()
        assert stream.feed(r'{"latex": "\alpha + \sum"}') == [
            {"latex": r"\alpha + \sum"}
        ]
        assert stream.feed('{"a": }{"b": 1}') == [{"b": 1}]
        assert stream.broken == 1

    @pytest.mark.parametrize(
        "text",
        [
            '在 27" 屏上看',
            '“稀疏注意力", 不必全算',
            '它叫"快路径"，很省',
            r'"$lpha$" 取 5" 时',
        ],
    )
    def test_a_quote_left_unescaped_costs_nothing(self, text: str) -> None:
        output = f'{{"text": "{text}"}}\n{{"n": 2}}\n{{ "n": 3}}\n'
        for pieces in ([output], output):
            stream = ObjectStream()
            found = [item for piece in pieces for item in stream.feed(piece)]
            assert found == [{"text": text}, {"n": 2}, {"n": 3}]
            assert (stream.close(), stream.broken) == ([], 0)

    def test_an_object_beyond_repair_costs_only_itself(self) -> None:
        stream = ObjectStream()
        torn = '{"text": "说"好", "坏" 都行，差 5" 呢"}\n'
        assert stream.feed(torn + '{"n": 2}\n{"n": 3}') == [{"n": 2}, {"n": 3}]
        assert stream.broken == 1

    def test_a_missing_last_brace_costs_nothing(self) -> None:
        stream = ObjectStream(last="followups")
        found = stream.feed('{"n": 1}\n{"n": 2\n{"n": 3},\n{"followups": ["a"]')
        assert found + stream.close() == [
            *({"n": n} for n in (1, 2, 3)),
            {"followups": ["a"]},
        ]
        assert (stream.broken, stream.ended) == (0, True)

    @pytest.mark.parametrize("joint", ["\n", ",\n", " "])
    def test_a_brace_missing_inside_costs_only_that_block(self, joint: str) -> None:
        torn = '{"type": "bars", "items": [{"a": {"b": 1}, {"a": 2}]}'
        lines = ('{"type": "prose", "n": 1}', torn, '{"type": "prose", "n": 2}')
        stream = ObjectStream()
        found = [item for char in joint.join(lines) for item in stream.feed(char)]
        assert [item["n"] for item in found] == [1, 2]
        assert stream.broken == 1

    def test_an_object_spread_over_lines_is_still_one_object(self) -> None:
        text = '{\n"type": "bars",\n"items": [\n{"n": 1},\n{"n": 2}\n],\n"cite":\n{"n": 3}}'
        stream = ObjectStream()
        assert stream.feed(text) == [json.loads(text)]
        assert stream.broken == 0

    def test_a_stray_brace_in_a_remark_is_no_lost_block(self) -> None:
        stream = ObjectStream()
        found = stream.feed('思路 {先看表 3，再写：\n{"type": "prose"}\n集合 {1, 2}\n')
        assert (found, stream.broken) == ([{"type": "prose"}], 0)

    @pytest.mark.parametrize(
        "text",
        [
            '{"blocks": [{"type": "a"}, {"type": "b"}, {"followups": ["q"]}]}',
            '{"n": 0, "blocks": [{"type": "a"},\n{"type": "b"}],\n"followups": ["q"]}',
        ],
        ids=["结尾也在里面", "结尾在外面"],
    )
    def test_an_answer_wrapped_in_one_object_arrives_block_by_block(
        self, text: str
    ) -> None:
        stream, found = ObjectStream(last="followups"), []
        for char in text:
            found += stream.feed(char)
            if len(found) == 1:
                break
        assert found == [{"type": "a"}]
        rest = text[text.index('"a"}') + len('"a"}') :]
        rest += '\n以上是"回答"，用到 {表 3}。'
        assert stream.feed(rest) == [{"type": "b"}, {"followups": ["q"]}]
        assert (stream.close(), stream.broken, stream.ended) == ([], 0, True)

    def test_output_that_stops_halfway_is_not_taken_for_finished(self) -> None:
        stream = ObjectStream(last="followups")
        assert stream.feed('{"n": 1}\n{"text": "写到一半') == [{"n": 1}]
        assert (stream.close(), stream.broken, stream.ended) == ([], 1, False)
        whole = ObjectStream(last="followups")
        assert whole.feed('{"n": 1}\n{"followups": ["27" 屏上呢？"]}') == [{"n": 1}]
        assert whole.close() == [{"followups": ['27" 屏上呢？']}]
        assert (whole.broken, whole.ended) == (0, True)


class TestCitations:
    def test_quotes_are_located_and_numbers_compared(self) -> None:
        block = read(
            {
                "type": "stats",
                "items": [
                    {
                        "value": "74.5%",
                        "label": "对得上",
                        "cite": cite("61.2 to 74.5 on MATH", page=9),
                    },
                    {
                        "value": "80%",
                        "label": "数字不在引文里",
                        "cite": cite("Accuracy rises from 61.2"),
                    },
                    {
                        "value": "3×",
                        "label": "查无原文",
                        "cite": cite("three times faster"),
                    },
                ],
            }
        )
        assert block is not None
        first, second, third = block.items
        assert (first.cite.page, first.cite.found, first.cite.numbers) == (
            4,
            True,
            True,
        )
        assert (second.cite.found, second.cite.numbers) == (True, False)
        assert third.cite is None

    def test_model_cannot_claim_a_quote_was_found(self) -> None:
        claimed = cite("invented") | {"found": True, "numbers": True}
        block = read(
            {
                "type": "bars",
                "title": "t",
                "items": [
                    {"label": "a", "value": 1, "cite": claimed},
                    {"label": "b", "value": 2},
                ],
            }
        )
        assert block is not None
        assert iter_cites(block) == []

    def test_prose_marks_are_renumbered_after_a_citation_is_dropped(self) -> None:
        block = read(
            {
                "type": "prose",
                "text": "编造的[1]，真实的 [2]，越界的[7]。",
                "cites": [cite("invented"), cite("We propose sparse attention", 1)],
            }
        )
        assert block is not None
        assert block.text == "编造的，真实的[1]，越界的。"
        assert [item.page for item in block.cites] == [1]

    def test_a_quote_without_its_source_is_not_shown(self) -> None:
        assert read({"type": "quote", "text": "x", "cite": cite("invented")}) is None

    def test_unknown_papers_are_removed(self) -> None:
        picks = [
            {"paper": "arxiv:2501.00001", "reason": "r"},
            {"paper": "arxiv:9999.99999", "reason": "编造"},
        ]
        block = read({"type": "papers", "items": picks})
        assert block is not None
        assert [item.paper for item in block.items] == ["arxiv:2501.00001"]
        assert read({"type": "papers", "items": picks[1:]}) is None


class TestShapes:
    @pytest.mark.parametrize("strict", [True, False])
    @pytest.mark.parametrize(
        "record",
        [
            {"type": ["prose"], "text": "a"},
            {"type": {"a": 1}, "text": "a"},
            {"text": "没有类型"},
            {"type": "prose", "text": ["a"], "cites": {"page": 1}},
            {"type": "prose", "text": "a[1]", "cites": [["x"]]},
            {"type": "stats", "items": [{"value": 5, "label": "a", "cite": 7}]},
            {"type": "stats", "items": {"value": "5"}},
            {"type": "bars", "title": "t", "items": [{"label": "a", "value": "NaN"}]},
            {
                "type": "heatmap",
                "title": "t",
                "x_labels": ["a"],
                "y_labels": ["b"],
                "values": [[1e400]],
            },
            {"type": "papers", "items": [{"paper": ["a"], "reason": 1}]},
            {"type": "tree", "title": "t", "root": {"label": "a", "children": "b"}},
            {"type": "explorer", "title": "t", "inputs": [], "outputs": []},
        ],
        ids=lambda record: json.dumps(record)[:32] if isinstance(record, dict) else "",
    )
    def test_an_oddly_shaped_record_costs_only_itself(
        self, record: dict[str, Any], *, strict: bool
    ) -> None:
        """助手偶尔把字段写成别的形状；那一块作废，不能连累整份回答。"""
        checked = check_block(record, replace(SOURCES, strict=strict))
        assert (checked.block, checked.dropped > 0) == (None, True)

    @pytest.mark.parametrize(
        "record",
        [
            {"type": "unknown"},
            {
                "type": "heatmap",
                "title": "t",
                "x_labels": ["a", "b"],
                "y_labels": ["c"],
                "values": [[1]],
            },
            {
                "type": "table",
                "columns": [{"label": "a"}, {"label": "b"}],
                "rows": [{"cells": [{"text": "1"}]}],
            },
            {
                "type": "flow",
                "title": "t",
                "nodes": [{"id": "a", "label": "a"}, {"id": "b", "label": "b"}],
                "edges": [{"source": "a", "target": "missing"}],
            },
            {"type": "figure", "figure": "fig9"},
        ],
    )
    def test_blocks_that_cannot_be_drawn_are_dropped(
        self, record: dict[str, Any]
    ) -> None:
        assert read(record) is None

    def test_log_axis_falls_back_when_data_has_no_logarithm(self) -> None:
        points = [{"x": 0, "y": 1}, {"x": 10, "y": 2}]
        block = read(
            {
                "type": "lines",
                "title": "t",
                "x_scale": "log",
                "series": [{"name": "a", "points": points}],
            }
        )
        assert block is not None
        assert block.x_scale == "linear"

    def test_corner_brackets_become_curly_marks_except_in_a_quote(self) -> None:
        """中文引号全应用只用弯的；原文照抄，才对得上。"""
        japanese = Pages({1: "提案手法は「注意の再利用」により高速化する。"})
        block = read_block(
            {
                "type": "prose",
                "text": "它把「重用注意力」叫作『捷径』[1]。",
                "cites": [{"page": 1, "quote": "「注意の再利用」により高速化"}],
            },
            replace(SOURCES, papers={PAPER: japanese}),
        )
        assert block
        assert block.text == "它把“重用注意力”叫作‘捷径’[1]。"
        [found] = iter_cites(block)
        assert (found.quote, found.found) == ("「注意の再利用」により高速化", True)

    def test_latex_commands_survive_json_escapes(self) -> None:
        # 模型少写一个反斜杠时，\beta、\frac、\nu 会被 JSON 读成控制字符
        record = json.loads(
            r'{"type":"equation","latex":"\beta \frac{1}{\nu} \tau",'
            r'"terms":[{"symbol":"\beta","meaning":"动量"},{"symbol":"z","meaning":"?"}]}'
        )
        block = read(record)
        assert block is not None
        assert block.latex == r"\beta \frac{1}{\nu} \tau"
        assert [term.symbol for term in block.terms] == [r"\beta"]


class TestExplorer:
    @pytest.mark.parametrize(
        ("expr", "value"),
        [
            ("1-(1-p)^n", 0.75),
            ("max(n, 3) * log2(8)", 9),
            ("-n + sqrt(16)", 2),
            ("1/(p-0.5)", None),
            ("(0-1)^0.5", None),
            ("exp(10000)", None),
            ("q + 1", None),
            ("__import__('os')", None),
            ("n.real", None),
            ("9^9^9^9", None),
        ],
    )
    def test_expressions_are_evaluated_from_a_closed_grammar(
        self, expr: str, value: float | None
    ) -> None:
        got = evaluate(expr, {"p": 0.5, "n": 2})
        assert got == (None if value is None else pytest.approx(value))

    def test_inputs_are_kept_inside_their_range(self) -> None:
        record = {
            "type": "explorer",
            "title": "t",
            "inputs": [
                {
                    "id": "n",
                    "label": "n",
                    "min": 0,
                    "max": 8,
                    "value": 99,
                    "scale": "log",
                }
            ],
            "outputs": [{"id": "y", "label": "y", "expr": "n*2"}],
            "x": "n",
            "y": "missing",
        }
        block = read(record)
        assert block is not None
        assert (block.inputs[0].value, block.inputs[0].scale) == (8, "linear")
        assert (block.x, block.y) == ("", "")
        assert (
            read(record | {"outputs": [{"id": "y", "label": "y", "expr": "n+"}]})
            is None
        )


def test_every_block_type_is_documented_for_the_model() -> None:
    kinds = {
        member.model_fields["type"].annotation.__args__[0]
        for member in Block.__args__[0].__args__
    }
    assert kinds == set(_SHAPES)
    text = guide("prose", "bars")
    assert _SHAPES["bars"] in text
    assert _SHAPES["flow"] not in text


@pytest.mark.parametrize("shape", _SHAPES.values(), ids=_SHAPES)
def test_examples_never_leave_a_required_text_empty(shape: str) -> None:
    """模型会照着样子留空，整块因此作废；列表短、几选一的写法不影响它照抄。"""
    (example,) = ObjectStream().feed(shape)
    assert "string_too_short" not in _complaints(example)


def _complaints(record: dict[str, Any]) -> set[str]:
    try:
        TypeAdapter(Block).validate_python(record)
    except ValidationError as exc:
        return {error["type"] for error in exc.errors()}
    return set()


def test_sample_answer_used_by_the_interface_passes_the_same_checks() -> None:
    path = Path(__file__).parents[2] / "web/fixtures/explore/ask.json"
    thread = json.loads(path.read_text())
    quotes: dict[str, dict[int, str]] = {}
    for turn in thread["turns"]:
        for item in _cites(turn["blocks"]):
            quotes.setdefault(item["paper"], {})[item["page"]] = item["quote"]
    sources = Sources(
        papers={key: Pages(pages) for key, pages in quotes.items()},
        known=thread["papers"].keys(),
        figures={
            (block["paper"], block["figure"])
            for turn in thread["turns"]
            for block in turn["blocks"]
            if block["type"] == "figure"
        },
    )
    for turn in thread["turns"]:
        for block in turn["blocks"]:
            assert read_block(block, sources) is not None, block["type"]


def _cites(value: object) -> list[dict[str, Any]]:
    if isinstance(value, dict):
        own = [value] if "quote" in value and "page" in value else []
        return own + [c for item in value.values() for c in _cites(item)]
    if isinstance(value, list):
        return [c for item in value for c in _cites(item)]
    return []
