"""给故事配一张论文原图：讲整体做法的优先，只画结果的不要。"""

from __future__ import annotations

import asyncio
import re
from typing import TYPE_CHECKING, Final

from texlate.server.explore.figures import paper_figures
from texlate.server.schemas.blocks import FigureBlock

if TYPE_CHECKING:
    from texlate.server.explore.corpus import Corpus
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.explore import PaperFigure

#: 第一次读一篇的源码要量图，超过这么久就不配图
_PATIENCE: Final = 2.0
_OVERVIEW = re.compile(
    r"overview|architecture|framework|pipeline|workflow|schematic|we propose"
    r"|our (?:method|approach|system)",
    re.IGNORECASE,
)
_RESULT = re.compile(
    r"\bresults?\b|ablation|accuracy|performance|\bscores?\b|\bloss\b|wall-clock"
    r"|latency|throughput|distribution of|over time|win rate|qualitative|examples? of"
    r"|impact of|effect of|training dynamics",
    re.IGNORECASE,
)
#: 编号再靠后的，即使不是结果，也多半只讲某个细节
_EARLY: Final = frozenset({"1", "2", "3"})


async def picture_of(deps: AppDeps, corpus: Corpus, key: str) -> FigureBlock | None:
    """一篇库内论文的一张原图；没有合适的为空。"""
    try:
        figures = await asyncio.wait_for(
            paper_figures(deps, corpus.papers[key].row["id"]), _PATIENCE
        )
    except TimeoutError:
        return None
    chosen = max(figures, key=_telling, default=None)
    if chosen is None or _telling(chosen) <= 0:
        return None
    return FigureBlock(type="figure", paper=key, figure=chosen.id)


def _telling(figure: PaperFigure) -> int:
    """有多能说明这篇在做什么；不大于 0 的不用。"""
    if _RESULT.search(figure.caption):
        return 0
    return 2 * bool(_OVERVIEW.search(figure.caption)) + (figure.label in _EARLY)


__all__ = ["picture_of"]
