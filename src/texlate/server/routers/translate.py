"""翻译首页接口：认出一个 arXiv 编号是哪篇论文，翻看正在翻译的校样。"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Annotated, Any

from fastapi import Query, Request

from texlate.arxiv.fetch import req_base_ver
from texlate.server.http import _api_error
from texlate.server.reading.proof import read_proof
from texlate.server.schemas.translate import ArxivPaper, Proof
from texlate.server.store import ACTIVE_STATUSES

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册论文信息与校样端点。"""

    @app.get("/api/arxiv/{arxiv_id:path}")
    async def arxiv_paper(request: Request, arxiv_id: str) -> ArxivPaper:
        """论文的题目、作者与页数；编号不对时 400，查不到或连不上时 404，仍可直接翻译。"""
        deps.auth(request)
        try:
            base, version = req_base_ver(arxiv_id)
        except ValueError as cause:
            raise _api_error(400, "这不是 arXiv 编号", "invalid_arxiv_id") from cause
        paper = await app.state.explore_sources.about(base, version)
        if paper is None:
            raise _api_error(404, "没有查到这篇论文", "not_found")
        return paper

    @app.get("/api/task/{task_id}/proof", response_model=Proof)
    async def task_proof(
        request: Request,
        task_id: str,
        page: Annotated[int | None, Query(ge=0)] = None,
    ) -> dict[str, Any]:
        """校样的一页；不指定 ``page`` 时给出正译到的那一页。

        重新翻译已发布的论文时，译文在验收之前不入库，没有校样可看。
        """
        row = deps.get_task(request, task_id)
        again = row["published_rev"] and row["status"] in ACTIVE_STATUSES
        chunks = [] if again else deps.store.chunks.all_chunks(task_id)
        return await asyncio.to_thread(
            read_proof, deps.task_dir(task_id), row, chunks, page
        )
