"""今日刊撰写测试用具：照脚本定题、写稿的假助手。"""

from __future__ import annotations

import asyncio
import json
import re
from typing import TYPE_CHECKING, Any

from texlate.server.explore.editor import lineup, writer
from texlate.server.local_agents import AgentReply

if TYPE_CHECKING:
    from collections.abc import Callable

    import pytest

type Line = dict[str, Any] | str | Exception | None

#: 脚本里的 ``<称呼>`` 换成那篇的代号，``‹片段›`` 换成写着它的那条原文的编号
_CODE = re.compile(r"<([^<>]+)>")
_SOURCE = re.compile(r"‹([^‹›]+)›")
_KIND = re.compile(r"这一则是「(.+?)」")
_KINDS = {
    "封面": "cover",
    "一条脉络": "thread",
    "两种做法": "versus",
    "你库里的空白": "gap",
    "一个数字": "number",
    "想一想": "question",
    "补一课": "primer",
}

PROVEN = {"type": "prose", "text": "同一道题，它快了一倍。‹2x faster›"}
CHART = {
    "type": "stats",
    "title": "快了一倍",
    "items": [{"value": "2×", "label": "推理提速", "cite": "‹2x faster›"}],
}
NEXT = {
    "type": "papers",
    "title": "按这个顺序读",
    "items": [
        {"paper": "<TreeDraft>", "reason": "看它怎么建树"},
        {"paper": "<LineDraft>", "reason": "看它怎么省下验证"},
    ],
}


def topic(kind: str, *papers: str, **more: Any) -> dict[str, Any]:  # noqa: ANN401 -- 一行里的其余字段
    """定题的一行；``papers`` 写称呼。"""
    return {
        "type": kind,
        "papers": [f"<{name}>" for name in papers],
        "point": f"{kind}这件事在什么条件下成立",
        "look": ["faster"],
    } | more


def story(headline: str, *blocks: dict[str, Any], **more: Any) -> list[Line]:  # noqa: ANN401 -- 结尾那行的其余字段
    """写完的一则；不给 ``blocks`` 时是一段正文和一个数字。"""
    ending = {"headline": headline, "spare": "", "dek": "两篇在同一道题上测。"}
    return [*(blocks or (PROVEN, CHART)), ending | more]


class Assistant:
    """照脚本作答：定题时给 ``topics``，写稿时给 ``stories`` 里那种版式的一份。

    字典是写完的一行，字符串是半截输出，异常就抛出去，``None`` 停住等放行。
    """

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.topics: list[Line] = [
            topic("cover", "TreeDraft", "LineDraft"),
            topic("number", "NodeDraft"),
            topic("question", "LineDraft"),
            {"today": "两篇都在省算力，省的却不是同一笔账。"},
        ]
        self.stories: dict[str, list[Line]] = {
            "cover": story("猜得准不如验得快", PROVEN, CHART, NEXT),
            "number": story("2倍"),
            "question": story("快一倍，凭什么不掉点"),
        }
        #: 每次收到的提示词：哪一步，请的是谁
        self.asked: list[tuple[str, str]] = []
        self.prompts: dict[str, str] = {}
        self.gate = asyncio.Event()
        for module in (lineup, writer):
            monkeypatch.setattr(module, "run_agent", self.run)

    @property
    def steps(self) -> list[str]:
        """依次被要求做了什么。"""
        return [step for step, _ in self.asked]

    async def reached(self, *steps: str) -> None:
        """等到这几步都开了头。"""
        while not {*steps} <= {*self.steps}:  # noqa: ASYNC110 -- 假助手没有通知
            await asyncio.sleep(0.01)

    async def run(
        self,
        prompt: str,
        *,
        agent: str,
        on_text: Callable[[str], None] | None = None,
        **_options: object,
    ) -> AgentReply:
        """认出是定题还是写哪一则，再逐行作答。"""
        kind = _KIND.search(prompt)
        step = _KINDS[kind[1]] if kind else "lineup"
        self.asked.append((step, agent))
        self.prompts[step] = prompt
        said = ""
        for line in self.stories.get(step, []) if kind else self.topics:
            if line is None:
                await self.gate.wait()
            elif isinstance(line, Exception):
                raise line
            else:
                text = line if isinstance(line, str) else _spelled(line, prompt) + "\n"
                said += text
                if on_text:
                    on_text(text)
        await asyncio.sleep(0)
        return AgentReply(said, f"{agent}-test")


def _spelled(line: dict[str, Any], prompt: str) -> str:
    """助手写出来的一行：称呼和片段换成这份提示词里的编号，认不出的照原样。"""

    def code(name: re.Match[str]) -> str:
        found = re.search(rf"(论文\d+)[^\n]*\| {re.escape(name[1])}\b", prompt)
        found = found or re.search(rf"(论文\d+) 称呼 {re.escape(name[1])}\b", prompt)
        return found[1] if found else name[0]

    def source(part: re.Match[str]) -> str:
        found = re.search(rf"\b(E\d+) \[[^\n]*{re.escape(part[1])}", prompt)
        return f"[{found[1]}]" if found else "[E999]"

    text = json.dumps(line, ensure_ascii=False)
    return _SOURCE.sub(source, _CODE.sub(code, text))
