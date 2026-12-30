"""重排阅读接口：把源码、译本与原图拼成一篇适合屏幕阅读的文档。"""

from __future__ import annotations

import asyncio
import json
from typing import TYPE_CHECKING, Any

from fastapi import Request, Response

from texlate.arxiv.fetch import normalize_arxiv_id
from texlate.server._common import task_file_path
from texlate.server.explore.corpus import published_of
from texlate.server.explore.figures import CatalogFigure, image_url, load_catalog
from texlate.server.http import _json_error
from texlate.server.reading.document import build_document
from texlate.server.reading.floats import FigurePictures, Picture
from texlate.server.reading.limits import TooComplexError
from texlate.server.reading.paper import read_translations
from texlate.server.schemas.reading import ReadingDocument

if TYPE_CHECKING:
    from pathlib import Path

    from fastapi import FastAPI

    from texlate.server.reading.paper import Paper
    from texlate.server.routers.deps import AppDeps


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册重排文档端点。"""

    @app.get("/api/task/{task_id}/reading", response_model=ReadingDocument)
    async def task_reading(request: Request, task_id: str) -> Response:
        """整篇论文的双语重排文档；没有 LaTeX 源码时返回 404，源码读不完时返回 422。"""
        row = deps.get_task(request, task_id)
        dual = task_file_path(deps, task_id, "dual_json")
        archive = task_file_path(deps, task_id, "zh_src_zip")
        try:
            paper, catalog = await load_catalog(deps, row)
            if paper is None or dual is None:
                return _json_error(404, "没有 LaTeX 源码，不能重排", "no_latex_source")
            files = dual, archive
            body = await asyncio.to_thread(_render, paper, catalog, row, files)
        except TooComplexError as cause:
            return _json_error(422, str(cause), "parse")
        return Response(body, media_type="application/json")


def _render(
    paper: Paper,
    catalog: list[CatalogFigure],
    row: dict[str, Any],
    files: tuple[Path, Path | None],
) -> bytes:
    """文档的 JSON；``files`` 是译本的双语译块与源码包。"""
    task_id, rev = str(row["id"]), int(row["published_rev"])
    pictures = {entry.figure.start: _pictures(entry, task_id, rev) for entry in catalog}
    dual, archive = files
    document = build_document(paper, read_translations(dual), pictures, archive)
    base, _version = normalize_arxiv_id(str(row.get("arxiv_id") or ""))
    document["published"] = published_of(base)
    return json.dumps(document, ensure_ascii=False, separators=(",", ":")).encode()


def _pictures(entry: CatalogFigure, task_id: str, rev: int) -> FigurePictures:
    return FigurePictures(
        tuple(
            Picture(
                image_url(task_id, entry.id, index, rev),
                *panel.size,
                panel.graphic.at,
                panel.graphic.width,
            )
            for index, panel in enumerate(entry.panels)
        ),
        entry.whole,
    )
