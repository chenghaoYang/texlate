"""提问接口：回答逐块写成、处处有据，停下、出错、重启都不丢已有的内容。"""

from __future__ import annotations

import json
import time
from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

import pytest
from ask_kit import (
    DRAFT,
    DRAFT_ROW,
    ENDING,
    LITE,
    LITE_ROW,
    TEXTS,
    URL,
    Arxiv,
    Assistant,
    ask,
    plan_line,
    post,
    read,
    settle,
    shelve,
    spelled,
    until,
)
from conftest import make_app, store_call
from starlette.testclient import TestClient

from texlate.server.explore import steps, study
from texlate.server.local_agents import AgentError

if TYPE_CHECKING:
    from collections.abc import Callable
    from pathlib import Path

PROSE = {"type": "prose", "text": "看八倍的帧更快。[E1]"}
CHART = {
    "type": "bars",
    "title": "时延降了三分之一",
    "unit": "ms",
    "items": [
        {"label": "FrameLite", "value": 532.3, "cite": "E1"},
        {"label": "Teacher", "value": 814.5, "cite": "E2"},
    ],
}
TEACHER_ROW = {"page": 3, "at": "表 1", "quote": "Teacher 65.3 814.5", "says": "原模型"}


@pytest.fixture
def assistant(monkeypatch: pytest.MonkeyPatch) -> Assistant:
    return Assistant(monkeypatch)


