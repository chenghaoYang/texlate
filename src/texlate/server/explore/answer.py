"""写回答：把核对过的原文编号交给助手，逐块收下它写的图、表和文字。

助手只能引用资料里编了号的原文。图表里查不到依据的数当场去掉；整张图因此撑不起来
时，在原处说明原因，其余各块照常给出。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final

from texlate.server.explore.blockio import ObjectStream, check_block
from texlate.server.explore.excerpt import clip
from texlate.server.local_agents import run_agent
from texlate.server.schemas.blocks import CalloutBlock

if TYPE_CHECKING:
    from collections.abc import Callable

    from texlate.server.explore.blockio import Sources
    from texlate.server.explore.brief import Brief
    from texlate.server.schemas.common import AgentName
    from texlate.server.schemas.explore import AskTurn

_TYPE: Final = re.compile(r'"type"\s*:\s*"(\w+)"')
_TITLE: Final = re.compile(r'"title"\s*:\s*"([^"\\]{2,60})"')
#: 作废时要在原处说明的块：少了它，读者会觉得漏了一张图
_VISUAL: Final = frozenset(
    {"bars", "lines", "scatter", "heatmap", "table", "stats", "flow", "explorer"}
)
#: 图没有画成时的标题和原因：查不到依据，或格式不对
_LOST: Final = {
    "zh": (
        "没有画出「{title}」",
        "图里的数在所引的原文里查不到，所以没有画出来。",
        "助手给的内容不合画图的格式，所以没有画出来。",
    ),
    "en": (
        "Not drawn: {title}",
        "Its numbers could not be found in the cited passages.",
        "The assistant’s data did not fit the chart format.",
    ),
}
_FOLLOWUPS: Final = 3
_FOLLOWUP: Final = 40


@dataclass(frozen=True, slots=True)
class Progress:
    """写作的进展告诉谁。

    每收下一块就调用 ``wrote``；``thinking`` 收到动笔前已经想了多少词元，``writing``
    收到正在写的块的类型与标题。
    """

    wrote: Callable[[], None]
    thinking: Callable[[int], None]
    writing: Callable[[str, str], None]


async def write(
    brief: Brief, turn: AskTurn, agent: AgentName, progress: Progress
) -> None:
    """写完一轮回答，逐块放进 ``turn``。"""
    sources, stream = brief.sources(), ObjectStream()
    draft = _Draft(progress.writing)
    heard = False

    def take(text: str) -> None:
        nonlocal heard
        heard = True
        for record in stream.feed(text):
            if "followups" in record:
                turn.followups = _questions(brief.named(record["followups"]))
            else:
                _place(brief.named(record), sources, turn, _LOST[brief.lang])
            progress.wrote()
        draft.hear(text)

    prompt = brief.prompt(turn.blocks)
    reply = await run_agent(
        prompt, agent=agent, on_text=take, on_think=progress.thinking
    )
    if not heard:
        take(reply.text)
    turn.model = reply.model
    turn.dropped += stream.broken


def _place(
    record: dict[str, Any], sources: Sources, turn: AskTurn, lost: tuple[str, str, str]
) -> None:
    """核对一块再放进回答；画不成的图在原处说明原因。"""
    checked = check_block(record, sources)
    turn.dropped += checked.dropped
    if checked.block is not None:
        turn.blocks.append(checked.block)
        return
    title = str(record.get("title") or "").strip()
    if title and record.get("type") in _VISUAL:
        headline, unfounded, malformed = lost
        note = CalloutBlock(
            type="callout",
            tone="warning",
            title=headline.format(title=title),
            text=unfounded if checked.unfounded else malformed,
        )
        turn.blocks.append(note)


class _Draft:
    """从还没写完的输出里认出正在写什么；没有变化就不再报。"""

    def __init__(self, tell: Callable[[str, str], None]) -> None:
        self._tell = tell
        self._line = ""
        self._last = ("", "")

    def hear(self, text: str) -> None:
        self._line = (self._line + text).rpartition("\n")[2]
        kinds, title = _TYPE.findall(self._line), _TITLE.search(self._line)
        # 图的内部也有 type 字段，第一个才是块的类型。
        now = (kinds[0] if kinds else "", title[1] if title else "")
        if now[0] and now != self._last:
            self._last = now
            self._tell(*now)


def _questions(value: object) -> list[str]:
    items = value if isinstance(value, list) else []
    texts = [" ".join(item.split()) for item in items if isinstance(item, str)]
    return [clip(text, _FOLLOWUP) for text in texts if text][:_FOLLOWUPS]


__all__ = ["Progress", "write"]
