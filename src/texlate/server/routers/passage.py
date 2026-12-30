"""引文定位接口：一句话在原文哪一页的什么位置，标好这句话的局部截图，以及它的上下文。"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Annotated

from fastapi import Query, Request, Response

from texlate.server._common import published_input_root, task_file_path
from texlate.server.explore.context import context_of
from texlate.server.explore.passages import Translation
from texlate.server.http import _api_error
from texlate.server.passage import Passage, locate, picture
from texlate.server.schemas.passage import PassageContext, PassageLine, PassageSpot

if TYPE_CHECKING:
    from pathlib import Path

    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps

#: 来回划过同一处时不必再找；原文重编以后位置会变，不久留。
_KEPT = "private, max-age=60"

_Page = Annotated[int, Query(ge=1)]
_Quote = Annotated[str, Query(min_length=1, max_length=2000)]


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册定位与截图端点；全应用同时最多处理四处，快速划过一排出处时不堆积。"""
    slots = asyncio.Semaphore(4)

    async def find(
        request: Request, task_id: str, page: int, quote: str
    ) -> tuple[Path, Passage]:
        deps.get_task(request, task_id)  # 归属校验先于任何文件读取
        pdf = task_file_path(deps, task_id, "en_pdf")
        async with slots:
            found = await asyncio.to_thread(locate, pdf, page, quote) if pdf else None
        if pdf is None or found is None:
            raise _api_error(404, "原文这一页上没有找到这句话", "not_found")
        return pdf, found

    @app.get("/api/task/{task_id}/passage")
    async def passage_spot(
        request: Request, task_id: str, page: _Page, quote: _Quote
    ) -> PassageSpot:
        """引文逐行的位置；找不到时 404。"""
        _, found = await find(request, task_id, page, quote)
        request.state.cache_control = _KEPT
        lines = [
            PassageLine(
                left=line.left / found.width,
                top=line.top / found.height,
                width=(line.right - line.left) / found.width,
                height=line.height / found.height,
            )
            for line in found.lines
        ]
        return PassageSpot(page=found.page, lines=lines)

    @app.get("/api/task/{task_id}/passage/image", response_class=Response)
    async def passage_image(
        request: Request, task_id: str, page: _Page, quote: _Quote
    ) -> Response:
        """引文所在那一块的截图，SVG 自带白底与高亮；找不到或画不出来时 404。"""
        pdf, found = await find(request, task_id, page, quote)
        async with slots:
            image = await asyncio.to_thread(picture, pdf, found)
        if image is None:
            raise _api_error(404, "这一页画不出来", "not_found")
        request.state.cache_control = _KEPT
        return Response(image, media_type="image/svg+xml")

    @app.get("/api/task/{task_id}/passage/context")
    async def passage_context(
        request: Request, task_id: str, page: _Page, quote: _Quote
    ) -> PassageContext:
        """引文在译本里的前后文与译文；译本里对不上时 404，这时多半引的是表格或公式。"""
        row = deps.get_task(request, task_id)
        dual = task_file_path(deps, task_id, "dual_json")
        found = None
        if dual is not None:
            base = published_input_root(deps.task_dir(task_id), row) / "base"
            translation = Translation(
                dual, row["published_rev"], base, str(row["main_tex"] or "")
            )
            async with slots:
                found = await asyncio.to_thread(context_of, translation, quote, page)
        if found is None:
            raise _api_error(404, "译稿里没有找到这句话", "not_found")
        request.state.cache_control = _KEPT
        return found
