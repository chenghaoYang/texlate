"""单篇精读：早期存档照常能看，逐块落盘，停止与失败都不丢已有内容。"""

from __future__ import annotations

import asyncio
import json
import time
from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

import pytest
from conftest import force_status, mk_task_row, reg_artifact, store_call

from texlate.server import insight_service, insight_writer
from texlate.server.local_agents import AgentError, AgentReply
from texlate.server.paper_insight import FILE_NAME, load_insight, load_points

if TYPE_CHECKING:
    from collections.abc import Callable
    from pathlib import Path

    from fastapi.testclient import TestClient

PAGES = {
    1: "We propose LiteFrame, a compact video encoder.",
    3: "LiteFrame 65.7 532.3 ms  InternVL3-8B 65.3 814.5 ms",
    4: "Accuracy on LVBench drops from 58.7 to 58.3 with dense sampling.",
}
ROW = "LiteFrame 65.7 532.3 ms"


def _cite(quote: str = ROW, page: int = 3) -> dict[str, Any]:
    return {"page": page, "quote": quote}


CLAIM = {
    "part": "claim",
    "type": "prose",
    "text": "看八倍的帧反而更快。[1, 2]\n\n代价是蒸馏 21 天。",
    "cites": [_cite(), _cite("InternVL3-8B 65.3")],
}
NUMBERS = {
    "part": "numbers",
    "type": "stats",
    "items": [
        {"value": "532.3 ms", "label": "时延", "note": "原版 814.5", "cite": _cite()},
        {"value": "99.9%", "label": "编造的准确率", "cite": _cite("No such line")},
    ],
}
METHOD = {
    "part": "method",
    "type": "flow",
    "title": "学生直接学压缩后的特征",
    "nodes": [{"id": "a", "label": "4 帧片段"}, {"id": "b", "label": "ViT-B 学生"}],
    "edges": [{"source": "a", "target": "b"}],
}
EVIDENCE = {
    "part": "evidence",
    "type": "bars",
    "title": "均分只高 0.4",
    "items": [
        {"label": "LiteFrame", "value": 65.7, "highlight": True, "cite": _cite()},
        {"label": "InternVL3-8B", "value": 65.3, "cite": _cite("InternVL3-8B 65.3")},
        {"label": "目测的一根", "value": 71.4},
    ],
}
TRUST = {
    "part": "trust",
    "type": "prose",
    "text": "### 推断\n- **准确率优势很薄**：LVBench 反而下降。[1]\n- 没有误差范围。",
    "cites": [_cite("drops from 58.7 to 58.3", 4)],
}
NEXT = {"part": "next", "questions": ["LVBench 为什么下降?", "", "蒸馏要多少卡时?"]}
FULL = (CLAIM, NUMBERS, METHOD, EVIDENCE, TRUST, NEXT)

EARLY = {
    "rev": 1,
    "result": {
        "takeaway": "省约三成时延。",
        "problem": "每回合 $0.067, 对照 $0.192, 用 <mull> 词元。",
        "method": "先蒸馏, 再适配。",
        "findings": [
            {"claim": "均分 65.3 → 65.7", "evidence": _cite()},
            {"claim": "LVBench 下降", "evidence": _cite("to 58.3", 4)},
        ],
        "limitations": ["只计编码与预填充。", "没有误差范围。"],
        "insight": "价值主要在省时。",
        "scope": "原文 PDF 共 22 页，基于全文可提取文字",
        "model": "claude-sonnet-5-6",
    },
    "thread": [
        {
            "question": "最关键的数字?",
            "answer": "532.3 ms。",
            "evidence": [_cite() for _ in range(13)],
        }
    ],
}


class Agent:
    """按脚本行事的助手：字典是写完的一块，字符串是半截输出，整数是动笔前想了多少词元；
    ``None`` 停住等放行。
    """

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.script: tuple[dict[str, Any] | str | int | Exception | None, ...] = FULL
        self.prompts: list[str] = []
        self.gate = asyncio.Event()
        monkeypatch.setattr(insight_writer, "run_agent", self.run)

    async def run(
        self,
        prompt: str,
        *,
        agent: str,
        on_text: Callable[[str], None],
        on_think: Callable[[int], None],
    ) -> AgentReply:
        self.prompts.append(prompt)
        for line in self.script:
            if line is None:
                await self.gate.wait()
            elif isinstance(line, Exception):
                raise line
            elif isinstance(line, int):
                on_think(line)
            elif isinstance(line, str):
                on_text(line)
            else:
                on_text(json.dumps(line, ensure_ascii=False) + "\n")
        return AgentReply("", f"{agent}-test")


@pytest.fixture
def agent(monkeypatch: pytest.MonkeyPatch) -> Agent:
    async def pages(_pdf: Path) -> tuple[dict[int, str], int]:
        return PAGES, max(PAGES)

    monkeypatch.setattr(insight_service, "read_pages", pages)
    return Agent(monkeypatch)


