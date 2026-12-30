"""提问测试用具：按提示词的种类作答的假助手，几篇有正文的论文，和记下请求的假 arXiv。"""

from __future__ import annotations

import asyncio
import json
import re
import time
from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING, Any
from urllib.parse import unquote_plus

from conftest import force_status, mk_task_row, reg_artifact, store_call
from explore_upstream import Upstream, atom

from texlate.server.explore import answer, extract, originals, plan
from texlate.server.local_agents import AgentReply

if TYPE_CHECKING:
    from collections.abc import Callable
    from pathlib import Path

    import pytest
    from starlette.testclient import TestClient

URL = "/api/explore/asks"
LITE = "FrameLite: Faster Video Encoding"
DRAFT = "Second Chance: Better Drafts"

#: 每篇论文的正文；键是题目
TEXTS: dict[str, dict[int, str]] = {
    LITE: {
        1: "1 Introduction\nWe distill a small video encoder.",
        2: "2 Method\nThe student predicts merged tokens directly.",
        3: "3 Experiments\nTable 1: Latency\nFrameLite 65.7 532.3\nTeacher 65.3 814.5",
        4: "4 Limitations\nWe only test videos shorter than one hour.",
    },
    DRAFT: {
        1: "1 Introduction\nWe let the drafter guess twice.",
        2: "2 Experiments\nAcceptance rises from 61.2 to 74.5 on code.",
    },
}
#: 原文里有的一句，摘录与引用都用它
LITE_ROW = {
    "page": 3,
    "at": "表 1",
    "quote": "FrameLite 65.7 532.3",
    "says": "时延 532.3 毫秒",
}
DRAFT_ROW = {
    "page": 2,
    "at": "",
    "quote": "Acceptance rises from 61.2 to 74.5 on code.",
    "says": "接受率升到 74.5",
}

#: 助手写完回答时的最后一行；没有这一行就是半路停了
ENDING = {"followups": ["训练要多少卡？"]}

#: 等助手停住最多等这么多秒
_PATIENCE = 10

Line = dict[str, Any] | str | int | Exception | None


class Assistant:
    """照脚本作答。

    字典是写完的一行，字符串是半截输出，整数是动笔前想了多少词元，``None`` 停住等放行。
    """

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.plan: list[Line] = [plan_line(LITE, DRAFT)]
        self.quotes: dict[str, list[Line]] = {
            LITE: [LITE_ROW, {"note": "蒸馏出小编码器"}],
            DRAFT: [DRAFT_ROW, {"note": "多猜一次"}],
        }
        self.blocks: list[Line] = [
            {"type": "prose", "text": "看八倍的帧更快。[E1]"},
            ENDING,
        ]
        #: 提示词里有这句话时不作答：抛出给定的失败，``None`` 则停住等放行
        self.trouble: dict[str, Exception | None] = {}
        self.prompts: list[tuple[str, str]] = []
        self.efforts: list[tuple[str, str]] = []
        #: 放行的门；有谁停在门前
        self.gate, self.paused = asyncio.Event(), asyncio.Event()
        for module in (plan, extract, answer):
            monkeypatch.setattr(module, "run_agent", self.run)

    async def run(
        self,
        prompt: str,
        *,
        agent: str,
        effort: str = "medium",
        on_text: Callable[[str], None] | None = None,
        on_think: Callable[[int], None] | None = None,
        **_options: object,
    ) -> AgentReply:
        """认出是哪一步在问，再逐行作答。"""
        step, script = self._script(prompt)
        self.prompts.append((step, prompt))
        self.efforts.append((step, effort))
        met = [failure for words, failure in self.trouble.items() if words in prompt]
        script = [*met, *script]
        said = ""
        for line in script:
            if line is None:
                self.paused.set()
                await self.gate.wait()
            elif isinstance(line, Exception):
                raise line
            elif isinstance(line, int):
                if on_think:
                    on_think(line)
            else:
                text = line if isinstance(line, str) else spelled(line) + "\n"
                said += text
                if on_text:
                    on_text(text)
                await asyncio.sleep(0)
        return AgentReply(said, f"{agent}-test")

    def _script(self, prompt: str) -> tuple[str, list[Line]]:
        if "<论文库>" in prompt:
            return "plan", [_coded(line, prompt) for line in self.plan]
        if "<论文>" in prompt:
            title = next((t for t in self.quotes if f"标题：{t}" in prompt), "")
            return "read", self.quotes.get(title, [])
        return "write", self.blocks

    def heard(self, step: str) -> list[str]:
        """某一步收到过的提示词。"""
        return [prompt for name, prompt in self.prompts if name == step]

    def release(self, client: TestClient) -> None:
        """放行停住的作答，以后也不再停。"""
        client.portal.call(self.gate.set)

    def nudge(self, client: TestClient) -> None:
        """等到有停住的，只放行这一次，后面的照样停。"""

        async def pulse() -> None:
            await asyncio.wait_for(self.paused.wait(), _PATIENCE)
            self.paused.clear()
            self.gate.set()
            self.gate.clear()

        client.portal.call(pulse)


