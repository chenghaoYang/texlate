"""原文逐页提取与引文核对：分栏的论文读得通，断词与引号写法不影响核对。"""

from __future__ import annotations

import asyncio
import time
from pathlib import Path

import pytest

from texlate.server import evidence
from texlate.server.evidence import TABLES, Pages, read_pages, run_quietly

_LEFT = [
    "We study how small encoders learn com-",
    "pressed features from a large teacher and",
    "measure what this costs on long videos. The",
    "student sees every frame, the teacher only",
    "some of them, and both share one decoder that",
    "never changes while the student is trained.",
    "",
    "Model          FPS    Accuracy",
    "Teacher (8B)   2.1    61.2",
    "Student (ours) 5.8    60.9",
]
_RIGHT = [
    "tors, which we call the “anchor” set. Each",
    "anchor keeps its own position, so a clip of",
    "256 frames costs no more than thirty-two did",
    "before. We compare Gemini-2.5 with our model",
    "on five benchmarks and report the average of",
    "three runs; the spread stays within −0.4 to",
    "0.6 points on all of them, which is less than",
    "the gap between two neighbouring checkpoints",
    "of the teacher itself during the last epoch.",
    "",
]
#: 按栏提取时，表格一列一列地给出
_TABLE_BY_COLUMN = (
    "Model\nTeacher (8B)\nStudent (ours)\n\nFPS\n2.1\n5.8\n\nAccuracy\n61.2\n60.9"
)


def _pages(monkeypatch: pytest.MonkeyPatch, layout: str, flow: str) -> dict[int, str]:
    async def extract(command: list[str]) -> bytes:
        await asyncio.sleep(0)
        return (layout if "-layout" in command else flow).encode()

    monkeypatch.setattr(evidence, "run_quietly", extract)
    return asyncio.run(read_pages(Path("paper.pdf")))[0]


@pytest.fixture
def two_columns(monkeypatch: pytest.MonkeyPatch) -> Pages:
    """一页分两栏的论文，左栏底部有一张表。"""
    layout = "\n".join(
        f"{left:<50}{right}".rstrip() for left, right in zip(_LEFT, _RIGHT, strict=True)
    )
    prose = "\n".join(_LEFT[:6]).replace("com-\npressed", "compressed")
    flow = "\n\n".join((prose, _TABLE_BY_COLUMN, "\n".join(_RIGHT)))
    return Pages(_pages(monkeypatch, layout, flow))


@pytest.mark.parametrize(
    "quote",
    [
        "measure what this costs on long videos. The student sees every frame",
        "so a clip of 256 frames costs no more than thirty-two did before",
        "learn compressed features from a large teacher",
    ],
)
def test_sentences_running_over_lines_are_found_in_two_column_papers(
    two_columns: Pages, quote: str
) -> None:
    assert two_columns.locate(quote, 1) == 1


def test_table_rows_stay_together_in_two_column_papers(two_columns: Pages) -> None:
    text = two_columns.pages[1]
    assert "Model  FPS  Accuracy\nTeacher (8B)  2.1  61.2\nStudent (ours)" in text
    assert two_columns.locate("Student (ours) 5.8 60.9", 1) == 1
    assert "61.2  of the teacher" not in text


def test_single_column_pages_keep_their_layout(monkeypatch: pytest.MonkeyPatch) -> None:
    layout = "\n".join((*_LEFT[:6], "", "Teacher (8B)      2.1     61.2"))
    flow = "\n".join((*_LEFT[:6], "", "Teacher (8B)", "2.1", "61.2"))
    assert _pages(monkeypatch, layout, flow) == {1: layout}


@pytest.mark.parametrize(
    ("quote", "found"),
    [
        # 断行时加上的连字符、原有的连字符
        ("learn compressed features", True),
        ("learn com-pressed features", True),
        ("compare Gemini 2.5 with", True),
        ("than thirty two did", True),
        # 弯引号、长横线与减号
        ('call the "anchor" set', True),
        ("within -0.4 to 0.6 points", True),
        # 负号不能丢，词也不能换
        ("within 0.4 to 0.6 points", False),
        ("learn condensed features", False),
        ("", False),
    ],
)
def test_only_spacing_hyphens_and_quote_marks_may_differ(
    quote: str, *, found: bool
) -> None:
    pages = Pages({3: "\n".join((*_LEFT[:6], *_RIGHT))})
    assert pages.locate(quote, 3) == (3 if found else None)


