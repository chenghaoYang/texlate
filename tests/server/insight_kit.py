"""精读测试用具：按脚本作答的假助手，一篇论文和对它的精读接口的调用。"""

from __future__ import annotations

import asyncio
import json
import time
from functools import partial
from typing import TYPE_CHECKING, Any

import pytest
from conftest import force_status, mk_task_row, reg_artifact, store_call

from texlate.server import insight_service, insight_writer
from texlate.server.local_agents import AgentReply
from texlate.server.paper_insight import FILE_NAME, Edition, Insight, load_points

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


def cite(quote: str = ROW, page: int = 3) -> dict[str, Any]:
    return {"page": page, "quote": quote}


CLAIM = {
    "part": "claim",
    "type": "prose",
    "text": "看八倍的帧反而更快。[1, 2]\n\n代价是蒸馏 21 天。",
    "cites": [cite(), cite("InternVL3-8B 65.3")],
}
NUMBERS = {
    "part": "numbers",
    "type": "stats",
    "items": [
        {"value": "532.3 ms", "label": "时延", "note": "原版 814.5", "cite": cite()},
        {"value": "99.9%", "label": "编造的准确率", "cite": cite("No such line")},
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
        {"label": "LiteFrame", "value": 65.7, "highlight": True, "cite": cite()},
        {"label": "InternVL3-8B", "value": 65.3, "cite": cite("InternVL3-8B 65.3")},
        {"label": "目测的一根", "value": 71.4},
    ],
}
TRUST = {
    "part": "trust",
    "type": "prose",
    "text": "### 推断\n- **准确率优势很薄**：LVBench 反而下降。[1]\n- 没有误差范围。",
    "cites": [cite("drops from 58.7 to 58.3", 4)],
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
            {"claim": "均分 65.3 → 65.7", "evidence": cite()},
            {"claim": "LVBench 下降", "evidence": cite("to 58.3", 4)},
        ],
        "limitations": ["只计编码与预填充。", "没有误差范围。"],
        "insight": "价值主要在「省时」。",
        "scope": "原文 PDF 共 22 页，基于全文可提取文字",
        "model": "claude-sonnet-5-6",
    },
    "thread": [
        {
            "question": "最关键的数字?",
            "answer": "532.3 ms。",
            "evidence": [cite() for _ in range(13)],
        }
    ],
}


Line = dict[str, Any] | str | int | Exception | None


class Agent:
    """按脚本行事的助手：字典是写完的一块，字符串是半截输出，整数是动笔前想了多少词元；
    ``None`` 停住等放行。
    """

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.script: tuple[Line, ...] = FULL
        self.prompts: list[str] = []
        self.sheets = PAGES
        self.gate = asyncio.Event()
        monkeypatch.setattr(insight_writer, "run_agent", self.run)
        monkeypatch.setattr(insight_service, "read_pages", self.pages)

    async def pages(self, _pdf: Path) -> tuple[dict[int, str], int]:
        return self.sheets, max(self.sheets)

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


class Paper:
    """一篇已发布的论文，以及对它的精读接口的调用；``task`` 是库里已有的那篇。"""

    def __init__(
        self, client: TestClient, title: str = "LiteFrame", *, task: str = ""
    ) -> None:
        store = client.app.state.store
        make = partial(mk_task_row, store, kind="upload_pdf", title=title)
        self.client, self.id = client, task or store_call(client, make)["id"]
        self.url = f"/api/task/{self.id}/insight"
        self.folder = client.app.state.data_dir / "tasks" / self.id
        self.path = self.folder / FILE_NAME
        if not task:
            self.publish(1)
            force_status(client, self.id, "done")

    def publish(self, rev: int, original: bytes = b"%PDF-1.4 fake") -> None:
        """发布一版译文；原文 PDF 每一版都另存一份。"""
        update = self.client.app.state.store.tasks.update_fields
        store_call(self.client, partial(update, self.id, published_rev=rev))
        name = f"builds/rev-{rev}-fake/en.pdf"
        reg_artifact(self.client, self.id, "en_pdf", name, original)

    def saved(self) -> dict[str, Any]:
        """磁盘上的存档。"""
        return json.loads(self.path.read_text(encoding="utf-8"))

    def save(self, file: dict[str, Any]) -> None:
        self.path.write_text(json.dumps(file), encoding="utf-8")

    def points(self) -> Insight:
        """语料、检索等别的功能读到的要点。"""
        found = load_points(Edition(self.folder, 1, None, None))
        assert found is not None
        return found

    def get(self) -> dict[str, Any]:
        return self.client.get(self.url).raise_for_status().json()

    def post(self, action: str, question: str = "", **more: object) -> dict[str, Any]:
        body = {"action": action, "question": question, **more}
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


def names(reading: dict[str, Any]) -> list[str]:
    """写好了哪几节。"""
    return [section["name"] for section in reading["sections"]]


def block(reading: dict[str, Any], name: str) -> dict[str, Any]:
    """一节里的第一块。"""
    return next(s for s in reading["sections"] if s["name"] == name)["blocks"][0]
