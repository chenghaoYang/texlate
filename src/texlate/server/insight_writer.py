"""撰写单篇精读与回答追问：运行所选助手，边收边核对，逐块写进结果。

关键数字必须带得出处，图表里的数必须在原文里查得到；不符的当场去掉并计数，
不因为一处不符就整份作废。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from texlate.server.explore.blockio import ObjectStream, read_block
from texlate.server.insight_prompt import answer_prompt, reading_prompt
from texlate.server.local_agents import run_agent
from texlate.server.paper_insight import plain
from texlate.server.schemas.blocks import (
    BarsBlock,
    Block,
    HeatmapBlock,
    LinesBlock,
    ProseBlock,
    ScatterBlock,
    StatsBlock,
    iter_cites,
)
from texlate.server.schemas.insight import SECTIONS, InsightReading, InsightSection

if TYPE_CHECKING:
    from collections.abc import Callable

    from texlate.server.insight_prompt import Material
    from texlate.server.paper_insight import InsightFile
    from texlate.server.schemas.common import AgentName
    from texlate.server.schemas.explore import AskTurn

#: 少于这么多节就不成一篇精读
_MIN_SECTIONS = 3
_MAX_FOLLOWUPS = 3
_KEPT_TURNS = 6
_PART = re.compile(r'"part"\s*:\s*"(\w+)"')
_PART_WINDOW = 400


class InsightError(RuntimeError):
    """可直接展示的失败原因，不含原文、提问、模型输出或诊断信息。"""


@dataclass(frozen=True, slots=True)
class Scribe:
    """一次撰写所需的资料和助手；每写成一块就调用 ``saved``。"""

    material: Material
    agent: AgentName
    saved: Callable[[], None]

    async def read(self, reading: InsightReading) -> None:
        """写一篇精读；``reading`` 已有内容时接着写。"""
        done = "\n".join(
            f"{section.name}: {block.model_dump_json(exclude_defaults=True)}"
            for section in reading.sections
            for block in section.blocks
        )

        def place(part: str, block: Block) -> None:
            _section(reading, part).blocks.append(block)

        def begin(part: str) -> None:
            name = next((name for name in SECTIONS if name == part), None)
            if name and name != reading.writing:
                reading.stage, reading.writing = "writing", name
                self.saved()

        reading.stage = "reading"
        self.saved()
        prompt = reading_prompt(self.material, done)
        await self._write(reading, prompt, place, begin)
        if len(reading.sections) < _MIN_SECTIONS:
            reason = "助手没有写完整，可以接着写或重新来"
            raise InsightError(reason)

    async def answer(self, file: InsightFile) -> None:
        """回答最后一问，带上已有精读和此前几轮的要点。"""
        *history, turn = file.thread
        reading = file.reading or file.draft
        sections = reading.sections if reading else []
        known = "\n".join(gist(block) for part in sections for block in part.blocks)
        asked = "\n\n".join(
            f"问: {old.question}\n答: " + "\n".join(map(gist, old.blocks))
            for old in [old for old in history if old.blocks][-_KEPT_TURNS:]
        )
        prompt = answer_prompt(self.material, turn.question, known, asked)
        await self._write(turn, prompt, lambda _, block: turn.blocks.append(block))
        if not turn.blocks:
            reason = "助手没有按约定的格式作答，请重试"
            raise InsightError(reason)

    async def _write(
        self,
        target: InsightReading | AskTurn,
        prompt: str,
        place: Callable[[str, Block], None],
        begin: Callable[[str], None] = lambda _: None,
    ) -> None:
        """运行助手，把输出流里的对象逐个核对后放进 ``target``。

        ``begin`` 在助手刚开始写某一节时收到节名，这一块此时还没有写完。
        """
        stream, sources = ObjectStream(), self.material.sources()
        written = _numbers("\n".join(self.material.pages.values()))
        heard = ""

        def take(text: str) -> None:
            for record in stream.feed(text):
                part = str(record.get("part", ""))
                if part == "next":
                    target.followups = _questions(record.get("questions"))
                    self.saved()
                    continue
                block = read_block(record, sources)
                lost = _count_cites(record) - (len(iter_cites(block)) if block else 0)
                block, unreal = _grounded(block, written) if block else (None, 0)
                target.dropped += lost + unreal or int(block is None)
                if block is not None:
                    place(part, block)
                self.saved()

        def hear(text: str) -> None:
            nonlocal heard
            # 节名写在每块开头，只看最近一小段就能认出来。
            heard = (heard + text)[-_PART_WINDOW:]
            for part in _PART.findall(heard)[-1:]:
                begin(part)
            take(text)

        reply = await run_agent(prompt, agent=self.agent, on_text=hear)
        if not heard:
            take(reply.text)
        target.model = reply.model
        target.dropped += stream.broken


def gist(block: Block) -> str:
    """一块的要点，追问时只需让助手知道已经说过什么。"""
    if isinstance(block, ProseBlock):
        return plain(block.text)
    if isinstance(block, StatsBlock):
        return "; ".join(f"{i.label} {i.value}{i.unit}" for i in block.items)
    return getattr(block, "title", "") or block.type


def _section(reading: InsightReading, part: str) -> InsightSection:
    """取出一节，没有就按固定顺序插入；没写或写错节名的归到正在写的那一节。"""
    if part not in SECTIONS:
        part = reading.sections[-1].name if reading.sections else SECTIONS[0]
    for section in reading.sections:
        if section.name == part:
            return section
    section = InsightSection.model_validate({"name": part, "blocks": []})
    reading.sections.append(section)
    reading.sections.sort(key=lambda s: SECTIONS.index(s.name))
    return section


def _questions(value: object) -> list[str]:
    items = value if isinstance(value, list) else []
    texts = [item.strip() for item in items if isinstance(item, str)]
    return [text for text in texts if text][:_MAX_FOLLOWUPS]


# ---------- 数字必须写在原文里 ----------

_NUMBER = re.compile(r"\d[\d,]*(?:\.\d+)?")


def _numbers(text: str) -> set[float]:
    """文字里出现过的全部数；带逗号的既当千分位也当并列。"""
    return {
        round(float(piece), 6)
        for found in _NUMBER.findall(text)
        for piece in (found.replace(",", ""), *found.split(","))
        if piece
    }


def _count_cites(value: Any) -> int:  # noqa: ANN401 -- 任意 JSON 值
    if isinstance(value, dict):
        own = "quote" in value and "type" not in value
        return own + sum(map(_count_cites, value.values()))
    return sum(map(_count_cites, value)) if isinstance(value, list) else 0


def _grounded(block: Block, written: set[float]) -> tuple[Block | None, int]:
    """去掉原文里查不到的数，返回剩下的块与去掉的处数；剩不下一张图时为 ``None``。"""

    def real(*values: float | None) -> bool:
        return all(
            any(round(abs(n) * scale, 6) in written for scale in (1, 100, 0.01))
            for n in values
            if n is not None
        )

    if isinstance(block, StatsBlock):
        # 没有出处的在核对引文时已经计数。
        sourced = [item for item in block.items if item.cite]
        block.items = [item for item in sourced if real(*_numbers(item.value))]
        return (block if block.items else None), len(sourced) - len(block.items)
    if isinstance(block, BarsBlock):
        before = len(block.items)
        block.items = [item for item in block.items if real(item.value)]
        return (block if len(block.items) > 1 else None), before - len(block.items)
    if isinstance(block, ScatterBlock):
        before = len(block.points)
        block.points = [point for point in block.points if real(point.x, point.y)]
        return (block if len(block.points) > 1 else None), before - len(block.points)
    if isinstance(block, LinesBlock):
        before = sum(len(line.points) for line in block.series)
        for line in block.series:
            line.points = [point for point in line.points if real(point.y)]
        kept = sum(len(line.points) for line in block.series)
        block.series = [line for line in block.series if len(line.points) > 1]
        return (block if block.series else None), before - kept
    if isinstance(block, HeatmapBlock):
        cells = [value for row in block.values for value in row if value is not None]
        unreal = sum(not real(value) for value in cells)
        block.values = [[v if real(v) else None for v in row] for row in block.values]
        return (block if unreal * 2 < len(cells) else None), unreal
    return block, 0


__all__ = ["InsightError", "Scribe", "gist"]
