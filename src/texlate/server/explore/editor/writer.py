"""写一则：把材料交给助手，收下它写的标题和各块，逐条核对。"""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final

from texlate.server.explore.blockio import ObjectStream
from texlate.server.explore.editor.prompt import writing_prompt
from texlate.server.explore.editor.proofs import Proofs
from texlate.server.explore.excerpt import width
from texlate.server.explore.pace import effort
from texlate.server.explore.stories.sentences import sentences
from texlate.server.local_agents import LABELS, AgentError, run_agent
from texlate.server.paper_insight import plain
from texlate.server.schemas.blocks import ProseBlock, iter_cites

if TYPE_CHECKING:
    from collections.abc import Collection, Iterable, Sequence

    from texlate.server.explore.editor.dossier import Dossier
    from texlate.server.explore.editor.lineup import Topic
    from texlate.server.explore.stories.desk import Format
    from texlate.server.schemas.blocks import Block
    from texlate.server.schemas.common import AgentName

#: 一则正常两分钟写完；再久多半是卡住了
_LIMIT: Final = 600
#: 标题最宽多少，以汉字计；没有这么短的才用后一个数以内的
_TITLE: Final = {"zh": (18, 24), "en": (30, 38)}
_NUMBER, _QUESTION = (9, 12), (26, 34)
_FIGURE_FIRST: Final = re.compile(r"[<>~≈+−-]?\d")
#: 各种版式少了它就不成立的那一块；其余的有一张图或表就行
_NEEDED: Final[dict[Format, str]] = {"thread": "timeline", "versus": "table"}
_VISUAL: Final = frozenset(
    ("bars", "lines", "scatter", "stats", "table", "flow", "timeline", "figure")
) | {"explorer"}
#: 至少几处查得到的出处；补一课多半只有摘要，一处也行
_CITES, _PRIMER_CITES = 2, 1


@dataclass(frozen=True, slots=True)
class Written:
    """写好并核对过的一则；去掉了几处，见 :class:`Proofs`。"""

    topic: Topic
    title: str
    dek: str
    papers: list[str]
    blocks: list[Block]
    model: str = ""
    dropped: int = 0
    garbled: int = 0

    @property
    def sound(self) -> bool:
        """去掉查不到的以后，剩下的还撑得起一则。"""
        kind, types = self.topic.format, {block.type for block in self.blocks}
        found = sum(cite.found for cite in iter_cites(self.blocks))
        return (
            bool(self.title and self.dek)
            and "prose" in types
            and (kind == "gap" or not types.isdisjoint(_VISUAL))
            and _NEEDED.get(kind, "prose") in types
            and found >= (_PRIMER_CITES if kind == "primer" else _CITES)
        )


async def write(dossier: Dossier, others: Sequence[str], agent: AgentName) -> Written:
    """请助手写一则并核对；``others`` 是同一期另外几则的角度。

    助手失败，或者没有写到结尾那一行，抛 ``AgentError``。
    """
    reply = await run_agent(
        writing_prompt(dossier, others),
        agent=agent,
        effort=effort(agent),
        limit=_LIMIT,
    )
    stream = ObjectStream(last="headline")
    records = [*stream.feed(reply.text), *stream.close()]
    if not stream.ended:
        msg = f"{LABELS[agent]}没有写完就停了"
        raise AgentError(msg)
    return await asyncio.to_thread(
        _proofread, dossier, records, reply.model, stream.broken
    )


def _proofread(
    dossier: Dossier, records: Iterable[dict[str, Any]], model: str, broken: int
) -> Written:
    topic, proofs = dossier.topic, Proofs(dossier)
    blocks: list[Block] = []
    ending: dict[str, Any] = {}
    for record in records:
        if "headline" in record:
            ending = record
        elif block := proofs.block(record):
            blocks.append(block)
    cites = [cite for cite in iter_cites(blocks) if cite.found]
    titles = [proofs.line(ending.get(name), cites) for name in ("headline", "spare")]
    dek = proofs.line(ending.get("dek"), cites) or _opening(blocks)
    if topic.format == "gap" and topic.clue:
        # 线索的最后一块说明这只看了读者自己的论文库。
        blocks.append(topic.clue.blocks[-1])
    return Written(
        topic,
        title=_title(titles, topic.format, dossier.lang),
        dek=dek,
        papers=_used(topic, blocks),
        blocks=blocks,
        model=model,
        dropped=proofs.dropped,
        garbled=proofs.garbled + broken,
    )


def _title(options: Sequence[str], kind: Format, lang: str) -> str:
    """第一个够短的标题；都太长就用短的那个，长得放不下的不用。"""
    limits = {"number": _NUMBER, "gap": _QUESTION}.get(kind, _TITLE[lang])
    named = [option.rstrip("。.") for option in options if option]
    if kind == "number":
        named = [option for option in named if _FIGURE_FIRST.match(option)]
    fitting = (x for limit in limits for x in named if width(x) <= limit)
    return next(fitting, "")


def _opening(blocks: Sequence[Block]) -> str:
    """正文的第一句，说明写坏了的时候用。"""
    texts = (plain(block.text) for block in blocks if isinstance(block, ProseBlock))
    return next((sentences(text)[0] for text in texts if text), "")


def _used(topic: Topic, blocks: Sequence[Block]) -> list[str]:
    """真的讲到的几篇，主角在前；定了题却没有写到的不列。"""
    told = {*topic.leads, *(cite.paper for cite in iter_cites(blocks))}
    told |= {key for block in blocks for key in _named(block.model_dump())}
    return [key for key in topic.papers if key in told]


def _named(value: object) -> Collection[str]:
    """各块里点了名的论文。"""
    if isinstance(value, dict):
        own = {value["paper"]} if isinstance(value.get("paper"), str) else set()
        return own.union(*map(_named, value.values()))
    if isinstance(value, list):
        return set().union(*map(_named, value))
    return ()


__all__ = ["Written", "write"]
