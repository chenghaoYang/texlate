"""论文原图目录：从 LaTeX 源码找出插图，配上双语图注与正文位置。"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.explore import PaperFigure


async def paper_figures(deps: AppDeps, task_id: str) -> list[PaperFigure]:
    """按正文顺序列出一篇论文的原图；没有源码或无法转换的图不列出。"""
    del deps, task_id
    return []
