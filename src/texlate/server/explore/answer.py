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
from texlate.server.explore.pace import effort
from texlate.server.local_agents import run_agent
from texlate.server.schemas.blocks import CalloutBlock

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Sequence

    from texlate.server.explore.blockio import Checked
    from texlate.server.explore.brief import Brief
    from texlate.server.schemas.blocks import Block
    from texlate.server.schemas.common import AgentName
    from texlate.server.schemas.explore import AskTurn

_TYPE: Final = re.compile(r'"type"\s*:\s*"(\w+)"')
_TITLE: Final = re.compile(r'"title"\s*:\s*"([^"\\]{2,60})"')
_NAMED: Final = re.compile(r'"(label|title|paper)"\s*:\s*"([^"\\]{1,60})"')
#: 一块里的各项用哪个字段称呼；没有列出的块用 label
_ITEM: Final = {"timeline": "title", "papers": "paper"}
#: 作废时要在原处说明的块：少了它，读者会觉得漏了一张图。用元组是因为助手写的
#: ``type`` 可能是数组，放进集合里找会报错
_VISUAL: Final = (
    *("bars", "lines", "scatter", "heatmap", "table", "stats", "flow", "explorer"),
)
#: 图没有画成时的标题和原因：查不到依据，或格式不对
_LOST: Final = {
    "zh": (
        "没有画出：{title}",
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

    ``wrote`` 收到核对过的一块；``thinking`` 收到动笔前已经想了多少词元，``writing``
    收到正在写的块的类型、标题，和写到了其中哪一项。
    """

    wrote: Callable[[Block], None]
    thinking: Callable[[int], None]
    writing: Callable[[str, str, str], None]


async def write(
    brief: Brief,
    written: Sequence[Block],
    turn: AskTurn,
    agent: AgentName,
    progress: Progress,
) -> bool:
    """接在 ``written`` 后面写，写成一块交出一块；助手没有写到结尾就停了时返回假。

    追问的建议、去掉了几处和用的模型直接记进 ``turn``。
    """
    sources, stream = brief.sources(), ObjectStream(last="followups")
    draft = _Draft()
    heard = False

    def take(records: Iterable[dict[str, Any]]) -> None:
        for record in records:
            if "followups" in record:
                turn.followups = _questions(brief.named(record["followups"]))
                continue
            named = brief.named(record)
            checked = check_block(named, sources)
            turn.dropped += checked.dropped
            if block := checked.block or _instead(named, checked, _LOST[brief.lang]):
                progress.wrote(block)
            if block is checked.block:
                # 画不成的图已经在原处说明，不再计。
                turn.garbled += checked.garbled

    def hear(text: str) -> None:
        nonlocal heard
        heard = True
        take(stream.feed(text))
        if now := draft.hear(text):
            progress.writing(*map(brief.named, now))

    reply = await run_agent(
        brief.prompt(written),
        agent=agent,
        effort=effort(agent),
        on_text=hear,
        on_think=progress.thinking,
    )
    if not heard:
        hear(reply.text)
    take(stream.close())
    turn.model = reply.model
    turn.garbled += stream.broken
    return stream.ended


def _instead(
    record: dict[str, Any], checked: Checked, lost: tuple[str, str, str]
) -> CalloutBlock | None:
    """画不成的图，在原处说明原因；没有题目的和不是图的不必说。"""
    title = str(record.get("title") or "").strip()
    if not title or record.get("type") not in _VISUAL:
        return None
    headline, unfounded, malformed = lost
    return CalloutBlock(
        type="callout",
        tone="warning",
        title=headline.format(title=title),
        text=unfounded if checked.dropped else malformed,
    )


class _Draft:
    """从还没写完的输出里认出正在写什么。"""

    def __init__(self) -> None:
        self._line = ""
        self._last = ("", "", "")

    def hear(self, text: str) -> tuple[str, str, str] | None:
        """正在写的块的类型、标题和写到的那一项；和上次说的一样就为空。"""
        self._line = (self._line + text).rpartition("\n")[2]
        # 图的内部也有 type 字段，第一个才是块的类型。
        kind, title = _TYPE.search(self._line), _TITLE.search(self._line)
        if kind is None:
            return None
        rest = self._line[title.end() :] if title else ""
        field = _ITEM.get(kind[1], "label")
        items = [value for name, value in _NAMED.findall(rest) if name == field]
        now = (kind[1], title[1] if title else "", items[-1] if items else "")
        if now == self._last:
            return None
        self._last = now
        return now


def _questions(value: object) -> list[str]:
    items = value if isinstance(value, list) else []
    texts = [" ".join(item.split()) for item in items if isinstance(item, str)]
    return [clip(text, _FOLLOWUP) for text in texts if text][:_FOLLOWUPS]


__all__ = ["Progress", "write"]
