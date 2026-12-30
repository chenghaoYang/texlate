"""请助手写一期：先定题，再几则同时写，写好的逐条核对。

个别写坏了不影响别的，由本机编排的顶上；大半没写成就整期不换。
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from texlate.server.explore.edition import file
from texlate.server.explore.editor.lineup import choose
from texlate.server.explore.editor.menu import menu_of
from texlate.server.explore.editor.writer import write
from texlate.server.explore.stories.desk import Draft
from texlate.server.explore.together import together
from texlate.server.local_agents import LABELS, AgentError

if TYPE_CHECKING:
    from collections.abc import Callable, Sequence

    from texlate.server.explore.edition import Filed, Moment, Told
    from texlate.server.explore.editor.dossier import Archive
    from texlate.server.explore.editor.lineup import Topic
    from texlate.server.explore.editor.writer import Written
    from texlate.server.explore.stories.desk import Format
    from texlate.server.schemas.common import AgentName

logger = logging.getLogger(__name__)

#: 同时写几则
_AT_ONCE: Final = 3
#: 至少写成这么多则，而且不少于定下的一半，才换上
_FEWEST: Final = 2


@dataclass(frozen=True, slots=True)
class Assignment:
    """今天这一期的条件：哪一天，近来讲过什么。"""

    moment: Moment
    told: Sequence[Told]


@dataclass(frozen=True, slots=True)
class Copy:
    """写好的一期：几则故事和刊头的一两句话；封面没有写成时，刊头的话为空。

    ``order`` 是定下的几种版式，封面在前，包括没写成的。
    """

    stories: list[Filed]
    order: list[Format]
    lead: str
    lang: str
    agent: AgentName
    model: str


async def edit(
    archive: Archive,
    task: Assignment,
    agent: AgentName,
    report: Callable[[int, int], None],
) -> Copy:
    """写一期；没写成抛 ``AgentError``。

    ``report`` 收到写好了几则、一共几则；还没有定题时不会叫它。
    """
    desk, began = archive.desk, time.monotonic()
    menu = await asyncio.to_thread(menu_of, desk, task.moment, task.told)
    lineup = await choose(desk, menu, task.told, agent)
    topics, slots = lineup.topics, asyncio.Semaphore(_AT_ONCE)
    failures: list[AgentError] = []
    done: list[Written] = []
    report(0, len(topics))

    async def one(topic: Topic) -> Written | None:
        others = [other.point for other in topics if other is not topic]
        async with slots:
            try:
                dossier = await archive.gather(topic)
                written = await write(dossier, others, agent) if dossier else None
            except AgentError as exc:
                failures.append(exc)
                return None
            except Exception as exc:  # noqa: BLE001 -- 一则出了意外，别的几则照写
                # 异常文本可能夹带论文内容，日志只记录类型。
                logger.warning("今日刊里的一则出错: %s", type(exc).__name__)
                return None
        if written:
            done.append(written)
            report(len(done), len(topics))
        return written

    found = [story for story in await together(*map(one, topics)) if story]
    sound = [story for story in found if story.sound]
    logger.info(
        "助手写今日刊 agent=%s 用时%d秒 定题%d则 写完%d则 登出%d则"
        " 查无依据去掉%d处 格式不对去掉%d处",
        agent,
        time.monotonic() - began,
        len(topics),
        len(found),
        len(sound),
        sum(story.dropped for story in found),
        sum(story.garbled for story in found),
    )
    if len(sound) < max(_FEWEST, len(topics) / 2):
        unproven = AgentError(f"{LABELS[agent]}写的几则大多没有通过原文核对")
        raise next(iter(failures), unproven)
    stories = await asyncio.to_thread(lambda: [file(desk, _draft(x)) for x in sound])
    formats = dict.fromkeys(("cover", *(topic.format for topic in topics)))
    return Copy(
        stories,
        order=list(formats),
        lead=lineup.today if stories[0].format == "cover" else "",
        lang=desk.lang,
        agent=agent,
        model=next((story.model for story in sound if story.model), ""),
    )


def _draft(story: Written) -> Draft:
    topic = story.topic
    return Draft(
        format=topic.format,
        title=story.title,
        dek=story.dek,
        papers=story.papers,
        blocks=story.blocks,
        about=topic.about(story.title),
        teaser="",
        leads=list(topic.leads),
        by="agent",
    )


__all__ = ["Assignment", "Copy", "edit"]
