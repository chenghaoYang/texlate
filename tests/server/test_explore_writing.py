"""请助手写今天的一期：用户允许了才写，本机的先看着，写坏了就留着它，并说清原因。"""

from __future__ import annotations

import asyncio
from datetime import timedelta
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

import pytest
import pytest_asyncio
from editor_kit import CHART, PROVEN, Assistant, story, topic
from explore_library import library, paper, reading
from today_kit import Net, papers, switched_on

from texlate.server.local_agents import AgentError
from texlate.server.schemas.blocks import iter_cites

if TYPE_CHECKING:
    from collections.abc import AsyncIterator
    from pathlib import Path

    from starlette.testclient import TestClient
    from today_kit import Desktop

    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.schemas.explore import Edition, TodayState

_NO_QUOTA = "Claude Code额度用完了，1月5日15:00恢复"


def _papers() -> list[LibraryPaper]:
    leaf = paper("d", "LeafDraft: Leaves", "spec", reading=reading(), age=40)
    return [*papers(), leaf]


@pytest_asyncio.fixture
async def desktop(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[Desktop]:
    """一台允许了助手每天撰写的电脑。"""
    machine = switched_on(tmp_path, monkeypatch)
    machine.corpus = library(*_papers(), groups={})
    machine.saved["explore_daily"] = True
    yield machine
    await machine.today.close()


@pytest.fixture
def assistant(monkeypatch: pytest.MonkeyPatch) -> Assistant:
    return Assistant(monkeypatch)


def _by(edition: Edition) -> dict[str, str]:
    """每种版式是谁写的。"""
    return {story.format: story.by for story in edition.stories}


async def _written(desktop: Desktop) -> Edition:
    state = await desktop.settled()
    assert state.job.error == ""
    assert state.edition is not None
    return state.edition


async def _again(desktop: Desktop) -> TodayState:
    await desktop.today.write("local", again=True)
    return await desktop.settled()


# ---------- 写之前 ----------


@pytest.mark.asyncio
async def test_nothing_is_handed_over_until_the_reader_allows_it(
    desktop: Desktop, assistant: Assistant
) -> None:
    desktop.saved["explore_daily"] = False
    state = await desktop.settled()
    assert state.edition is not None
    assert (state.consent, assistant.asked) == (False, [])


@pytest.mark.asyncio
async def test_local_issue_is_there_at_once_and_gives_way_to_the_written_one(
    desktop: Desktop, assistant: Assistant
) -> None:
    assistant.topics.insert(0, None)
    state = await desktop.read()
    before = state.edition
    assert before is not None
    assert (before.agent, set(_by(before).values())) == ("", {"local"})
    assert (state.job.status, state.job.stage) == (
        "running",
        "Claude Code正在挑今天的题目",
    )
    assistant.gate.set()
    after = await _written(desktop)
    assert (after.agent, after.model) == ("claude", "claude-test")
    assert _by(after) == dict.fromkeys(("cover", "number", "question"), "agent")
    assert after.headline == "猜得准不如验得快"
    assert after.intro == "两篇都在省算力，省的却不是同一笔账。"
    assert after.stories[0].kicker == "今日主线"
    assert after.stories[0].papers == ["task:a", "task:b"]
    assert after.built_at > before.built_at
    assert all(cite.found for each in after.stories for cite in iter_cites(each.blocks))


@pytest.mark.asyncio
async def test_progress_counts_the_stories_already_written(
    desktop: Desktop, assistant: Assistant
) -> None:
    for kind in ("number", "question"):
        assistant.stories[kind].insert(0, None)
    await desktop.read()
    await assistant.reached("cover", "number", "question")
    before = (await desktop.read()).job.progress
    await asyncio.sleep(0.05)
    job = (await desktop.read()).job
    assert job.stage == "Claude Code正在写3则，已写好1则"
    assert before <= job.progress < 1


@pytest.mark.asyncio
async def test_writing_waits_until_the_new_papers_are_in(
    desktop: Desktop, assistant: Assistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    net = Net(desktop, monkeypatch)
    state = await desktop.read()
    assert state.job.stage == "正在查arXiv上的新论文"
    assert assistant.asked == []
    net.gate.set()
    after = await _written(desktop)
    assert after.agent == "claude"
    assert "NewDraft0" in assistant.prompts["lineup"]


@pytest.mark.asyncio
async def test_a_small_library_is_left_to_the_local_issue(
    desktop: Desktop, assistant: Assistant
) -> None:
    desktop.corpus = library(*papers(), groups={})
    state = await desktop.settled()
    assert (state.job.status, assistant.asked) == ("idle", [])
    # 用户自己点了，才告诉他为什么写不了。
    state = await _again(desktop)
    assert state.job.error.startswith("论文库里的论文还太少")
    assert assistant.asked == []


# ---------- 一天一次 ----------


@pytest.mark.asyncio
async def test_an_issue_is_written_once_a_day(
    desktop: Desktop, assistant: Assistant
) -> None:
    first = await _written(desktop)
    calls = len(assistant.asked)
    desktop.now += timedelta(hours=1)
    assert await _written(desktop) == first
    desktop.start()
    assert await _written(desktop) == first
    assert len(assistant.asked) == calls
    desktop.now += timedelta(days=1)
    assistant.topics[0] = topic("cover", "NodeDraft", "LeafDraft")
    assistant.topics[1] = topic("number", "TreeDraft")
    after = await _written(desktop)
    assert (after.date, after.agent) == ("2026-12-31", "claude")
    # 昨天登过的标题交代给它，免得写重。
    assert "猜得准不如验得快" in assistant.prompts["lineup"]


@pytest.mark.asyncio
async def test_rewriting_asks_for_other_topics_than_the_ones_on_the_page(
    desktop: Desktop, assistant: Assistant
) -> None:
    first = await _written(desktop)
    # 同样的两篇还想当封面：今天已经讲过，不要。
    assistant.topics.insert(1, topic("versus", "TreeDraft", "LineDraft"))
    table = {
        "type": "table",
        "columns": [
            {"label": "甲", "paper": "<TreeDraft>"},
            {"label": "乙", "paper": "<LineDraft>"},
        ],
        "rows": [
            {"label": label, "cells": [{"text": text, "cite": "‹2x faster›"}] * 2}
            for label, text in (("做法", "先猜再验"), ("代价", "多一个小模型"))
        ],
    }
    assistant.stories["versus"] = story("两种猜法", PROVEN, table)
    after = (await _again(desktop)).edition
    assert after is not None
    assert "猜得准不如验得快" in assistant.prompts["lineup"]
    assert "versus" in _by(after)
    assert after.stories[0].id != first.stories[0].id


@pytest.mark.asyncio
async def test_a_paper_added_later_does_not_disturb_what_was_written(
    desktop: Desktop, assistant: Assistant
) -> None:
    first = await _written(desktop)
    added = paper("x", "XBot: Agents", "agent", reading=reading())
    desktop.corpus = library(*_papers(), added, groups={})
    after = await _written(desktop)
    assert (after.stories, after.built_at) == (first.stories, first.built_at)
    assert after.agent == "claude"
    assert assistant.steps.count("lineup") == 1


@pytest.mark.asyncio
async def test_a_written_issue_stays_in_its_language_until_it_is_rewritten(
    desktop: Desktop, assistant: Assistant
) -> None:
    first = await _written(desktop)
    desktop.corpus = library(*_papers(), groups={}, lang="en")
    assert await _written(desktop) == first
    assert assistant.steps.count("lineup") == 1


@pytest.mark.asyncio
async def test_stories_that_gave_way_are_not_told_again_the_next_day(
    desktop: Desktop, assistant: Assistant
) -> None:
    before = await desktop.read()
    assert before.edition is not None
    await _written(desktop)
    desktop.now += timedelta(days=1)
    desktop.saved["explore_daily"] = False
    after = (await desktop.settled()).edition
    assert after is not None
    seen = {each.id for each in before.edition.stories}
    assert seen.isdisjoint(each.id for each in after.stories)
    assert assistant.steps.count("lineup") == 1


# ---------- 没写成 ----------


@pytest.mark.asyncio
@pytest.mark.parametrize("step", ["lineup", "stories"])
async def test_a_failure_keeps_the_local_issue_and_says_why(
    desktop: Desktop, assistant: Assistant, step: str
) -> None:
    if step == "lineup":
        assistant.topics = [AgentError(_NO_QUOTA)]
    else:
        assistant.stories = {
            kind: [AgentError(_NO_QUOTA)] for kind in assistant.stories
        }
    state = await desktop.settled()
    assert (state.job.status, state.job.error) == ("error", _NO_QUOTA)
    assert state.edition is not None
    assert state.edition.agent == ""
    calls = len(assistant.asked)
    # 不自动重试，也不换别家；重新打开应用也一样，原因还在。
    desktop.start()
    state = await desktop.settled()
    assert (state.job.error, len(assistant.asked)) == (_NO_QUOTA, calls)
    assert {agent for _, agent in assistant.asked} == {"claude"}


@pytest.mark.asyncio
async def test_choosing_another_assistant_after_a_failure_lets_that_one_write(
    desktop: Desktop, assistant: Assistant
) -> None:
    assistant.topics.insert(0, AgentError(_NO_QUOTA))
    await desktop.settled()
    del assistant.topics[0]
    desktop.saved["explore_agent"] = "agy"
    after = await _written(desktop)
    assert after.agent == "agy"
    # 写好以后再换，今天的不再重写。
    desktop.saved["explore_agent"] = "codex"
    assert (await _written(desktop)).agent == "agy"


@pytest.mark.asyncio
async def test_an_unexpected_error_is_admitted_without_details(
    desktop: Desktop, assistant: Assistant
) -> None:
    assistant.topics = [RuntimeError("论文原文")]
    state = await desktop.settled()
    assert (state.job.status, state.job.error) == ("error", "撰写时出了错")
    assert state.edition is not None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "broken",
    [
        story("半截", PROVEN)[:1],
        story("没有图", PROVEN, PROVEN),
        story(
            "数字查不到", {"type": "prose", "text": "它快了37.5%。‹2x faster›"}, CHART
        ),
        [AgentError("Claude Code超过10分钟没有完成，已停止")],
    ],
    ids=["cut short", "nothing to look at", "unfounded", "failed"],
)
async def test_a_story_that_falls_through_is_filled_in_locally(
    desktop: Desktop, assistant: Assistant, broken: list[Any]
) -> None:
    assistant.stories["number"] = broken
    after = await _written(desktop)
    assert _by(after) == {"cover": "agent", "number": "local", "question": "agent"}
    assert after.agent == "claude"


@pytest.mark.asyncio
async def test_a_lost_cover_is_filled_in_even_when_its_paper_leads_another_story(
    desktop: Desktop, assistant: Assistant
) -> None:
    # 本机编排的封面讲 TreeDraft；它已经是写好的那则数字的主角，要换一篇来讲。
    assistant.topics[:2] = [topic("cover", "LeafDraft"), topic("number", "TreeDraft")]
    assistant.stories["cover"] = story("半截")[:1]
    after = await _written(desktop)
    first = after.stories[0]
    assert (first.format, first.by) == ("cover", "local")
    assert first.papers[0] != "task:a"
    assert _by(after)["number"] == "agent"


@pytest.mark.asyncio
async def test_a_lost_cover_leaves_no_words_about_it_in_the_opening(
    desktop: Desktop, assistant: Assistant
) -> None:
    assistant.stories["cover"] = story("半截")[:1]
    after = await _written(desktop)
    assert _by(after) == {"cover": "local", "number": "agent", "question": "agent"}
    assert "同一笔账" not in after.intro


@pytest.mark.asyncio
async def test_an_issue_mostly_unproven_is_not_published(
    desktop: Desktop, assistant: Assistant
) -> None:
    for kind in ("cover", "number"):
        assistant.stories[kind] = story("没有依据", {"type": "prose", "text": "都行。"})
    state = await desktop.settled()
    assert state.job.error == "Claude Code写的几则大多没有通过原文核对"
    assert state.edition is not None
    assert state.edition.agent == ""


# ---------- 停下和重来 ----------


@pytest.mark.asyncio
async def test_turning_it_off_stops_the_writing(
    desktop: Desktop, assistant: Assistant
) -> None:
    assistant.topics.insert(0, None)
    assert (await desktop.read()).job.status == "running"
    await assistant.reached("lineup")
    desktop.saved["explore_daily"] = False
    state = await desktop.settled()
    assert (state.job.status, state.job.error) == ("idle", "")
    assistant.gate.set()
    await asyncio.sleep(0.05)
    after = await desktop.edition()
    assert (after.agent, assistant.steps) == ("", ["lineup"])


@pytest.mark.asyncio
async def test_closing_midway_starts_over_next_time_but_not_forever(
    desktop: Desktop, assistant: Assistant
) -> None:
    assistant.topics.insert(0, None)
    for _ in range(2):
        assert (await desktop.read()).job.status == "running"
        await assistant.reached("lineup")
        await asyncio.sleep(0.02)
        await desktop.today.close()
        desktop.start()
    state = await desktop.settled()
    assert (state.job.status, state.job.error) == ("idle", "")
    assert assistant.steps == ["lineup", "lineup"]
    # 用户自己点了，照样写。
    assistant.gate.set()
    assert (await _again(desktop)).edition is not None
    assert (await desktop.edition()).agent == "claude"


@pytest.mark.asyncio
@pytest.mark.parametrize("midway", [True, False], ids=["while writing", "afterwards"])
async def test_asking_for_the_local_issue_settles_the_day(
    desktop: Desktop, assistant: Assistant, *, midway: bool
) -> None:
    if midway:
        assistant.topics.insert(0, None)
        await desktop.read()
    else:
        await _written(desktop)
    state = await desktop.today.rebuild("local")
    assert state.edition is not None
    assert (state.edition.agent, set(_by(state.edition).values())) == ("", {"local"})
    calls = len(assistant.asked)
    desktop.start()
    after = await _written(desktop)
    assert (after.agent, len(assistant.asked)) == ("", calls)


@pytest.mark.asyncio
async def test_a_paper_replaced_while_it_was_written_about_is_left_out(
    desktop: Desktop, assistant: Assistant
) -> None:
    assistant.stories["cover"].insert(0, None)
    await desktop.read()
    await assistant.reached("cover", "number", "question")
    replaced = _papers()
    replaced[0].original = "第二版"
    desktop.corpus = library(*replaced, groups={})
    assistant.gate.set()
    after = await _written(desktop)
    assert _by(after)["cover"] == "local"
    assert _by(after)["number"] == "agent"


@pytest.mark.asyncio
async def test_allowing_it_before_there_are_papers_is_no_mistake(
    desktop: Desktop, assistant: Assistant
) -> None:
    desktop.corpus = library(groups={})
    await desktop.today.write("local", again=False)
    desktop.corpus = library(*papers(), groups={})
    state = await desktop.settled()
    assert (state.job.error, assistant.asked) == ("", [])
    desktop.corpus = library(*_papers(), groups={})
    assert (await _written(desktop)).agent == "claude"


# ---------- 接口 ----------


def _post(client: TestClient, **action: object) -> tuple[int, dict[str, Any]]:
    response = client.post("/api/explore/today", json=action)
    return response.status_code, response.json()


def test_an_assistant_is_never_asked_without_permission(client: TestClient) -> None:
    status, refused = _post(client, mode="agent")
    assert status == HTTPStatus.CONFLICT
    assert refused["detail"] == "还没有允许助手撰写今日刊"
    assert not client.get("/api/explore/today").json()["consent"]


def test_permission_and_the_chosen_assistant_are_remembered(client: TestClient) -> None:
    status, state = _post(client, mode="agent", consent=True, agent="agy")
    assert (status, state["consent"], state["agent"]) == (HTTPStatus.OK, True, "agy")
    # 换一批题目重写，不用再问一次。
    assert _post(client, mode="agent")[0] == HTTPStatus.OK
    status, state = _post(client, mode="agent", consent=False)
    assert (status, state["consent"], state["agent"]) == (HTTPStatus.OK, False, "agy")
    assert _post(client, mode="agent")[0] == HTTPStatus.CONFLICT
