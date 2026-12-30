"""单篇精读：早期存档照常能看，逐块落盘，停止与失败都不丢已有内容。"""

from __future__ import annotations

import errno
import json
import time
from contextlib import contextmanager
from functools import partial
from http import HTTPStatus
from itertools import count
from pathlib import Path
from typing import TYPE_CHECKING, Any

import pytest
from conftest import force_status, mk_task_row, store_call
from insight_kit import (
    CLAIM,
    EARLY,
    EVIDENCE,
    FULL,
    METHOD,
    NEXT,
    NUMBERS,
    PAGES,
    TRUST,
    Agent,
    Line,
    Paper,
    block,
    cite,
    names,
)

from texlate.server import insight_service
from texlate.server.local_agents import AgentError
from texlate.server.paper_insight import FILE_NAME

if TYPE_CHECKING:
    from collections.abc import Iterator

    from fastapi.testclient import TestClient


@pytest.fixture
def agent(monkeypatch: pytest.MonkeyPatch) -> Agent:
    return Agent(monkeypatch)


def _full(*_: object) -> None:
    raise OSError(errno.ENOSPC, "No space left on device")


@contextmanager
def _unreadable(paper: Paper, *times: int) -> Iterator[None]:
    """这篇的存档读不出来，例如打开的文件一时太多；``times`` 限定只有第几次。"""
    real, turn = Path.read_bytes, count(1)

    def read_bytes(path: Path) -> bytes:
        ours = (path.parent.name, path.name) == (paper.id, FILE_NAME)
        if ours and (next(turn) in times or not times):
            raise OSError(errno.EMFILE, "Too many open files")
        return real(path)

    with pytest.MonkeyPatch.context() as patched:
        patched.setattr(Path, "read_bytes", read_bytes)
        yield