@pytest.fixture
def keys(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    return shelve(client, monkeypatch)


def _written(turn: dict[str, Any]) -> bool:
    return bool(turn["blocks"])


def _quotes(step: dict[str, Any]) -> list[dict[str, Any]]:
    return step["quotes"]


def _now(turn: dict[str, Any]) -> str:
    return turn["steps"][-1]["detail"]


def _says(words: str) -> Callable[[dict[str, Any]], bool]:
    """最后一步正说着这句话。"""
    return lambda turn: turn["steps"][-1:] and _now(turn) == words


def _states(turn: dict[str, Any]) -> list[str]:
    return [step["state"] for step in turn["steps"]]


class TestAnswering:
    def test_every_number_leads_back_to_the_page_it_came_from(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        assistant.quotes[LITE] = [LITE_ROW, TEACHER_ROW]
        assistant.blocks = [PROSE, CHART, ENDING]
        thread = ask(client, "FrameLite 为什么更快？")
        assert thread["turns"][0]["status"] in {"queued", "running"}
        turn = settle(client, thread["id"])
        assert (turn["status"], turn["dropped"], turn["error"]) == ("done", 0, "")
        prose, bars = turn["blocks"]
        assert prose["text"] == "看八倍的帧更快[1]。"
        (cite,) = prose["cites"]
        assert cite["paper"] == keys[LITE]
        assert (cite["page"], cite["quote"]) == (3, "FrameLite 65.7 532.3")
        assert all(bar["cite"]["numbers"] for bar in bars["items"])
        assert turn["followups"] == ["训练要多少卡？"]
        assert turn["model"] == "claude-test"
        shown = read(client, thread["id"])
        assert shown["title"] == "两种提速"
        assert shown["papers"][keys[LITE]]["title"] == LITE

    def test_only_passages_found_in_the_paper_reach_the_writer(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        invented = {"page": 3, "quote": "FrameLite is 99.9% accurate", "says": "编的"}
        assistant.quotes[LITE] = [invented, LITE_ROW]
        settle(client, ask(client, "FrameLite 有多准？")["id"])
        (prompt,) = assistant.heard("write")
        assert "E1 [第 3 页 表 1] 时延 532.3 毫秒 原文: FrameLite 65.7 532.3" in prompt
        assert "99.9" not in prompt

    def test_a_chart_without_support_leaves_a_note_in_its_place(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        items = [{**bar, "value": bar["value"] * 2} for bar in CHART["items"]]
        assistant.quotes[LITE] = [LITE_ROW, TEACHER_ROW]
        assistant.blocks = [{**CHART, "items": items}, PROSE, ENDING]
        turn = settle(client, ask(client, "快多少？")["id"])
        note, prose = turn["blocks"]
        assert (note["type"], note["tone"]) == ("callout", "warning")
        assert note["title"] == "没有画出「时延降了三分之一」"
        assert "查不到" in note["text"]
        assert prose["type"] == "prose"
        assert turn["dropped"] == len(items)

    def test_the_steps_say_what_was_read_and_found(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys, assistant
        turn = settle(client, ask(client, "快多少？")["id"])
        assert set(_states(turn)) == {"done"}
        lines = [f"{step['label']} | {step['detail']}" for step in turn["steps"]]
        assert lines[0] == "从2篇里挑出2篇 | FrameLite、Second Chance"
        assert "读FrameLite第1–4页 | 摘出1处原文" in lines
        assert lines[-1] == "写回答 | 1块，引用1处原文"

    def test_papers_picked_without_the_assistant_say_so(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.plan = [AgentError("Claude Code超过1分钟没有完成，已停止")]
        turn = settle(client, ask(client, "FrameLite 快多少？")["id"])
        assert turn["status"] == "done"
        label = "助手没给出判断，按检索从2篇里挑出2篇"
        assert turn["steps"][0]["label"] == label

    def test_each_passage_shows_up_the_moment_it_is_found(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        assistant.plan = [plan_line(LITE)]
        assistant.quotes[LITE] = [LITE_ROW, None, TEACHER_ROW]
        thread = ask(client, "快多少？")["id"]
        turn = until(client, thread, lambda turn: any(map(_quotes, turn["steps"])))
        ((quote,),) = filter(None, map(_quotes, turn["steps"]))
        assert (quote["says"], quote["at"]) == ("时延 532.3 毫秒", "表 1")
        cite = quote["cite"]
        assert (cite["paper"], cite["page"]) == (keys[LITE], 3)
        assert cite["found"]
        assert cite["numbers"]
        assistant.release(client)
        (first, second) = _quotes(settle(client, thread)["steps"][1])
        assert first == quote
        assert second["cite"]["quote"] == "Teacher 65.3 814.5"

    def test_waiting_shows_how_far_the_assistant_has_thought(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.blocks = [1640, None, PROSE, ENDING]
        thread = ask(client, "快多少？")["id"]
        seen = "从2处原文里挑用得上的，已想约1,600个词元"
        turn = until(client, thread, _says(seen))
        assert turn["blocks"] == []
        assistant.release(client)
        assert settle(client, thread)["status"] == "done"

    def test_waiting_shows_what_is_being_picked_and_written(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.plan = [spelled(plan_line("论文1"))[:-9], None]
        assistant.blocks = [spelled(CHART)[:-9], None]
        thread = ask(client, "FrameLite 快多少？")["id"]
        until(client, thread, _says("挑中FrameLite"))
        assistant.release(client)
        settle(client, thread)
        assistant.gate.clear()
        assistant.plan = [plan_line(LITE)]
        ask(client, "它呢？", thread_id=thread)
        until(client, thread, _says("正在画图：时延降了三分之一，写到Teacher"))
        assistant.release(client)

    def test_a_silent_assistant_leaves_the_reader_something_to_read(
        self,
        client: TestClient,
        keys: dict[str, str],
        assistant: Assistant,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        monkeypatch.setattr(steps, "_QUIET", 0.01)
        enrich, task_id = client.app.state.store.library.enrich, keys[LITE][5:]
        store_call(client, enrich, task_id, 1, "小编码器能看更多帧。", [])
        assistant.plan = [None, plan_line(LITE)]
        assistant.quotes[LITE] = [None, LITE_ROW]
        assistant.blocks = [None, PROSE, ENDING]
        thread = ask(client, "FrameLite 快多少？")["id"]
        for line in (
            "FrameLite：小编码器能看更多帧。",
            f"第3页：{' '.join(TEXTS[LITE][3].split())}",
            "已摘到FrameLite第3页表1：时延532.3毫秒",
        ):
            until(client, thread, _says(line))
            assistant.nudge(client)
        assert settle(client, thread)["status"] == "done"

    @pytest.mark.parametrize(
        ("agent", "effort"), [("claude", "medium"), ("agy", "low")]
    )
    def test_an_assistant_slow_to_start_is_asked_to_think_less(
        self,
        client: TestClient,
        keys: dict[str, str],
        assistant: Assistant,
        agent: str,
        effort: str,
    ) -> None:
        del keys
        client.put("/api/settings", json={"explore_agent": agent})
        turn = settle(client, ask(client, "快多少？")["id"])
        assert (turn["agent"], turn["model"]) == (agent, f"{agent}-test")
        steps = {"plan": "low", "read": effort, "write": effort}
        assert dict(assistant.efforts) == steps

    def test_an_answer_in_the_wrong_format_is_an_error_not_an_empty_page(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.blocks = ["抱歉，我不太确定。"]
        turn = settle(client, ask(client, "快多少？")["id"])
        assert turn["status"] == "error"
        assert "重试" in turn["error"]
        assert _states(turn)[-1] == "error"


class TestReading:
    def test_one_unreadable_paper_does_not_stop_the_others(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.quotes[LITE] = [AgentError("Claude Code超过4分钟没有完成")]
        turn = settle(client, ask(client, "对比两篇")["id"])
        assert turn["status"] == "done"
        failed = [step for step in turn["steps"] if step["state"] == "error"]
        assert [step["detail"] for step in failed] == ["Claude Code超过4分钟没有完成"]
        assert "Acceptance rises" in assistant.heard("write")[0]

    def test_nothing_is_written_when_no_paper_could_be_read(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.quotes = {title: [AgentError("请先登录")] for title in (LITE, DRAFT)}
        thread = ask(client, "对比两篇")
        turn = settle(client, thread["id"])
        assert (turn["status"], turn["error"]) == ("error", "请先登录")
        assert assistant.heard("write") == []
        assistant.quotes = {LITE: [LITE_ROW], DRAFT: [DRAFT_ROW]}
        post(client, f"/{thread['id']}/resume")
        assert settle(client, thread["id"])["status"] == "done"
        assert len(assistant.heard("plan")) == 1

    def test_readers_sharing_a_long_paper_each_report_their_own_finds(
        self,
        client: TestClient,
        keys: dict[str, str],
        assistant: Assistant,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        monkeypatch.setattr(study, "_ROOM", 90)
        assistant.plan = [plan_line(LITE)]
        thread = ask(client, "它有多快？", scope=[keys[LITE]])["id"]
        steps = settle(client, thread)["steps"]
        finds = [step["detail"] for step in steps if step["label"].startswith("读")]
        assert len(finds) > 1
        assert set(finds) == {"摘出1处原文"}

    def test_a_comparison_also_reads_where_the_hardware_is_named(
        self,
        client: TestClient,
        keys: dict[str, str],
        assistant: Assistant,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        del keys
        appendix = {5: "Our prompts are listed here. ", 6: "We used one H200 GPU. "}
        for page, text in appendix.items():
            monkeypatch.setitem(TEXTS[LITE], page, text * 5)
        monkeypatch.setattr(study, "_ROOM", 400)
        for kind, pages in (("compare", "1–4、6"), ("explain", "1–5")):
            assistant.plan = [plan_line(LITE, DRAFT, kind=kind)]
            turn = settle(client, ask(client, "两篇哪个更快？")["id"])
            labels = [step["label"] for step in turn["steps"]]
            assert f"读FrameLite第{pages}页" in labels

    def test_a_limited_question_reads_only_those_papers(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        assistant.plan = [None, plan_line()]
        thread = ask(client, "它有多快？", scope=[keys[DRAFT]])
        turn = until(client, thread["id"], lambda turn: turn["steps"])
        assert turn["steps"][0]["label"] == "想想在你选的1篇里找什么"
        assistant.release(client)
        turn = settle(client, thread["id"])
        assert turn["steps"][0]["label"] == "按你选的1篇回答"
        (prompt,) = assistant.heard("read")
        assert f"标题: {DRAFT}" in prompt
        assistant.plan = [plan_line(LITE)]
        ask(client, "全库里还有谁更快？", thread_id=thread["id"])
        settle(client, thread["id"])
        assert "FrameLite" in assistant.heard("plan")[-1]
        assert read(client, thread["id"])["scope"] == []

    def test_a_limit_to_papers_no_longer_in_the_library_is_refused(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys, assistant
        body = {"question": "它有多快？", "scope": ["task:gone"]}
        assert client.post(URL, json=body).status_code == HTTPStatus.BAD_REQUEST

    def test_a_survey_also_looks_at_papers_it_does_not_read_closely(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.plan = [plan_line(LITE, kind="survey")]
        turn = settle(client, ask(client, "综述我的库")["id"])
        assert len(assistant.heard("read")) == 1
        assert "翻另外1篇的精读" in [step["label"] for step in turn["steps"]]


class TestStoppingAndResuming:
    def test_what_was_written_stays_and_the_rest_is_added(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.quotes[LITE] = [LITE_ROW, TEACHER_ROW]
        assistant.blocks = [PROSE, None, CHART, ENDING]
        thread = ask(client, "快多少？")
        until(client, thread["id"], _written)
        stopped = post(client, f"/{thread['id']}/stop")["turns"][-1]
        assert (stopped["status"], len(stopped["blocks"])) == ("stopped", 1)
        assert set(_states(stopped)) == {"done"}

        assistant.blocks = [CHART, ENDING]
        post(client, f"/{thread['id']}/resume")
        turn = settle(client, thread["id"])
        assert [block["type"] for block in turn["blocks"]] == ["prose", "bars"]
        assert turn["status"] == "done"
        assert len(assistant.heard("plan")) == 1
        assert len(assistant.heard("read")) == 2  # noqa: PLR2004 -- 两篇各读一次
        assert "看八倍的帧更快。" in assistant.heard("write")[-1]

    def test_papers_already_read_are_not_read_again(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.quotes[DRAFT] = [None]
        thread = ask(client, "对比两篇")

        def half(turn: dict[str, Any]) -> bool:
            return _states(turn).count("done") == 2  # noqa: PLR2004 -- 挑选与其中一篇

        until(client, thread["id"], half)
        post(client, f"/{thread['id']}/stop")
        assistant.quotes[DRAFT] = [DRAFT_ROW]
        post(client, f"/{thread['id']}/resume")
        assert settle(client, thread["id"])["status"] == "done"
        read_titles = [prompt.split("标题: ")[1] for prompt in assistant.heard("read")]
        assert [title.startswith(LITE) for title in read_titles].count(True) == 1
        assert "FrameLite 65.7 532.3" in assistant.heard("write")[-1]

    def test_time_spent_stopped_does_not_count(
        self,
        client: TestClient,
        keys: dict[str, str],
        assistant: Assistant,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        del keys
        assistant.blocks = [PROSE, None, PROSE, ENDING]
        thread = ask(client, "快多少？")
        until(client, thread["id"], _written)
        first = post(client, f"/{thread['id']}/stop")["turns"][-1]
        used = first["finished_at"] - first["started_at"]
        clock = time.time
        monkeypatch.setattr(time, "time", lambda: clock() + 3600)
        assistant.release(client)
        post(client, f"/{thread['id']}/resume")
        turn = settle(client, thread["id"])
        total = turn["finished_at"] - turn["started_at"]
        assert used <= total < used + 60

    def test_a_finished_answer_cannot_be_resumed(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys, assistant
        thread = ask(client, "快多少？")
        settle(client, thread["id"])
        response = client.post(f"{URL}/{thread['id']}/resume")
        assert response.status_code == HTTPStatus.CONFLICT


class TestAskingAgain:
    """停下或失败的一问再问一次。"""

    AGAIN = {"type": "prose", "text": "重新答的。"}  # noqa: RUF012 -- 只读

    def _stopped(self, client: TestClient, assistant: Assistant) -> str:
        """写了一块就停下的一问。"""
        assistant.blocks = [PROSE, None]
        thread = ask(client, "快多少？")["id"]
        until(client, thread, _written)
        post(client, f"/{thread}/stop")
        return thread

    def test_the_half_answer_stays_until_the_new_one_has_something_to_show(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        thread = self._stopped(client, assistant)
        assistant.blocks = [None, self.AGAIN, ENDING]
        ask(client, "快多少？", thread_id=thread)
        turn = until(client, thread, lambda _: len(assistant.heard("write")) > 1)
        assert [block["text"] for block in turn["blocks"]] == ["看八倍的帧更快[1]。"]
        assert "已经写好的部分" not in assistant.heard("write")[-1]
        assistant.release(client)
        settle(client, thread)
        (turn,) = read(client, thread)["turns"]
        assert [block["text"] for block in turn["blocks"]] == ["重新答的。"]

    def test_the_half_answer_is_kept_when_the_new_one_fails(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        thread = self._stopped(client, assistant)
        assistant.blocks = [AgentError("额度用完了")]
        ask(client, "快多少？", thread_id=thread)
        turn = settle(client, thread)
        assert (turn["status"], turn["error"]) == ("error", "额度用完了")
        assert [block["text"] for block in turn["blocks"]] == ["看八倍的帧更快[1]。"]
        assistant.blocks = [self.AGAIN, ENDING]
        post(client, f"/{thread}/resume")
        turn = settle(client, thread)
        assert [block["text"] for block in turn["blocks"]] == [
            "看八倍的帧更快[1]。",
            "重新答的。",
        ]

    def test_an_earlier_question_asked_again_becomes_the_last_one(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        """界面只跟着最后一轮走；排在前面的重新答起来，就没有人看，也停不下来。"""
        del keys
        thread = self._stopped(client, assistant)
        assistant.blocks = [PROSE, ENDING]
        ask(client, "省多少？", thread_id=thread)
        assert settle(client, thread)["status"] == "done"
        assistant.blocks = [self.AGAIN, None]
        again = ask(client, "快多少？", thread_id=thread)
        assert [turn["question"] for turn in again["turns"]] == ["省多少？", "快多少？"]
        until(client, thread, _written)
        post(client, f"/{thread}/stop")
        first, last = read(client, thread)["turns"]
        assert (first["status"], last["status"]) == ("done", "stopped")

    def test_the_answer_in_progress_is_not_mixed_up(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        """正在答第二问时重问第一问，前面少了一轮，第二问照样记到自己头上。"""
        del keys
        thread = self._stopped(client, assistant)
        assistant.blocks = [PROSE, None, ENDING]
        ask(client, "省多少？", thread_id=thread)
        until(client, thread, _written)
        ask(client, "快多少？", thread_id=thread)
        assistant.release(client)
        settle(client, thread)
        done = [
            (turn["question"], turn["status"], len(turn["blocks"]))
            for turn in read(client, thread)["turns"]
        ]
        assert done == [("省多少？", "done", 1), ("快多少？", "done", 1)]


class TestRestart:
    @pytest.fixture
    def interrupted(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, assistant: Assistant
    ) -> tuple[Path, str]:
        """写到一半时程序被强行结束，存档停在那一刻。"""
        assistant.blocks = [PROSE, None]
        with TestClient(make_app(tmp_path)) as client:
            shelve(client, monkeypatch)
            thread_id = ask(client, "快多少？")["id"]
            until(client, thread_id, _written)
            path = client.app.state.data_dir / "explore" / "asks" / f"{thread_id}.json"
            saved = path.read_bytes()
        assert json.loads(saved)["talk"]["turns"][0]["status"] == "running"
        path.write_bytes(saved)
        return path, thread_id

    def test_nothing_is_left_running_and_the_answer_can_go_on(
        self, tmp_path: Path, assistant: Assistant, interrupted: tuple[Path, str]
    ) -> None:
        path, thread_id = interrupted
        saved = json.loads(path.read_bytes())["talk"]
        with TestClient(make_app(tmp_path)) as client:
            (row,) = client.get(URL).json()["threads"]
            assert row["status"] == "stopped"
            (turn,) = read(client, thread_id)["turns"]
            assert len(turn["blocks"]) == 1
            assert turn["finished_at"] == saved["updated_at"]
            assistant.blocks = [{"type": "prose", "text": "接着写的。"}, ENDING]
            post(client, f"/{thread_id}/resume")
            turn = settle(client, thread_id)
            assert [block["text"] for block in turn["blocks"]] == [
                "看八倍的帧更快[1]。",
                "接着写的。",
            ]

    def test_a_block_that_no_longer_parses_does_not_take_the_thread_with_it(
        self, tmp_path: Path, interrupted: tuple[Path, str]
    ) -> None:
        path, thread_id = interrupted
        saved = json.loads(path.read_bytes())
        saved["talk"]["turns"][0]["blocks"].append({"type": "hologram", "text": "?"})
        path.write_text(json.dumps(saved))
        with TestClient(make_app(tmp_path)) as client:
            (turn,) = read(client, thread_id)["turns"]
            assert [block["type"] for block in turn["blocks"]] == ["prose"]

    def test_closing_the_app_stops_the_answer_and_keeps_it(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, assistant: Assistant
    ) -> None:
        assistant.blocks = [PROSE, None]
        with TestClient(make_app(tmp_path)) as client:
            shelve(client, monkeypatch)
            thread_id = ask(client, "快多少？")["id"]
            until(client, thread_id, _written)
        path = tmp_path / "data" / "explore" / "asks" / f"{thread_id}.json"
        (turn,) = json.loads(path.read_bytes())["talk"]["turns"]
        assert (turn["status"], len(turn["blocks"])) == ("stopped", 1)


class TestQueue:
    def test_one_question_at_a_time_in_the_order_asked(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.blocks = [PROSE, None, ENDING]
        first, second, third = (ask(client, f"第 {n} 问？")["id"] for n in range(3))
        until(client, first, _written)
        assert read(client, second)["turns"][0]["status"] == "queued"
        assert post(client, f"/{second}/stop")["turns"][0]["status"] == "stopped"
        assistant.release(client)
        assert settle(client, third)["status"] == "done"
        assert settle(client, first)["status"] == "done"
        assert read(client, second)["turns"][0]["blocks"] == []
        asked = [
            prompt.split("读者的问题: ")[1][:6] for prompt in assistant.heard("plan")
        ]
        assert asked == ["第 0 问？", "第 2 问？"]

    def test_a_failure_does_not_hold_up_the_next(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.blocks = [None, AgentError("额度用完了")]
        first = ask(client, "第一问？")["id"]
        second = ask(client, "第二问？")["id"]
        assistant.release(client)
        assert settle(client, first)["error"] == "额度用完了"
        assert settle(client, second)["error"] == "额度用完了"


class TestDeleting:
    def test_a_deleted_thread_can_be_brought_back(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys, assistant
        thread = ask(client, "快多少？")["id"]
        settle(client, thread)
        assert client.delete(f"{URL}/{thread}").json()["threads"] == []
        assert client.get(f"{URL}/{thread}").status_code == HTTPStatus.NOT_FOUND
        (row,) = post(client, f"/{thread}/restore")["threads"]
        assert (row["id"], row["status"]) == (thread, "done")
        assert len(read(client, thread)["turns"][0]["blocks"]) == 1

    def test_a_question_still_waiting_survives_being_deleted_and_restored(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.blocks = [PROSE, None, ENDING]
        first = ask(client, "第一问？")["id"]
        until(client, first, _written)
        resumed, asked = (ask(client, f"第{n}问？")["id"] for n in ("二", "三"))
        post(client, f"/{asked}/stop")
        for thread in (resumed, asked):
            client.delete(f"{URL}/{thread}")
            post(client, f"/{thread}/restore")
        post(client, f"/{resumed}/resume")
        ask(client, "那显存呢？", thread_id=asked)
        assistant.release(client)
        assert settle(client, resumed)["status"] == "done"
        assert settle(client, asked)["status"] == "done"
        listed = {row["id"] for row in client.get(URL).json()["threads"]}
        assert listed == {first, resumed, asked}

    def test_deleting_stops_the_answer(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.blocks = [PROSE, None]
        thread = ask(client, "快多少？")["id"]
        until(client, thread, _written)
        client.delete(f"{URL}/{thread}")
        post(client, f"/{thread}/restore")
        (turn,) = read(client, thread)["turns"]
        assert (turn["status"], len(turn["blocks"])) == ("stopped", 1)

    def test_threads_deleted_a_month_ago_are_cleared_away(
        self,
        tmp_path: Path,
        monkeypatch: pytest.MonkeyPatch,
        assistant: Assistant,
    ) -> None:
        del assistant
        with TestClient(make_app(tmp_path)) as client:
            shelve(client, monkeypatch)
            thread = ask(client, "快多少？")["id"]
            settle(client, thread)
            client.delete(f"{URL}/{thread}")
        path = tmp_path / "data" / "explore" / "asks" / f"{thread}.json"
        clock = time.time
        with TestClient(make_app(tmp_path)) as client:
            client.get(URL)
        assert path.exists()
        monkeypatch.setattr(time, "time", lambda: clock() + 31 * 86400)
        with TestClient(make_app(tmp_path)) as client:
            client.get(URL)
        assert not path.exists()


class TestSuggestions:
    def test_each_one_comes_with_the_papers_it_would_read(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        """点下去就只问那几篇；一起读过的几篇，以后不再请人一起问。"""
        listed = client.get(URL).json()
        named = [key for each in listed["suggestions"] for key in each["papers"]]
        assert set(named) == listed["papers"].keys() == set(keys.values())
        both = next(e for e in listed["suggestions"] if len(e["papers"]) > 1)
        thread = ask(client, both["question"], scope=both["papers"])
        settle(client, thread["id"])
        (prompt,) = assistant.heard("plan")
        assert "读者限定只看上面这几篇" in prompt
        left = client.get(URL).json()["suggestions"]
        assert left
        assert all(set(e["papers"]) != set(both["papers"]) for e in left)


class TestNames:
    def test_a_paper_keeps_the_name_the_reader_gave_it(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.plan = [plan_line(DRAFT, called="better drafts")]
        assistant.quotes[DRAFT] = [DRAFT_ROW]
        assistant.blocks = [{"type": "prose", "text": "论文1 猜两次。[E1]"}, ENDING]
        thread = ask(client, "better drafts 快在哪？")["id"]
        turn = settle(client, thread)
        assert turn["steps"][1]["label"].startswith("读Better Drafts第")
        assert turn["blocks"][0]["text"] == "Better Drafts 猜两次[1]。"
        assistant.plan = [plan_line(DRAFT)]
        ask(client, "它在代码上呢？", thread_id=thread)
        assert settle(client, thread)["blocks"][0]["text"].startswith("Better Drafts")


class TestFollowUp:
    def test_it_knows_what_was_said_and_what_was_read(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.quotes[LITE] = [LITE_ROW, TEACHER_ROW]
        thread = ask(client, "FrameLite 有多快？")["id"]
        settle(client, thread)
        assistant.quotes[LITE] = []
        ask(client, "原模型呢？", thread_id=thread)
        turn = settle(client, thread)
        assert turn["status"] == "done"
        assert "问: FrameLite 有多快？" in assistant.heard("plan")[-1]
        assert "看八倍的帧更快。" in assistant.heard("plan")[-1]
        prompt = assistant.heard("write")[-1]
        assert "这是追问" in prompt
        assert "Teacher 65.3 814.5" in prompt
        assert len(read(client, thread)["turns"]) == 2  # noqa: PLR2004 -- 一问一追问

    def test_it_starts_from_the_papers_just_read(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        assistant.plan = [plan_line(DRAFT)]
        thread = ask(client, "多猜一次有用吗？")["id"]
        settle(client, thread)
        assistant.plan = [None, plan_line(DRAFT)]
        ask(client, "那和 FrameLite 比呢？", thread_id=thread)
        until(client, thread, lambda turn: turn["steps"] and bool(_now(turn)))
        shown = read(client, thread)["turns"][-1]
        assert _now(shown) == "先看到Second Chance、FrameLite"
        assistant.release(client)
        assert settle(client, thread)["status"] == "done"


class TestArxiv:
    PAPERS = (
        ("2612.00001", "Token Merging for Long Videos", "2026-12-01"),
        ("2605.00000", LITE, "2026-05-01"),
    )
    ABOUT = "Merging tokens before the encoder halves the latency of long videos."

    def test_new_papers_speak_only_from_their_abstracts(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        arxiv = Arxiv(client, *self.PAPERS, about=self.ABOUT)
        assistant.plan = [plan_line(LITE, search=("video token compression",))]
        assistant.blocks = [{"type": "prose", "text": "论文2 也这么做。[E2]"}]
        thread = ask(client, "还有谁让视频编码更快？")["id"]
        turn = settle(client, thread)
        (block,) = turn["blocks"]
        (cite,) = block["cites"]
        assert (cite["paper"], cite["page"]) == ("arxiv:2612.00001", None)
        assert cite["quote"] == self.ABOUT
        assert "论文2" not in block["text"]
        assert "只有摘要" in assistant.heard("write")[0]
        assert "arxiv:2605.00000" not in assistant.heard("write")[0]
        papers = read(client, thread)["papers"]
        assert papers.keys() == {keys[LITE], "arxiv:2612.00001"}
        assert len(arxiv.queries) == 1

    def test_nothing_private_goes_out_with_the_search(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        store, task = client.app.state.store, keys[LITE].removeprefix("task:")
        store_call(
            client,
            partial(store.tasks.update_fields, task, source_name="kestrel-draft.pdf"),
        )
        store_call(
            client, partial(store.library.create, "local", "Orion 项目", [keys[LITE]])
        )
        arxiv = Arxiv(client, *self.PAPERS, about=self.ABOUT)
        assistant.plan = [plan_line(LITE)]
        question = "Does FrameLite help our Falcon product ship long videos sooner?"
        thread = ask(client, question)["id"]
        settle(client, thread)
        leaks = [
            "FrameLite latency",
            "faster video encoding framelite",
            "kestrel video draft",
            "orion video encoder",
            "falcon video product",
            "ship long videos sooner",
        ]
        assistant.plan = [plan_line(LITE, search=(*leaks, "video token compression"))]
        ask(client, "还有别的办法吗？", thread_id=thread)
        settle(client, thread)
        (query,) = (query.lower() for query in arxiv.queries)
        assert "video token compression" in query
        private = (
            "framelite kestrel orion falcon product ship sooner second drafts 项目"
        )
        assert [word for word in private.split() if word in query] == []

    def test_no_connection_still_gives_an_answer_from_the_library(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        Arxiv(client, reachable=False)
        assistant.plan = [plan_line(LITE, search=("video token compression",))]
        turn = settle(client, ask(client, "还有谁更快？")["id"])
        assert turn["status"] == "done"
        (failed,) = [step for step in turn["steps"] if step["state"] == "error"]
        assert failed["detail"] == "没有查成，只用库里的论文回答"

    def test_it_is_not_asked_when_the_reader_turned_it_off(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        arxiv = Arxiv(client, *self.PAPERS)
        assistant.plan = [plan_line(LITE, search=("video token compression",))]
        settle(client, ask(client, "还有谁更快？", web=False)["id"])
        assert arxiv.queries == []

    def test_an_empty_library_is_answered_from_new_papers_alone(
        self, client: TestClient, assistant: Assistant
    ) -> None:
        Arxiv(client, self.PAPERS[0], about=self.ABOUT)
        assistant.plan = [plan_line(search=("video token compression",))]
        turn = settle(client, ask(client, "怎么让视频编码更快？")["id"])
        assert turn["status"] == "done"
        assert turn["steps"][0]["label"] == "论文库还是空的，到arXiv上找"
        assert turn["blocks"][0]["cites"][0]["paper"] == "arxiv:2612.00001"

    def test_an_empty_library_without_a_search_says_what_to_do(
        self, client: TestClient, assistant: Assistant
    ) -> None:
        turn = settle(client, ask(client, "怎么更快？", web=False)["id"])
        assert turn["status"] == "error"
        assert "论文库还是空的" in turn["error"]
        assert assistant.prompts == []
