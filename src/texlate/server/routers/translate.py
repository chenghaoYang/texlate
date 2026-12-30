"""翻译首页接口：认出 arXiv 编号是哪几篇论文，翻看正在翻译的校样。"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Annotated, Any

from fastapi import Query, Request

from texlate.server.reading.proof import read_proof
from texlate.server.schemas.translate import ArxivPapers, Proof
from texlate.server.store import ACTIVE_STATUSES

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps

#: 一次最多问这么多篇：arXiv 每 200 篇要多问一次，两次之间隔三秒
_MOST_IDS = 600


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册论文信息与校样端点。"""

    @app.get("/api/arxiv")
    async def arxiv_papers(
        request: Request, ids: Annotated[list[str], Query(max_length=_MOST_IDS)]
    ) -> ArxivPapers:
        """几篇论文的题目、作者与页数，一起问只算一次；没有问到的仍可直接翻译。"""
        deps.auth(request)
        return ArxivPapers(papers=await app.state.explore_sources.about(ids))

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