def test_early_files_are_shown_as_blocks_without_losing_a_word(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    paper.save(EARLY)
    state = paper.get()
    reading = state["reading"]
    assert names(reading) == ["claim", "method", "evidence", "trust"]
    assert (reading["legacy"], reading["pages"]) == (True, 22)
    # 金额和尖括号在正文语法里有特殊含义，须转义后原样显示。
    assert (
        r"每回合 \$0.067，对照 \$0.192，用 \<mull> 词元"
        in (block(reading, "method")["text"])
    )
    evidence = block(reading, "evidence")
    assert evidence["text"] == "- 均分 65.3 → 65.7[1]\n- LVBench 下降[2]"
    assert [(c["page"], c["found"]) for c in evidence["cites"]] == [
        (3, True),
        (4, True),
    ]
    # 一块最多带十二处出处，多出的另起一块，不丢弃。
    answer = state["thread"][0]
    assert [len(block["cites"]) for block in answer["blocks"]] == [12, 1]
    assert agent.prompts == []
    points = paper.points()
    assert points.takeaway == "省约三成时延。"
    assert "$0.067" in points.method
    # 作者说的与助手推断的用小标题分开。
    trust = block(reading, "trust")["text"]
    assert trust.endswith("\n\n### 推断\n\n价值主要在“省时”。")


_CHEAPER = "InternVL3-8B 换用 LiteFrame 看 256 帧，比看 32 帧省约三成时延"


@pytest.mark.parametrize(
    ("title", "rest"),
    [
        ("省约三成时延。", ""),
        ("均分略升：蒸馏要用 8 张卡训练 21 天才行。", ""),
        (f"{_CHEAPER}，均分仅略升，但蒸馏昂贵。", ""),
        (f"{_CHEAPER}；但蒸馏要用 8 张卡训练 21 天。", ""),
        (f"{_CHEAPER}。均分仅略升。", ""),
        (f"{_CHEAPER}；", "均分仅略升，且主要来自两个基准。"),
        (f"{_CHEAPER}；而且更准。", "蒸馏要用 8 张卡训练 21 天。"),
    ],
)
def test_an_early_conclusion_is_divided_only_where_both_halves_can_stand_alone(
    client: TestClient, title: str, rest: str
) -> None:
    paper = Paper(client)
    paper.save(EARLY | {"result": EARLY["result"] | {"takeaway": title + rest}})
    text = block(paper.get()["reading"], "claim")["text"]
    assert text == (f"{title[:-1]}\n\n{rest}" if rest else title)


def test_other_features_read_the_headline_and_the_doubts_without_markup(
    client: TestClient, agent: Agent
) -> None:
    del agent
    paper = Paper(client)
    paper.read()
    points = paper.points()
    assert points.takeaway == "看八倍的帧反而更快。"
    assert points.limitations[0] == "准确率优势很薄：LVBench 反而下降。"


def test_early_answers_are_kept_when_the_file_is_rewritten(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    paper.save(EARLY)
    before = paper.get()
    agent.script = ({"part": "answer", "type": "prose", "text": "要 21 天。"}, NEXT)
    paper.post("ask", "蒸馏多久?")
    after = paper.wait(lambda s: s["thread"][-1]["status"] == "done")
    assert after["reading"] == before["reading"]
    assert after["thread"][:-1] == before["thread"]
    assert paper.saved()["version"] == 2  # noqa: PLR2004


def test_blocks_appear_while_the_agent_is_still_writing(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    method = json.dumps(METHOD, ensure_ascii=False)
    half, rest = method[:30], method[30:]
    agent.script = (CLAIM, NUMBERS, half, None, rest, EVIDENCE, TRUST, NEXT)
    paper.post("analyze")
    state = paper.wait(lambda s: s["draft"] and s["draft"]["writing"] == "method")
    draft = state["draft"]
    assert (draft["status"], draft["stage"]) == ("running", "writing")
    assert names(draft) == ["claim", "numbers"]
    # 每写成一块就落盘，此刻断电也只丢正在写的那一块。
    assert names(paper.saved()["draft"]) == ["claim", "numbers"]
    client.portal.call(agent.gate.set)
    state = paper.wait(lambda s: s["reading"])
    assert state["draft"] is None
    assert names(state["reading"]) == [
        "claim",
        "numbers",
        "method",
        "evidence",
        "trust",
    ]
    assert state["reading"]["followups"] == ["LVBench 为什么下降？", "蒸馏要多少卡时？"]


def test_the_wait_before_the_first_word_shows_how_much_was_thought(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    agent.script = (600, 1200, None)
    paper.post("analyze")
    draft = paper.wait(lambda s: s["draft"] and s["draft"]["thought"])["draft"]
    assert (draft["stage"], draft["thought"]) == ("reading", 1200)


def test_the_usual_wait_comes_from_recent_readings_by_the_chosen_assistant(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    reading = paper.read()["reading"]
    # 从轮到这篇时算起，写好第一块、全部写完各记一次。
    assert reading["started_at"] <= reading["first_at"] <= reading["finished_at"]

    def record(name: str, first: float | None, whole: float, at: float) -> None:
        done = reading | {
            "agent": name,
            "started_at": at,
            "first_at": first and at + first,
            "finished_at": at + whole,
        }
        file = {"version": 2, "rev": 1, "reading": done, "draft": None}
        Paper(client, f"{name} {at}").save(file | {"thread": [], "papers": {}})

    now = time.time() + 1000
    for step, first in enumerate((20, 30, 40, 50, 60)):
        record("claude", first, first * 2, now + step)
    record("claude", None, 5, now + 10)  # 停下后接着写的，用时不完整
    record("codex", 200, 300, now + 11)  # 换了助手，快慢不能相互参考
    record("claude", 900, 990, now - 5000)  # 只看最近五篇，更早的不算
    assert Paper(client).get()["pace"] == {"first": 40, "whole": 80}
    index = client.get("/api/insights").json()
    assert (index["pace"], index["abreast"]) == ({"first": 40, "whole": 80}, 3)
    # 写好之后不用再等，也就不必算；早期的文字版还可以换成新版，照样算。
    assert paper.get()["pace"] is None
    paper.save(EARLY)
    assert paper.get()["pace"] == {"first": 40, "whole": 80}
    del agent


def test_the_first_wait_is_estimated_only_for_assistants_measured_before(
    client: TestClient, agent: Agent
) -> None:
    pace = Paper(client).get()["pace"]
    assert 0 < pace["first"] < pace["whole"]
    client.put("/api/settings", json={"explore_agent": "codex"}).raise_for_status()
    assert Paper(client).get()["pace"] is None
    del agent


def test_a_reading_written_in_two_goes_is_not_timed(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    agent.script = (CLAIM, NUMBERS, None)
    paper.post("analyze")
    paper.wait(lambda s: s["draft"] and s["draft"]["first_at"])
    paper.post("stop")
    agent.script = (METHOD, EVIDENCE, TRUST, NEXT)
    assert paper.read()["reading"]["first_at"] is None


def test_numbers_missing_from_the_paper_are_removed_and_counted(
    client: TestClient, agent: Agent
) -> None:
    del agent
    reading = Paper(client).read()["reading"]
    assert [i["label"] for i in block(reading, "numbers")["items"]] == ["时延"]
    bars = block(reading, "evidence")["items"]
    assert [(b["label"], b["cite"]["found"]) for b in bars] == [
        ("LiteFrame", True),
        ("InternVL3-8B", True),
    ]
    assert reading["dropped"] == 2  # noqa: PLR2004 -- 编造的准确率与目测的一根


def test_a_slip_in_the_format_is_mended_or_counted_apart(
    client: TestClient, agent: Agent
) -> None:
    """数没加引号照样能用；少一个右括号只丢那一块，不说成没通过核对。"""
    first, *_ = NUMBERS["items"]
    bare = {**NUMBERS, "items": [{**first, "value": 532.3, "unit": "ms"}]}
    torn = json.dumps(EVIDENCE, ensure_ascii=False).replace('"}}, {', '"}, {', 1)
    agent.script = (CLAIM, bare, METHOD, f"{torn}\n", TRUST, NEXT)
    reading = Paper(client).read()["reading"]
    assert names(reading) == ["claim", "numbers", "method", "trust"]
    assert (reading["dropped"], reading["garbled"]) == (0, 1)


def test_the_prompt_carries_every_readable_page_under_its_physical_number(
    client: TestClient, agent: Agent
) -> None:
    reading = Paper(client).read()["reading"]
    assert f"[第 3 页]\n{PAGES[3]}" in agent.prompts[0]
    assert reading["unread"] == [2]


def test_stopping_keeps_what_was_written_and_analyze_continues_from_there(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    agent.script = (CLAIM, NUMBERS, None)
    paper.post("analyze")
    paper.wait(lambda s: s["draft"] and len(s["draft"]["sections"]) > 1)
    stopped = paper.post("stop")["draft"]
    assert (stopped["status"], names(stopped)) == ("stopped", ["claim", "numbers"])
    agent.script = (METHOD, EVIDENCE, TRUST, NEXT)
    reading = paper.read()["reading"]
    assert names(reading)[:3] == ["claim", "numbers", "method"]
    assert "看八倍的帧反而更快" in agent.prompts[1]


def test_a_refresh_replaces_the_reading_only_when_it_is_complete(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    first = paper.read()["reading"]
    changed = {**CLAIM, "text": "新的结论。"}

    agent.script = (changed, None)
    paper.post("refresh")
    paper.wait(lambda s: s["draft"] and s["draft"]["sections"])
    assert paper.post("stop") == {**paper.get(), "reading": first, "draft": None}

    agent.script = (changed, AgentError("Claude Code 没有登录"))
    paper.post("refresh")
    failed = paper.wait(lambda s: s["draft"] and s["draft"]["status"] == "error")
    assert failed["reading"] == first
    assert failed["draft"]["error"] == "Claude Code 没有登录"

    agent.script = (changed, *FULL[1:])
    paper.post("refresh")
    done = paper.wait(lambda s: s["draft"] is None)
    assert block(done["reading"], "claim")["text"] == "新的结论。"


def test_a_refresh_that_lost_whole_sections_does_not_replace_the_reading(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    whole = paper.read()["reading"]
    # 引文是转述的，对不上原文，“关键数字”整节被去掉；“证据”干脆没写。
    loose = cite("LiteFrame reaches 65.7 points within 532.3 ms")
    unproven = {"value": "532.3 ms", "label": "时延", "cite": loose}
    changed = {**CLAIM, "text": "新的结论。"}
    agent.script = (changed, NUMBERS | {"items": [unproven]}, METHOD, TRUST, NEXT)
    paper.post("refresh")
    short = paper.wait(lambda s: s["draft"] and s["draft"]["status"] == "error")
    assert short["reading"] == whole
    assert short["draft"]["error"] == "助手没有写成“关键数字”“证据”"

    # 接着写时告诉助手缺哪几节，补齐了才换上。
    agent.script = (NUMBERS, EVIDENCE, NEXT)
    paper.post("analyze")
    done = paper.wait(lambda s: s["draft"] is None)["reading"]
    assert "numbers、evidence" in agent.prompts[-1]
    assert names(done) == names(whole)
    assert block(done, "claim")["text"] == "新的结论。"


def test_a_section_the_old_reading_never_had_is_not_asked_of_the_new_one(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    paper.save(EARLY)
    agent.script = (CLAIM, METHOD, EVIDENCE, TRUST, NEXT)
    paper.post("refresh")
    done = paper.wait(lambda s: s["draft"] is None)["reading"]
    assert names(done) == ["claim", "method", "evidence", "trust"]
    assert not done["legacy"]


def test_a_replaced_reading_can_be_swapped_back_and_forth(
    client: TestClient, agent: Agent, monkeypatch: pytest.MonkeyPatch
) -> None:
    def rewrite(conclusion: str) -> dict[str, Any]:
        agent.script = ({**CLAIM, "text": conclusion}, *FULL[1:])
        paper.post("refresh")
        return paper.wait(lambda s: s["draft"] is None)

    def swap(to: dict[str, Any]) -> dict[str, Any]:
        return paper.post("restore", finished_at=to["finished_at"])

    paper = Paper(client)
    first = paper.read()["reading"]
    assert paper.get()["previous"] is None
    state = rewrite("第二份。")
    second, kept = state["reading"], state["previous"]
    assert kept == {
        "agent": "claude",
        "finished_at": first["finished_at"],
        "legacy": False,
    }
    # 说的是换成哪一份，不是对调：重复一次还是它。
    for _ in range(2):
        state = swap(first)
        assert (state["reading"], paper.saved()["previous"]) == (first, second)
    assert paper.points().takeaway == "看八倍的帧反而更快。"
    with monkeypatch.context() as disk:
        disk.setattr(insight_service, "atomic_json", _full)
        body = {"action": "restore", "finished_at": second["finished_at"]}
        refused = client.post(paper.url, json=body)
    assert refused.status_code == HTTPStatus.INSUFFICIENT_STORAGE
    assert paper.get()["reading"] == first
    assert swap(second)["reading"] == second

    # 只留最近换下来的一份。
    third = rewrite("第三份。")
    assert third["previous"]["finished_at"] == second["finished_at"]
    gone = client.post(
        paper.url, json={"action": "restore", "finished_at": first["finished_at"]}
    )
    assert gone.status_code == HTTPStatus.NOT_FOUND


def test_an_early_reading_is_kept_when_it_is_replaced(
    client: TestClient, agent: Agent
) -> None:
    del agent
    paper = Paper(client)
    paper.save(EARLY)
    early = paper.get()["reading"]
    paper.post("refresh")
    state = paper.wait(lambda s: s["draft"] is None)
    assert state["previous"] == {"agent": "claude", "finished_at": None, "legacy": True}
    assert paper.post("restore")["reading"] == early


def test_a_refresh_that_failed_halfway_can_be_finished_or_given_up(
    client: TestClient, agent: Agent
) -> None:
    def fail() -> dict[str, Any]:
        agent.script = (changed, NUMBERS, METHOD, AgentError("额度用完了"))
        paper.post("refresh")
        return paper.wait(lambda s: s["draft"] and s["draft"]["status"] == "error")

    paper = Paper(client)
    first = paper.read()["reading"]
    changed = {**CLAIM, "text": "新的结论。"}
    half = fail()
    assert (half["reading"], names(half["draft"])) == (
        first,
        ["claim", "numbers", "method"],
    )
    agent.script = (EVIDENCE, TRUST, NEXT)
    paper.post("analyze")
    done = paper.wait(lambda s: s["draft"] is None)["reading"]
    assert block(done, "claim")["text"] == "新的结论。"
    assert names(done) == ["claim", "numbers", "method", "evidence", "trust"]
    assert "新的结论" in agent.prompts[-1]

    fail()
    given_up = paper.post("stop")
    assert (given_up["reading"], given_up["draft"]) == (done, None)
    assert paper.get() == given_up


def test_stopping_what_is_not_running_changes_nothing(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    paper.post("stop")
    assert not paper.path.exists()
    agent.script = (CLAIM, AgentError("额度用完了"))
    paper.post("analyze")
    failed = paper.wait(lambda s: s["draft"] and s["draft"]["status"] == "error")
    assert paper.post("stop") == failed


def test_a_refresh_interrupted_by_quitting_can_be_continued(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    first = paper.read()["reading"]
    agent.script = ({**CLAIM, "text": "新的结论。"}, METHOD, None)
    paper.post("refresh")
    paper.wait(lambda s: s["draft"] and len(s["draft"]["sections"]) > 1)
    client.portal.call(client.app.state.insight_service.close)
    state = paper.get()
    assert (state["reading"], names(state["draft"])) == (first, ["claim", "method"])
    assert (state["draft"]["status"], state["draft"]["error"]) == (
        "error",
        "写到一半时应用退出了",
    )


def test_a_refresh_that_breaks_off_does_not_replace_a_whole_reading(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    whole = paper.read()["reading"]
    # 已经有三节，但没有收到结尾那一行：输出在第四块中间断了。
    torn = json.dumps(EVIDENCE, ensure_ascii=False)[:60]
    agent.script = (CLAIM, NUMBERS, METHOD, torn)
    paper.post("refresh")
    broken = paper.wait(lambda s: s["draft"] and s["draft"]["status"] == "error")
    assert broken["reading"] == whole
    assert "没有写完整" in broken["draft"]["error"]


def test_continuing_without_reaching_the_end_is_not_a_finished_reading(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    agent.script = (CLAIM, NUMBERS, METHOD, None)
    paper.post("analyze")
    paper.wait(lambda s: s["draft"] and len(s["draft"]["sections"]) > 2)  # noqa: PLR2004
    paper.post("stop")
    agent.script = ("抱歉，我无法继续。",)
    paper.post("analyze")
    state = paper.wait(lambda s: s["draft"] and s["draft"]["status"] == "error")
    assert state["reading"] is None
    assert names(state["draft"]) == ["claim", "numbers", "method"]


def test_starting_over_keeps_the_half_page_until_the_new_one_has_begun(
    client: TestClient, agent: Agent
) -> None:
    def refused(*script: Line) -> dict[str, Any]:
        agent.script = (*script, AgentError("额度用完了"))
        paper.post("refresh")
        return paper.wait(lambda s: s["draft"] and s["draft"]["status"] == "error")

    paper = Paper(client)
    half = refused(CLAIM, NUMBERS, METHOD)["draft"]
    assert half["dropped"] == 1
    # 什么都没写出来，上次的半份还在，也还能接着写。
    kept = refused()["draft"]
    assert kept["sections"] == half["sections"]
    begun = refused({**CLAIM, "text": "新的结论。"})["draft"]
    assert (names(begun), begun["dropped"]) == (["claim"], 0)
    assert block(begun, "claim")["text"] == "新的结论。"


def test_starting_over_a_half_page_needs_a_whole_new_one(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    agent.script = (CLAIM, NUMBERS, METHOD, AgentError("额度用完了"))
    paper.post("analyze")
    paper.wait(lambda s: s["draft"] and s["draft"]["status"] == "error")
    agent.script = (NEXT,)
    paper.post("refresh")
    state = paper.wait(lambda s: s["draft"] is None or s["draft"]["status"] == "error")
    assert (state["reading"], len(state["draft"]["sections"])) == (None, 3)


def test_unfinished_work_is_shown_as_stopped_after_a_restart(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    agent.script = (CLAIM, NUMBERS, None)
    paper.post("analyze")
    paper.post("ask", "多少卡时?")
    paper.wait(lambda s: len(s["draft"]["sections"]) > 1 and s["thread"][0]["blocks"])
    # 断电后内存里的作业没有了，只剩磁盘上的「进行中」。
    client.portal.call(client.app.state.insight_service.close)
    state = paper.get()
    assert state["draft"]["status"] == "stopped"
    assert names(state["draft"]) == ["claim", "numbers"]
    assert state["thread"][0]["status"] == "stopped"


def test_questions_need_no_reading_and_a_retry_replaces_the_failed_turn(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    agent.script = (AgentError("额度用完了"),)
    paper.post("ask", "多快?")
    failed = paper.wait(lambda s: s["thread"][0]["status"] == "error")
    assert failed["thread"][0]["error"] == "额度用完了"
    agent.script = (
        {"type": "prose", "text": "532.3 ms。[1]", "cites": [cite()]},
        NEXT,
    )
    paper.post("ask", "多快?")
    (turn,) = paper.wait(lambda s: s["thread"][0]["status"] == "done")["thread"]
    assert turn["blocks"][0]["cites"][0]["found"]
    assert turn["followups"]
    assert paper.get()["reading"] is None
    paper.post("ask", "比谁快?")
    paper.wait(lambda s: s["thread"][-1]["status"] == "done")
    assert "问：多快?\n答：532.3 ms。" in agent.prompts[-1]


def test_asking_again_keeps_the_half_answer_until_a_new_one_has_begun(
    client: TestClient, agent: Agent
) -> None:
    def ask(*script: Line) -> dict[str, Any]:
        agent.script = script
        paper.post("ask", "多快?")
        # 重问时上次的半份连同它的完成时间都还在，得等状态变了才算这次答完
        (turn,) = paper.wait(lambda s: s["thread"][0]["status"] != "running")["thread"]
        return turn

    paper = Paper(client)
    slow = {"type": "prose", "text": "532.3 ms。[1]", "cites": [cite()]}
    fast = {"type": "prose", "text": "比原版快三成。"}
    half = ask(slow, AgentError("额度用完了"))
    for nothing in (AgentError("额度用完了"), NEXT):
        turn = ask(nothing)
        assert (turn["status"], turn["blocks"]) == ("error", half["blocks"])
    # 写了一块却没有结尾，是没写完，不是答完。
    torn = ask(fast)
    assert [each["text"] for each in torn["blocks"]] == ["比原版快三成。"]
    assert (torn["status"], "没有写完整" in torn["error"]) == ("error", True)
    whole = ask(fast, slow, NEXT)
    assert (whole["status"], whole["error"], len(whole["blocks"])) == ("done", "", 2)


def test_a_full_disk_at_the_end_does_not_keep_the_paper_busy(
    client: TestClient, agent: Agent, monkeypatch: pytest.MonkeyPatch
) -> None:
    paper = Paper(client)
    agent.script = (CLAIM, None, NEXT)
    paper.post("ask", "多快?")
    paper.wait(lambda s: s["thread"][0]["blocks"])
    with monkeypatch.context() as disk:
        disk.setattr(insight_service, "atomic_json", _full)
        client.portal.call(agent.gate.set)
        turn = paper.wait(lambda s: s["thread"][0]["status"] != "running")["thread"][0]
    # 存进去的部分都在；腾出空间就能再问。
    assert (turn["status"], len(turn["blocks"])) == ("stopped", 1)
    paper.post("ask", "多快?")
    paper.wait(lambda s: s["thread"][0]["status"] == "done")


def test_nothing_starts_on_a_full_disk_and_the_reason_is_given(
    client: TestClient, agent: Agent, monkeypatch: pytest.MonkeyPatch
) -> None:
    paper = Paper(client)
    agent.script = (CLAIM, None)
    paper.post("ask", "多快?")
    paper.wait(lambda s: s["thread"][0]["blocks"])
    monkeypatch.setattr(insight_service, "atomic_json", _full)
    refused = client.post(paper.url, json={"action": "analyze"})
    assert refused.status_code == HTTPStatus.INSUFFICIENT_STORAGE
    assert "磁盘" in refused.json()["detail"]
    batch = {"action": "analyze", "tasks": [paper.id]}
    assert client.post("/api/insights", json=batch).status_code == refused.status_code
    # 正在进行的回答不受影响，也没有留下一篇永远在排队的精读。
    state = paper.get()
    assert (state["draft"], state["thread"][0]["status"]) == (None, "running")


@pytest.mark.parametrize("nth", [1, 2, 3])
def test_a_reading_that_cannot_be_read_just_now_is_not_written_over(
    client: TestClient, agent: Agent, nth: int
) -> None:
    del agent
    paper = Paper(client)
    paper.read()
    kept = paper.saved()
    with _unreadable(paper, nth):
        question = {"action": "ask", "question": "多快?"}
        refused = client.post(paper.url, json=question)
    assert refused.status_code == HTTPStatus.SERVICE_UNAVAILABLE
    assert "没能从磁盘读出来" in refused.json()["detail"]
    assert paper.saved() == kept
    paper.post("ask", "多快?")
    state = paper.wait(lambda s: s["thread"][-1]["status"] == "done")
    assert state["reading"] == kept["reading"]


def test_one_unreadable_file_does_not_hold_up_the_other_papers(
    client: TestClient, agent: Agent
) -> None:
    paper, other = Paper(client), Paper(client, "Other")
    paper.read()
    both = {"action": "refresh", "tasks": [paper.id, other.id]}
    with _unreadable(paper):
        assert client.get(paper.url).status_code == HTTPStatus.SERVICE_UNAVAILABLE
        index = client.post("/api/insights", json=both).raise_for_status().json()
        assert set(index["papers"]) == {other.id}
        other.wait(lambda s: s["reading"])
        assert "看八倍的帧反而更快。" not in agent.prompts[-1]
    # 没有记成「没有」：读得出来以后，列表和别的论文的提示词里都照常有它。
    assert set(client.get("/api/insights").json()["papers"]) == {paper.id, other.id}
    other.post("refresh")
    other.wait(lambda s: s["draft"] is None)
    assert "看八倍的帧反而更快。" in agent.prompts[-1]


def test_a_damaged_file_is_put_aside_before_a_new_one_is_written(
    client: TestClient, agent: Agent
) -> None:
    del agent
    paper = Paper(client)
    torn = '{"version": 2, "rev": 1, "reading": {"status": "do'
    paper.path.write_text(torn, encoding="utf-8")
    assert paper.get()["reading"] is None
    paper.read()
    client.post("/api/tasks/slim").raise_for_status()
    kept = paper.path.with_name("insight.damaged.json")
    assert kept.read_text(encoding="utf-8") == torn


def test_a_second_question_waits_for_the_first(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    agent.script = (None,)
    paper.post("ask", "多快?")
    again = client.post(paper.url, json={"action": "ask", "question": "多准?"})
    assert again.status_code == HTTPStatus.CONFLICT
    assert paper.post("stop_answer")["thread"][0]["status"] == "stopped"


def test_papers_run_side_by_side_and_the_rest_queue_up(
    client: TestClient, agent: Agent
) -> None:
    agent.script = (CLAIM, None, METHOD, TRUST, NEXT)
    papers = [Paper(client, f"Paper {i}") for i in range(5)]
    bare = store_call(client, partial(mk_task_row, client.app.state.store))["id"]
    body = {"action": "analyze", "tasks": [*(p.id for p in papers), bare, "t_missing"]}
    index = client.post("/api/insights", json=body).raise_for_status().json()["papers"]
    assert set(index) == {p.id for p in papers}
    papers[2].wait(lambda s: s["draft"]["sections"])
    index = client.get("/api/insights").json()["papers"]
    assert [index[p.id]["status"] for p in papers] == [
        *["running"] * 3,
        *["queued"] * 2,
    ]
    assert index[papers[0].id]["takeaway"] == "看八倍的帧反而更快。"
    assert [p.get()["ahead"] for p in papers[3:]] == [3, 4]
    # 还没开始的停下后不留痕迹；其余照常写完。
    stop = {"action": "stop", "tasks": [papers[4].id]}
    assert papers[4].id not in client.post("/api/insights", json=stop).json()["papers"]
    client.portal.call(agent.gate.set)
    for paper in papers[:4]:
        paper.wait(lambda s: s["reading"])


def test_early_readings_are_renewed_together_and_stay_readable_until_then(
    client: TestClient, agent: Agent
) -> None:
    papers = [Paper(client, f"Paper {i}") for i in range(2)]
    for paper in papers:
        paper.save(EARLY)
    agent.script = (CLAIM, None, *FULL[1:])
    body = {"action": "refresh", "tasks": [paper.id for paper in papers]}
    index = client.post("/api/insights", json=body).raise_for_status().json()["papers"]
    assert {brief["takeaway"] for brief in index.values()} == {"省约三成时延。"}
    client.portal.call(agent.gate.set)
    for paper in papers:
        paper.wait(lambda s: s["draft"] is None and not s["reading"]["legacy"])


def test_the_list_tells_who_failed_to_replace_a_reading_and_why(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    paper.save(EARLY)
    client.put("/api/settings", json={"explore_agent": "codex"}).raise_for_status()
    agent.script = (CLAIM, AgentError("Codex 额度用完了"))
    paper.post("refresh")
    paper.wait(lambda s: s["draft"]["status"] == "error")
    brief = client.get("/api/insights").json()["papers"][paper.id]
    assert (brief["agent"], brief["error"]) == ("codex", "Codex 额度用完了")
    # 其余说的还是留着的那一份。
    assert (brief["status"], brief["legacy"]) == ("done", True)
    assert brief["takeaway"] == "省约三成时延。"


def test_a_block_that_can_no_longer_be_read_does_not_take_the_rest_with_it(
    client: TestClient, agent: Agent
) -> None:
    del agent
    paper = Paper(client)
    paper.read()
    saved = paper.saved()
    saved["reading"]["sections"][0]["blocks"].append({"type": "hologram"})
    paper.save(saved)
    assert len(paper.get()["reading"]["sections"]) == len(FULL) - 1


@pytest.mark.parametrize(
    ("status", "rev", "source"),
    [
        ("translating", 0, "pending"),
        ("failed", 0, "failed"),
        ("done", 1, "missing"),
    ],
)
def test_without_the_original_pdf_the_reason_is_given_and_nothing_starts(
    client: TestClient, agent: Agent, status: str, rev: int, source: str
) -> None:
    row = store_call(client, partial(mk_task_row, client.app.state.store))
    force_status(client, row["id"], status)
    if rev:
        update = client.app.state.store.tasks.update_fields
        store_call(client, partial(update, row["id"], published_rev=rev))
    url = f"/api/task/{row['id']}/insight"
    assert client.get(url).raise_for_status().json()["source"] == source
    for body in ({"action": "analyze"}, {"action": "ask", "question": "多快?"}):
        assert client.post(url, json=body).status_code == HTTPStatus.CONFLICT
    assert agent.prompts == []
    assert Paper(client).get()["source"] == "ready"


def test_only_the_local_app_can_read(server_client: TestClient) -> None:
    assert server_client.get("/api/insights").status_code == HTTPStatus.FORBIDDEN