class Paper:
    """一篇已发布的论文，以及对它的精读接口的调用。"""

    def __init__(self, client: TestClient, title: str = "LiteFrame") -> None:
        self.client = client
        store = client.app.state.store
        make = partial(mk_task_row, store, kind="upload_pdf", title=title)
        self.id = store_call(client, make)["id"]
        self.publish(1)
        force_status(client, self.id, "done")
        reg_artifact(client, self.id, "en_pdf", "builds/rev-1/en.pdf")
        self.url = f"/api/task/{self.id}/insight"
        self.folder = client.app.state.data_dir / "tasks" / self.id

    def publish(self, rev: int) -> None:
        update = self.client.app.state.store.tasks.update_fields
        store_call(self.client, partial(update, self.id, published_rev=rev))

    def get(self) -> dict[str, Any]:
        return self.client.get(self.url).raise_for_status().json()

    def post(self, action: str, question: str = "") -> dict[str, Any]:
        body = {"action": action, "question": question}
        return self.client.post(self.url, json=body).raise_for_status().json()

    def wait(self, ready: Callable[[dict[str, Any]], Any]) -> dict[str, Any]:
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline:
            if ready(state := self.get()):
                return state
            time.sleep(0.01)
        pytest.fail(f"没有等到: {self.get()}")

    def read(self) -> dict[str, Any]:
        self.post("analyze")
        return self.wait(lambda s: s["reading"])


def _names(reading: dict[str, Any]) -> list[str]:
    return [section["name"] for section in reading["sections"]]


def _block(reading: dict[str, Any], name: str) -> dict[str, Any]:
    return next(s for s in reading["sections"] if s["name"] == name)["blocks"][0]


