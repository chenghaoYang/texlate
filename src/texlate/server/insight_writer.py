"""撰写单篇精读与回答追问：运行所选助手，边收边核对，逐块写进结果。

关键数字必须带得出处，图表里的数必须在原文里查得到；不符的当场去掉并计数，
不因为一处不符就整份作废。写完的标志是收到结尾那一行，没有收到就按没写完处理；
重写时还要不比原来的那份少哪一节，否则也不算写完。
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from texlate.server.explore.blockio import ObjectStream, check_block
from texlate.server.explore.typeset import typeset
from texlate.server.insight_prompt import answer_prompt, reading_prompt
from texlate.server.local_agents import run_agent
from texlate.server.paper_insight import plain
from texlate.server.schemas.blocks import Block, ProseBlock, StatsBlock
from texlate.server.schemas.insight import (
    SECTIONS,
    InsightReading,
    InsightSection,
    SectionName,
)

if TYPE_CHECKING:
    from collections.abc import Callable

    from texlate.server.insight_prompt import Material
    from texlate.server.paper_insight import InsightFile
    from texlate.server.schemas.common import AgentName
    from texlate.server.schemas.explore import AskTurn

#: 少于这么多节就不成一篇精读
_MIN_SECTIONS = 3
#: 每篇都该有的几节，叫法与界面上的小标题一致；只有摘要的论文写不出其中几节
_EXPECTED: dict[SectionName, str] = {
    "claim": "结论",
    "numbers": "关键数字",
    "method": "怎么做",
    "evidence": "证据",
    "trust": "哪里要当心",
}
_MAX_FOLLOWUPS = 3
_KEPT_TURNS = 6
_PART = re.compile(r'"part"\s*:\s*"(\w+)"')
_PART_WINDOW = 400
#: 结尾那一行才有的字段：接下来可以问什么
_LAST = "questions"


class InsightError(RuntimeError):
    """可直接展示的失败原因，不含原文、提问、模型输出或诊断信息。"""


@dataclass(frozen=True, slots=True)
class Scribe:
    """一次撰写所需的资料和助手；每写成一块就调用 ``saved``。"""

    material: Material
    agent: AgentName
    saved: Callable[[], None]

    async def read(
        self,
        reading: InsightReading,
        *,
        old: InsightReading | None = None,
        fresh: bool = False,
    ) -> None:
        """写一篇精读；已有内容时接着写。

        ``fresh`` 时从头写，写成第一块才换掉原来的，中途失败也还有上次的半份。
        ``old`` 是写完后要换掉的那一份，它有的必写小节一节也不能少。
        """
        sections = [] if fresh else reading.sections
        done = "\n".join(
            f"{section.name}: {block.model_dump_json(exclude_defaults=True)}"
            for section in sections
            for block in section.blocks
        )

        def place(part: str, block: Block) -> None:
            if not (done or reading.first_at):
                reading.first_at = time.time()
            _section(sections, part).blocks.append(block)
            reading.sections = sections

        def begin(part: str) -> None:
            name = next((name for name in SECTIONS if name == part), None)
            if name and name != reading.writing:
                reading.stage, reading.writing = "writing", name
                self.saved()

        reading.stage, reading.thought, reading.first_at = "reading", 0, None
        if not done:
            reading.dropped = reading.garbled = 0
        self.saved()
        prompt = reading_prompt(self.material, done, _lost(old, sections))
        ended = await self._write(reading, prompt, place, begin)
        if not ended or len(sections) < _MIN_SECTIONS:
            reason = "助手没有写完整，可以接着写或重新来"
            raise InsightError(reason)
        if lost := _lost(old, sections):
            reason = "助手没有写成" + "".join(f"“{_EXPECTED[name]}”" for name in lost)
            raise InsightError(reason)

    async def answer(self, file: InsightFile) -> None:
        """回答最后一问，带上已有精读和此前几轮的要点。

        重问时写成第一块才换掉上次留下的半份。
        """
        *history, turn = file.thread
        reading = file.reading or file.draft
        sections = reading.sections if reading else []
        known = "\n".join(gist(block) for part in sections for block in part.blocks)
        asked = "\n\n".join(
            f"问: {old.question}\n答: " + "\n".join(map(gist, old.blocks))
            for old in [old for old in history if old.blocks][-_KEPT_TURNS:]
        )
        blocks: list[Block] = []

        def place(_: str, block: Block) -> None:
            blocks.append(block)
            turn.blocks = blocks

        turn.dropped = turn.garbled = 0
        prompt = answer_prompt(self.material, turn.question, known, asked)
        ended = await self._write(turn, prompt, place)
        if not blocks:
            reason = "助手没有按约定的格式作答，请重试"
            raise InsightError(reason)
        if not ended:
            reason = "回答没有写完整，可以再问一次"
            raise InsightError(reason)

    async def _write(
        self,
        target: InsightReading | AskTurn,
        prompt: str,
        place: Callable[[str, Block], None],
        begin: Callable[[str], None] = lambda _: None,
    ) -> bool:
        """运行助手，把输出流里的对象逐个核对后交给 ``place``；返回有没有写到结尾。

        ``begin`` 在助手刚开始写某一节时收到节名，这一块此时还没有写完。
        """
        stream, sources = ObjectStream(last=_LAST), self.material.sources()
        heard = ""

        def take(records: list[dict[str, Any]]) -> None:
            for record in records:
                if _LAST in record:
                    target.followups = _questions(record[_LAST])
                    self.saved()
                    continue
                checked = check_block(record, sources)
                target.dropped += checked.dropped
                target.garbled += checked.garbled
                if checked.block:
                    place(str(record.get("part", "")), checked.block)
                self.saved()

        def hear(text: str) -> None:
            nonlocal heard
            # 节名写在每块开头，只看最近一小段就能认出来。
            heard = (heard + text)[-_PART_WINDOW:]
            for part in _PART.findall(heard)[-1:]:
                begin(part)
            take(stream.feed(text))

        def think(tokens: int) -> None:
            # 只供界面查看进度，不值得为它落盘。
            if isinstance(target, InsightReading):
                target.thought = tokens

        reply = await run_agent(prompt, agent=self.agent, on_text=hear, on_think=think)
        if not heard:
            take(stream.feed(reply.text))
        take(stream.close())
        target.model = reply.model
        target.garbled += stream.broken
        return stream.ended


def gist(block: Block) -> str:
    """一块的要点，追问时只需让助手知道已经说过什么。"""
    if isinstance(block, ProseBlock):
        return plain(block.text)
    if isinstance(block, StatsBlock):
        return "; ".join(f"{i.label} {i.value}{i.unit}" for i in block.items)
    return getattr(block, "title", "") or block.type


def _lost(
    old: InsightReading | None, sections: list[InsightSection]
) -> list[SectionName]:
    """原来那份有、现在这份还没有的必写小节。"""
    had = {section.name for section in old.sections} if old else set()
    has = {section.name for section in sections}
    return [name for name in _EXPECTED if name in had - has]


def _section(sections: list[InsightSection], part: str) -> InsightSection:
    """取出一节，没有就按固定顺序插入；没写或写错节名的归到正在写的那一节。"""
    if part not in SECTIONS:
        part = sections[-1].name if sections else SECTIONS[0]
    for section in sections:
        if section.name == part:
            return section
    section = InsightSection.model_validate({"name": part, "blocks": []})
    sections.append(section)
    sections.sort(key=lambda s: SECTIONS.index(s.name))
    return section


def _questions(value: object) -> list[str]:
    items = value if isinstance(value, list) else []
    texts = [typeset(item).strip() for item in items if isinstance(item, str)]
    return [text for text in texts if text][:_MAX_FOLLOWUPS]


__all__ = ["InsightError", "Scribe", "gist"]