def spelled(line: dict[str, Any]) -> str:
    """助手写出来的一行，中文照原样。"""
    return json.dumps(line, ensure_ascii=False)


def plan_line(*titles: str, called: str = "", **fields: Any) -> dict[str, Any]:  # noqa: ANN401 -- 计划的其他字段
    """安排读哪几篇的一行；``titles`` 是论文题目，作答时换成提示词里的代号。"""
    picks = [
        {"paper": title, "called": called, "look": ["latency"]} for title in titles
    ]
    line = {"kind": "compare", "title": "两种提速", "papers": picks, "search": []}
    return line | fields


def _coded(line: Line, prompt: str) -> Line:
    if not isinstance(line, dict):
        return line
    listed = re.findall(r"^(论文\d+) \| (.+?)(?: \||$)", prompt, re.MULTILINE)
    codes = {title: code for code, title in listed}
    picks = [
        pick | {"paper": codes.get(pick["paper"], pick["paper"])}
        for pick in line.get("papers", ())
    ]
    return line | {"papers": picks}


def shelve(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    """把 ``TEXTS`` 里的论文放进库，返回题目到论文键的对应。"""
    found: dict[str, dict[int, str]] = {}
    keys: dict[str, str] = {}
    store = client.app.state.store
    for number, (title, pages) in enumerate(TEXTS.items()):
        make = partial(mk_task_row, store, title=title, arxiv_id=f"2605.0000{number}")
        task_id = store_call(client, make)["id"]
        store_call(client, partial(store.tasks.update_fields, task_id, published_rev=1))
        force_status(client, task_id, "done")
        reg_artifact(client, task_id, "en_pdf", "en.pdf")
        found[task_id] = pages
        keys[title] = f"task:{task_id}"

    async def read(pdf: Path) -> tuple[dict[int, str], int]:
        pages = next(p for tid, p in found.items() if tid in str(pdf))
        return pages, len(pages)

    monkeypatch.setattr(originals, "read_pages", read)
    return keys


class Arxiv:
    """假 arXiv：按给定的论文作答，``None`` 表示连不上；``queries`` 是收到的检索式。"""

    def __init__(
        self,
        client: TestClient,
        *papers: tuple[str, str, str],
        about: str = "",
        reachable: bool = True,
    ) -> None:
        self._upstream = Upstream(
            **({"arxiv": lambda _: atom(*papers, about=about)} if reachable else {})
        )
        client.app.state.explore_sources = self._upstream.sources()

    @property
    def queries(self) -> list[str]:
        """每次请求的完整网址，已还原成可读文字。"""
        return [unquote_plus(str(url)) for url in self._upstream.asked]


def ask(client: TestClient, question: str, **fields: Any) -> dict[str, Any]:  # noqa: ANN401 -- 请求字段
    """提问并立即返回对话。"""
    return post(client, "", {"question": question, **fields})


def post(client: TestClient, path: str, body: Any = None) -> dict[str, Any]:  # noqa: ANN401 -- 请求正文
    """对提问接口发一次请求，要求成功。"""
    response = client.post(f"{URL}{path}", json=body)
    assert response.status_code == HTTPStatus.OK, response.text
    return response.json()


def read(client: TestClient, thread_id: str) -> dict[str, Any]:
    """一段对话的当前内容。"""
    response = client.get(f"{URL}/{thread_id}")
    assert response.status_code == HTTPStatus.OK, response.text
    return response.json()


def settle(client: TestClient, thread_id: str) -> dict[str, Any]:
    """等到没有正在回答的，返回最后一轮。"""
    return until(
        client, thread_id, lambda turn: turn["status"] not in {"queued", "running"}
    )


def until(
    client: TestClient, thread_id: str, ready: Callable[[dict[str, Any]], bool]
) -> dict[str, Any]:
    """轮询到最后一轮符合 ``ready``，返回这一轮。"""
    turn: dict[str, Any] = {}
    for _ in range(500):
        turn = read(client, thread_id)["turns"][-1]
        if ready(turn):
            return turn
        time.sleep(0.01)
    message = f"等不到想要的状态: {turn}"
    raise AssertionError(message)