def test_early_files_are_shown_as_blocks_without_losing_a_word(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    (paper.folder / FILE_NAME).write_text(json.dumps(EARLY), encoding="utf-8")
    state = paper.get()
    reading = state["reading"]
    assert _names(reading) == ["claim", "method", "evidence", "trust"]
    assert (reading["legacy"], reading["pages"]) == (True, 22)
    # 金额和尖括号在正文语法里有特殊含义，须转义后原样显示。
    assert (
        r"每回合 \$0.067, 对照 \$0.192, 用 \<mull> 词元"
        in (_block(reading, "method")["text"])
    )
    evidence = _block(reading, "evidence")
    assert evidence["text"] == "- 均分 65.3 → 65.7[1]\n- LVBench 下降[2]"
    assert [(c["page"], c["found"]) for c in evidence["cites"]] == [
        (3, True),
        (4, True),
    ]
    # 一块最多带十二处出处，多出的另起一块，不丢弃。
    answer = state["thread"][0]
    assert [len(block["cites"]) for block in answer["blocks"]] == [12, 1]
    assert agent.prompts == []
    points = load_points(paper.folder, 1)
    assert points is not None
    assert points.takeaway == "省约三成时延。"
    assert "$0.067" in points.method
    # 作者说的与助手推断的用小标题分开。
    trust = _block(reading, "trust")["text"]
    assert trust.endswith("\n\n### 推断\n\n价值主要在省时。")


def test_other_features_read_the_headline_and_the_doubts_without_markup(
    client: TestClient, agent: Agent
) -> None:
    del agent
    paper = Paper(client)
    paper.read()
    points = load_points(paper.folder, 1)
    assert points is not None
    assert points.takeaway == "看八倍的帧反而更快。"
    assert points.limitations[0] == "准确率优势很薄：LVBench 反而下降。"


def test_early_answers_are_kept_when_the_file_is_rewritten(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    (paper.folder / FILE_NAME).write_text(json.dumps(EARLY), encoding="utf-8")
    before = paper.get()
    agent.script = ({"part": "answer", "type": "prose", "text": "要 21 天。"},)
    paper.post("ask", "蒸馏多久?")
    after = paper.wait(lambda s: s["thread"][-1]["status"] == "done")
    assert after["reading"] == before["reading"]
    assert after["thread"][:-1] == before["thread"]
    assert json.loads((paper.folder / FILE_NAME).read_text())["version"] == 2  # noqa: PLR2004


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
    assert _names(draft) == ["claim", "numbers"]
    # 每写成一块就落盘，此刻断电也只丢正在写的那一块。
    saved = load_insight(paper.folder, 1)
    assert saved is not None
    assert saved.draft is not None
    assert [s.name for s in saved.draft.sections] == ["claim", "numbers"]
    client.portal.call(agent.gate.set)
    state = paper.wait(lambda s: s["reading"])
    assert state["draft"] is None
    assert _names(state["reading"]) == [
        "claim",
        "numbers",
        "method",
        "evidence",
        "trust",
    ]
    assert state["reading"]["followups"] == ["LVBench 为什么下降?", "蒸馏要多少卡时?"]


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
    assert paper.get()["pace"] is None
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
        text = json.dumps(file | {"thread": [], "papers": {}})
        (Paper(client, f"{name} {at}").folder / FILE_NAME).write_text(text)

    now = time.time() + 1000
    for step, first in enumerate((20, 30, 40, 50, 60)):
        record("claude", first, first * 2, now + step)
    record("claude", None, 5, now + 10)  # 停下后接着写的，用时不完整
    record("codex", 200, 300, now + 11)  # 换了助手，快慢不能相互参考
    record("claude", 900, 990, now - 5000)  # 只看最近五篇，更早的不算
    assert Paper(client).get()["pace"] == {"first": 40, "whole": 80}
    index = client.get("/api/insights").json()
    assert (index["pace"], index["abreast"]) == ({"first": 40, "whole": 80}, 3)
    # 写好之后不用再等，也就不必算。
    assert paper.get()["pace"] is None
    del agent


def test_a_reading_written_in_two_goes_is_not_timed(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    agent.script = (CLAIM, NUMBERS, None)
    paper.post("analyze")
    paper.wait(lambda s: s["draft"] and s["draft"]["first_at"])
    paper.post("stop")
    agent.script = (METHOD, EVIDENCE, TRUST)
    assert paper.read()["reading"]["first_at"] is None


def test_numbers_missing_from_the_paper_are_removed_and_counted(
    client: TestClient, agent: Agent
) -> None:
    del agent
    reading = Paper(client).read()["reading"]
    assert [i["label"] for i in _block(reading, "numbers")["items"]] == ["时延"]
    bars = _block(reading, "evidence")["items"]
    assert [(b["label"], b["cite"]["found"]) for b in bars] == [
        ("LiteFrame", True),
        ("InternVL3-8B", True),
    ]
    assert reading["dropped"] == 2  # noqa: PLR2004 -- 编造的准确率与目测的一根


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
    assert (stopped["status"], _names(stopped)) == ("stopped", ["claim", "numbers"])
    agent.script = (METHOD, EVIDENCE, TRUST)
    reading = paper.read()["reading"]
    assert _names(reading)[:3] == ["claim", "numbers", "method"]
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

    agent.script = (changed, METHOD, TRUST)
    paper.post("refresh")
    done = paper.wait(lambda s: s["draft"] is None)
    assert _block(done["reading"], "claim")["text"] == "新的结论。"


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
    assert _names(state["draft"]) == ["claim", "numbers"]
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
        {"type": "prose", "text": "532.3 ms。[1]", "cites": [_cite()]},
        NEXT,
    )
    paper.post("ask", "多快?")
    (turn,) = paper.wait(lambda s: s["thread"][0]["status"] == "done")["thread"]
    assert turn["blocks"][0]["cites"][0]["found"]
    assert turn["followups"]
    assert paper.get()["reading"] is None
    paper.post("ask", "比谁快?")
    paper.wait(lambda s: s["thread"][-1]["status"] == "done")
    assert "问: 多快?\n答: 532.3 ms。" in agent.prompts[-1]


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
    agent.script = (CLAIM, None, METHOD, TRUST)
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
        (paper.folder / FILE_NAME).write_text(json.dumps(EARLY), encoding="utf-8")
    agent.script = (CLAIM, None, METHOD, TRUST)
    body = {"action": "refresh", "tasks": [paper.id for paper in papers]}
    index = client.post("/api/insights", json=body).raise_for_status().json()["papers"]
    assert {brief["takeaway"] for brief in index.values()} == {"省约三成时延。"}
    client.portal.call(agent.gate.set)
    for paper in papers:
        paper.wait(lambda s: s["draft"] is None and not s["reading"]["legacy"])


def test_readings_survive_slim_but_belong_to_one_revision(
    client: TestClient, agent: Agent
) -> None:
    del agent
    paper = Paper(client)
    state = paper.read()
    client.post("/api/tasks/slim").raise_for_status()
    assert paper.get() == state
    paper.publish(2)
    assert paper.get()["reading"] is None


def test_a_new_revision_abandons_the_reading_in_progress(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    agent.script = (CLAIM, None, METHOD, TRUST)
    paper.post("analyze")
    paper.wait(lambda s: s["draft"]["sections"])
    paper.publish(2)
    client.portal.call(agent.gate.set)
    assert paper.wait(lambda s: s["draft"] is None)["reading"] is None
    saved = load_insight(paper.folder, 1)
    assert saved is None or saved.reading is None


def test_a_block_that_can_no_longer_be_read_does_not_take_the_rest_with_it(
    client: TestClient, agent: Agent
) -> None:
    del agent
    paper = Paper(client)
    paper.read()
    path = paper.folder / FILE_NAME
    saved = json.loads(path.read_text())
    saved["reading"]["sections"][0]["blocks"].append({"type": "hologram"})
    path.write_text(json.dumps(saved), encoding="utf-8")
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