def test_a_wrong_page_is_corrected_only_when_there_is_one_match() -> None:
    pages = Pages({1: "Costs fall by half.", 2: "See above.", 3: "See above."})
    assert pages.locate("Costs fall by half", 7) == 1
    assert pages.locate("See above", 1) is None
    assert pages.locate("See above", 3) == 3  # noqa: PLR2004 -- 上面写在第 3 页


def test_a_quote_is_followed_to_the_nearest_page_it_now_stands_on() -> None:
    pages = Pages({2: "Costs fall by half.", 5: "See above.", 9: "See above."})
    assert pages.moved("Costs fall by half", 3) == 2  # noqa: PLR2004 -- 只在第 2 页
    assert [pages.moved("See above", at) for at in (4, 5, 8)] == [5, 5, 9]
    assert pages.moved("No such line", 3) == 3  # noqa: PLR2004 -- 找不到就不动


@pytest.mark.parametrize(
    ("quote", "found"),
    [
        ("Ours 3 5.8 1,536", True),
        ("Ours 3 5.8", True),
        ("by 35 % on long videos", True),
        ("from 12, 24 and 48", True),
        # 两格连成了一个数，或把一个数拆成了两个
        ("Ours 35.8 1,536", False),
        ("by 3 5% on long videos", False),
        # 从一个数的中间开始或结束
        ("8 1,536 It is faster", False),
        ("Ours 3 5.8 1", False),
        ("It is faster by 3", False),
        # 太短，哪里都找得到
        ("Ours 3", False),
        ("Rank", False),
    ],
)
def test_a_quote_neither_cuts_nor_joins_numbers(quote: str, *, found: bool) -> None:
    page = (
        "Method  Rank  FPS\nOurs  3  5.8  1,536\nIt is faster by 35% on long videos,\n"
        "rising from 12, 24 and 48."
    )
    assert (Pages({4: page}).locate(quote, 4) is not None) is found


@pytest.mark.parametrize(
    ("quote", "found"),
    [
        ("111x", True),
        ("111 ×", True),
        ("5.8", True),
        ("35%", True),
        # 印着两处，说不准是哪一处
        ("24", False),
        # 只是另一个数的一部分，或者丢了单位
        ("11x", False),
        ("0.4", False),
        ("35", False),
        # 负号不能丢，范围的一头也不算
        ("2.5", False),
        ("7.1", False),
        # 只有页码是这个数
        ("7", False),
        # 不是数
        ("FPS", False),
    ],
)
def test_a_lone_number_counts_when_the_paper_prints_it_once(
    quote: str, *, found: bool
) -> None:
    """引文只抄了一个“111x”，全文又只有一处时，说的就是它。"""
    table = "Method  Rank  FPS\nOurs  3  5.8  1,536"
    pages = Pages(
        {
            2: f"It is 111x faster, by 35% at best.\n{table}\n{TABLES}\n{table}",
            7: "Of 24 tasks, 24 gain; 10.4 drops to 0.45, by -2.5 or 7.1-9.3.\n  7\n",
        }
    )
    at = 2 if found else None
    assert [pages.locate(quote, page) for page in (2, 7, None)] == [at] * 3


def test_number_ranges_are_not_joined_into_one_number() -> None:
    assert Pages({1: "between 10-20 samples"}).locate("between 1020 samples", 1) is None


def test_a_tool_that_hangs_is_given_up_with_everything_it_started(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setattr(evidence, "_LIMIT_S", 0.2)
    late = tmp_path / "late"
    command = ["/bin/sh", "-c", f"(sleep 0.8; touch {late}) & wait"]
    assert asyncio.run(run_quietly(command)) is None
    time.sleep(1)
    assert not late.exists()
