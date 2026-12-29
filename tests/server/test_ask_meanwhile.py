"""助手迟迟不出声时：轮流给读者看本机已有的句子，它一开口就让开。"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Literal

import pytest
from dual_kit import write_dual
from explore_library import paper, reading

from texlate.server.evidence import Pages
from texlate.server.explore import steps as steps_module
from texlate.server.explore.extract import Evidence
from texlate.server.explore.meanwhile import gist, glimpses, in_turn
from texlate.server.explore.steps import Steps
from texlate.server.explore.threads import Reading
from texlate.server.schemas.explore import AskTurn

if TYPE_CHECKING:
    from pathlib import Path

    from texlate.server.explore.corpus import LibraryPaper

_MOMENT = 0.02
_THIRD = "On long videos the latency of the encoder falls by a whole third."
_GPU = "The latency was only ever measured on one GPU."
_PAGES = Pages(
    {
        1: "FrameLite: Faster Video Encoding We distill a small video encoder.",
        2: "The student predicts merged\ntokens directly. Latency falls by a third.",
        3: f"{_GPU} We test short videos.",
    }
)


@pytest.fixture
def steps(monkeypatch: pytest.MonkeyPatch) -> Steps:
    monkeypatch.setattr(steps_module, "_QUIET", _MOMENT)
    turn = AskTurn(
        question="为什么更快？",
        status="running",
        steps=[],
        blocks=[],
        followups=[],
        started_at=0,
    )
    return Steps(turn, "zh", lambda: None)


def _shown(steps: Steps, lines: list[str], *, speaks_after: float) -> list[str]:
    """助手在 ``speaks_after`` 秒后开口，此前此后读者依次看到的话。"""
    step = steps.begin("skimming")
    seen: list[str] = []

    async def watch(seconds: float) -> None:
        end = asyncio.get_running_loop().time() + seconds
        while asyncio.get_running_loop().time() < end:
            if seen[-1:] != [step.detail]:
                seen.append(step.detail)
            await asyncio.sleep(_MOMENT / 10)

    async def run() -> None:
        async with steps.meanwhile(step, lambda: lines):
            await watch(speaks_after)
            step.detail = "摘到一条"
            await watch(3 * _MOMENT)
        await watch(3 * _MOMENT)

    asyncio.run(run())
    return seen


def test_a_quiet_assistant_leaves_room_for_one_line_after_another(steps: Steps) -> None:
    seen = _shown(steps, ["第一句", "第二句"], speaks_after=6 * _MOMENT)
    assert seen == ["", "第一句", "第二句", "摘到一条"]


def test_an_assistant_that_speaks_soon_is_never_talked_over(steps: Steps) -> None:
    assert _shown(steps, ["第一句"], speaks_after=_MOMENT / 4) == ["", "摘到一条"]


def test_nothing_is_said_when_there_is_nothing_to_show(steps: Steps) -> None:
    assert _shown(steps, [], speaks_after=3 * _MOMENT) == ["", "摘到一条"]


def test_a_step_that_is_over_is_left_alone(steps: Steps) -> None:
    step = steps.begin("skimming")

    async def run() -> None:
        async with steps.meanwhile(step, lambda: ["第一句"]):
            pass
        steps.end(step)
        await asyncio.sleep(3 * _MOMENT)

    asyncio.run(run())
    assert step.detail == ""


def test_a_paper_is_introduced_in_the_language_of_the_interface() -> None:
    lite = paper("lite", "FrameLite", "We distill an encoder. It is fast.")
    studied = paper("lite", "FrameLite", "We distill an encoder.", reading=reading())
    assert gist(lite, "en") == "We distill an encoder."
    assert gist(studied, "zh") == "省时但不涨点"
    assert gist(studied, "en") == "We distill an encoder."
    assert gist(paper("bare", "Untitled"), "zh") == ""


def _translated(folder: Path, *chunks: tuple[int, str, str]) -> LibraryPaper:
    """一篇有译本的论文；每段是原文页码、原文和译文。"""
    rows = [{"en": en, "zh": zh} for _, en, zh in chunks]
    places = {f"s{seq}": {"o": page} for seq, (page, _, _) in enumerate(chunks)}
    lite = paper("lite", "FrameLite")
    lite.dual = write_dual(folder, rows, **places)
    return lite


@pytest.mark.parametrize(
    ("lang", "lines"),
    [
        (
            "zh",
            [
                (3, "长视频的时延降了三分之一。"),
                (2, "学生直接预测词元。"),
                (3, "只测了一种显卡的时延。"),
            ],
        ),
        (
            "en",
            [
                (3, _THIRD),
                (2, "The student predicts merged tokens at a low latency."),
                (3, _GPU),
            ],
        ),
    ],
)
def test_the_translation_is_quoted_page_by_page_starting_with_the_best_match(
    tmp_path: Path, lang: Literal["zh", "en"], lines: list[tuple[int, str]]
) -> None:
    lite = _translated(
        tmp_path,
        (
            2,
            "We start simple. The student predicts merged tokens at a low latency.",
            "先从简单的说起。学生直接预测词元。",
        ),
        (
            3,
            f"{_THIRD} {_GPU}",
            "长视频的时延降了三分之一。只测了一种显卡的时延。",
        ),
        (
            9,
            "The latency of long videos on other pages is not what we read.",
            "没读到。",
        ),
    )
    wanted = ["latency on long videos"]
    assert glimpses(lite, _PAGES, [1, 2, 3], wanted, lang) == lines


@pytest.mark.parametrize(
    "sentence",
    [
        "Latency of long video encoders.",
        "Table shows the latency of every encoder we could get to run on long videos.",
        "To cut the latency of long videos we introduce, a small and fast video encoder.",
        "We define the latency of a long video as the sum of its two separate parts:",
    ],
    ids=["小标题", "表的编号没了", "方法名没了", "公式没了"],
)
def test_a_line_that_reads_as_broken_is_not_shown(
    tmp_path: Path, sentence: str
) -> None:
    lite = _translated(tmp_path, (2, sentence, "译文。"))
    assert glimpses(lite, _PAGES, [2], ["latency of long videos"], "zh") == []


def test_without_a_translation_the_pages_themselves_are_quoted() -> None:
    lite = paper("lite", "FrameLite: Faster Video Encoding")
    wanted = ["student latency", "video encoder"]
    assert glimpses(lite, _PAGES, [1, 2, 3], wanted, "zh") == [
        (2, "The student predicts merged tokens directly."),
        (3, _GPU),
    ]


def test_passages_already_found_are_told_paper_by_paper() -> None:
    def found(key: str, *says: str) -> Reading:
        quotes = [Evidence(paper=key, quote="原文", says=text) for text in says]
        return Reading(paper=key, quotes=quotes)

    told = in_turn([found("a", "甲一", "甲二", "甲三"), found("b", "", "乙二")])
    assert [quote.says for quote in told] == ["甲一", "乙二", "甲二", "甲三"]
