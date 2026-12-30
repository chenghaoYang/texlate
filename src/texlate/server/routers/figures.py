"""论文原图接口：图来自已下载的 LaTeX 源码，图注取自译本。"""

from __future__ import annotations

from typing import TYPE_CHECKING

from fastapi import Request, Response
from fastapi.responses import FileResponse

from texlate.server.explore.figures import figure_image, paper_figures
from texlate.server.http import _json_error
from texlate.server.reading.limits import TooComplexError
from texlate.server.schemas.explore import PaperFigures

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps

_FRESH = "private, max-age=31536000, immutable"
_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册图目录与图片端点。"""

    @app.get("/api/task/{task_id}/figures")
    async def task_figures(request: Request, task_id: str) -> PaperFigures:
        """按正文顺序列出一篇论文的原图。"""
        deps.get_task(request, task_id)
        return PaperFigures(figures=await paper_figures(deps, task_id))

    @app.get("/api/task/{task_id}/figures/{figure_id}/{index}", response_class=Response)
    async def task_figure_image(
        request: Request, task_id: str, figure_id: str, index: int, rev: int = 0
    ) -> Response:
        """一张子图的 PNG 或 JPEG。"""
        row = deps.get_task(request, task_id)
        try:
            path = await figure_image(deps, row, figure_id, index)
        except (OSError, TooComplexError):
            path = None
        media = _TYPES.get(path.suffix.lower()) if path else None
        if path is None or media is None:
            return _json_error(404, "没有这张图", "not_found")
        if rev == int(row.get("published_rev") or 0):
            request.state.cache_control = _FRESH
        return FileResponse(path, media_type=media)
