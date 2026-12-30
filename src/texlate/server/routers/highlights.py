"""高亮接口：取一篇论文上标过的全部高亮，存这一次的变化。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from fastapi import Request  # noqa: TC002 -- FastAPI 运行时要按标注注入

from texlate.server.http import _api_error
from texlate.server.schemas.common import OkResponse
from texlate.server.schemas.highlights import HighlightsChange, HighlightsResponse
from texlate.server.store import StoreError

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册读取与写入端点。"""

    @app.get(
        "/api/task/{task_id}/highlights",
        response_model=HighlightsResponse,
        response_model_exclude_none=True,
    )
    async def highlights_get(request: Request, task_id: str) -> dict[str, Any]:
        """这篇论文上标过的全部高亮，含旧版译文上的。"""
        deps.get_task(request, task_id)
        return {"highlights": deps.store.highlights.of(task_id)}

    @app.put("/api/task/{task_id}/highlights", response_model=OkResponse)
    async def highlights_put(
        request: Request, task_id: str, payload: HighlightsChange
    ) -> OkResponse:
        """写入新标的和改过的，删掉不要的。"""
        deps.get_task(request, task_id)
        put = [mark.model_dump(exclude_none=True) for mark in payload.put]
        try:
            deps.store.highlights.change(task_id, put, payload.drop)
        except StoreError as e:
            raise _api_error(400, str(e), "invalid_request") from e
        return OkResponse()
