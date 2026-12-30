"""图表里的数配错了对象：数在引文里，说的却是同一块里的另一项。"""

from __future__ import annotations

from typing import Any

import pytest

from texlate.server.evidence import Pages
from texlate.server.explore.blockio import Sources, read_block
from texlate.server.schemas.blocks import iter_cites

PAPER = "task:lite"
STUDENT = "The student reaches an FID of 65.7 on this set."
TEACHER = "The teacher reaches 61.2 with four times the compute."


def verdicts(page: str, *items: tuple[str, float, str], **more: Any) -> list[str]:  # noqa: ANN401 -- 块的其余字段
    """每根柱子的核对结果；对得上的是空的。"""
    bars = [
        {"label": label, "value": value, "cite": {"page": 5, "quote": quote}}
        for label, value, quote in items
    ]
    sources = Sources(papers={PAPER: Pages({5: page})}, current=PAPER, strict=True)
    record = {"type": "bars", "title": "t", "items": bars, **more}
    block = read_block(record, sources)
    assert block is not None
    cites = [*iter_cites(block)]
    assert [cite.numbers for cite in cites] == [
        not any(each.why for each in cite.said) for cite in cites
    ]
    return [cite.said[0].why for cite in cites]


@pytest.mark.parametrize("names", [("Student", "Teacher"), ("学生", "教师")])
def test_two_bars_with_their_numbers_swapped_are_both_called_out(
    names: tuple[str, str],
) -> None:
    """引文放宽到了下一句，数虽然都在里面，说的却是另一项。"""
    student, teacher = names
    page = f"{STUDENT} {TEACHER}"
    swapped = verdicts(page, (student, 61.2, STUDENT), (teacher, 65.7, TEACHER))
    assert swapped == ["row", "row"]
    right = verdicts(page, (student, 65.7, STUDENT), (teacher, 61.2, TEACHER))
    assert right == ["", ""]


def test_a_sentence_that_only_says_it_is_left_alone() -> None:
    first = "The student is a compact encoder."
    second = "It reaches 65.7, ahead of the teacher."
    page = f"{first} {second} {TEACHER}"
    found = verdicts(page, ("Student", 65.7, first), ("Teacher", 61.2, TEACHER))
    assert found == ["", ""]


def test_a_sentence_that_names_both_is_left_alone() -> None:
    both = "The student reaches 65.7 while the teacher stays at 61.2."
    assert verdicts(both, ("Student", 61.2, both), ("Teacher", 65.7, both)) == ["", ""]


def test_a_name_the_paper_never_uses_proves_nothing() -> None:
    page = f"{STUDENT} {TEACHER}"
    assert verdicts(
        page, ("本文方法", 65.7, STUDENT), ("Student 对照", 61.2, TEACHER)
    ) == [
        "",
        "",
    ]


def test_an_ordinary_word_is_not_taken_for_a_name() -> None:
    fast = "LiteFrame runs in 532.3 ms with the same accuracy."
    page = f"{fast} Latency matters. Accuracy is 65.7 on average."
    found = verdicts(
        page, ("Latency", 532.3, fast), ("Accuracy", 65.7, "Accuracy is 65.7")
    )
    assert found == ["", ""]


@pytest.mark.parametrize("name", ["挑 token（免训练）", "Token Filter"])
def test_a_rival_named_only_to_compare_with_is_not_the_subject(name: str) -> None:
    """“相对甲，TF 从 516.4 降到 314.9”：后一个数不是甲的，句子里也没写它的全名。"""
    said = "Relative to Full Image, TF reduces latency from 516.4 to 314.9 ms."
    page = f"{said} The token filter keeps every token."
    found = verdicts(page, ("Full Image（全送）", 516.4, said), (name, 314.9, said))
    assert found == ["", ""]


def test_a_common_noun_inside_a_chinese_name_is_not_a_name() -> None:
    said = "Full Image needs 516.4 ms and TF 314.9 ms."
    page = f"{said} Every token is kept."
    found = verdicts(page, ("Full Image", 516.4, said), ("挑 token", 314.9, said))
    assert found == ["", ""]


def test_a_table_row_that_belongs_to_another_item_is_called_out() -> None:
    rows = ("Student (ours)  5.8  65.7", "Teacher  4.3  61.2")
    page = "Model  FPS  FID\n" + "\n".join(rows)
    swapped = verdicts(page, ("Teacher", 65.7, rows[0]), ("Student", 61.2, rows[1]))
    assert swapped == ["row", "row"]
