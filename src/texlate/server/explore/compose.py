"""排一期：从各种草稿里挑出几则，每种版式至多一则，一篇论文只当一次主角。

草稿按值得讲的程度逐则写出，这里只管取舍：近来讲过的不再讲，用户不想看的不讲，引文
对不上的换下一则。素材不够就少出。
"""

from __future__ import annotations

import asyncio
from itertools import islice
from typing import TYPE_CHECKING, Final

from texlate.server.explore.stories.cover import covers
from texlate.server.explore.stories.gap import gaps_between
from texlate.server.explore.stories.number import numbers
from texlate.server.explore.stories.plot import charted
from texlate.server.explore.stories.primer import primers
from texlate.server.explore.stories.proof import proven, read_originals
from texlate.server.explore.stories.question import questions
from texlate.server.explore.stories.thread import threads
from texlate.server.explore.stories.versus import versus
from texlate.server.schemas.blocks import iter_cites

if TYPE_CHECKING:
    from collections.abc import (
        Callable,
        Collection,
        Iterable,
        Iterator,
        Mapping,
        Sequence,
    )

    from texlate.server.evidence import Pages
    from texlate.server.explore.originals import Originals
    from texlate.server.explore.stories.desk import Desk, Draft, Format

_SOURCES: Final[dict[Format, Callable[[Desk], Iterator[Draft]]]] = {
    "cover": covers,
    "number": numbers,
    "thread": threads,
    "question": questions,
    "versus": versus,
    "primer": primers,
    "gap": gaps_between,
}
#: 有新论文的日子，与没有新论文的周末：周末多讲空白和补课
_WEEKDAY: Final[tuple[Format, ...]] = tuple(_SOURCES)
_WEEKEND: Final[tuple[Format, ...]] = (
    "cover",
    "gap",
    "primer",
    "thread",
    "question",
    "number",
    "versus",
)


def running_order(*, quiet: bool) -> tuple[Format, ...]:
    """各种版式的先后；``quiet`` 表示这天没有新论文。"""
    return _WEEKEND if quiet else _WEEKDAY


async def compose(
    originals: Originals,
    desk: Desk,
    kinds: Sequence[Format],
    told: Collection[str] = (),
    leads: Collection[str] = (),
) -> list[Draft]:
    """这几种版式的故事，每种至多一则，按 ``kinds`` 的先后。

    ``told`` 是近来讲过的事，``leads`` 是这一期别的故事已经讲到的论文。
    """
    waiting = {kind: _wanted(desk, _SOURCES[kind](desk), told) for kind in kinds}
    chosen: dict[Format, Draft] = {}
    pages: dict[str, Pages] = {}
    while waiting:
        drafts = await asyncio.to_thread(_next, waiting, chosen.values(), leads)
        cited = {
            cite.paper for each in drafts.values() for cite in iter_cites(each.blocks)
        }
        pages |= await read_originals(originals, desk.corpus, cited - pages.keys())
        for kind, draft in drafts.items():
            if good := proven(draft, pages):
                chosen[kind] = await charted(originals, desk, good, pages)
                del waiting[kind]
    return [chosen[kind] for kind in kinds if kind in chosen]


def clues(
    desk: Desk, most: Mapping[Format, int], told: Collection[str]
) -> Iterator[Draft]:
    """这几种版式各自最值得讲的几则草稿，给助手选题时参考；引文还没有核对过。"""
    for kind, count in most.items():
        yield from islice(_wanted(desk, _SOURCES[kind](desk), told), count)


def _wanted(
    desk: Desk, drafts: Iterator[Draft], told: Collection[str]
) -> Iterator[Draft]:
    """去掉近来讲过的，和主角是用户不想看的论文的。"""
    unwanted = desk.corpus.taste.unwanted()
    return (
        draft
        for draft in drafts
        if draft.about not in told and unwanted.isdisjoint(draft.leads)
    )


def _next(
    waiting: dict[Format, Iterator[Draft]],
    chosen: Iterable[Draft],
    taken: Iterable[str],
) -> dict[Format, Draft]:
    """还没选定的版式各写出下一则，主角不与别的故事相重；写完了的版式不再等。"""
    leads = {*taken, *(key for draft in chosen for key in draft.leads)}
    out: dict[Format, Draft] = {}
    for kind, drafts in list(waiting.items()):
        draft = next((d for d in drafts if leads.isdisjoint(d.leads)), None)
        if draft is None:
            del waiting[kind]
            continue
        out[kind] = draft
        leads.update(draft.leads)
    return out


__all__ = ["clues", "compose", "running_order"]
