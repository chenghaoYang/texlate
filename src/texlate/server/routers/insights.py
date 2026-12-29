"""单篇精读接口：查询、撰写、追问与停止。后台执行，前端轮询。"""

from __future__ import annotations

from contextlib import suppress
from typing import TYPE_CHECKING

from fastapi import HTTPException, Request

from texlate.server.http import _api_error, _ApiError
from texlate.server.insight_service import InsightService
from texlate.server.schemas.insight import (  # FastAPI 运行时解析注解
    InsightBatchRequest,  # noqa: TC001
    InsightIndex,  # noqa: TC001
    InsightRequest,  # noqa: TC001
    InsightState,  # noqa: TC001
)
from texlate.server.settings import server_mode

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps


def _require_local() -> None:
    if server_mode() != "local":
        raise _api_error(403, "论文精读仅在本机模式下可用", "forbidden")


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册精读接口；此时存储尚未打开，仅创建调度器。"""
    service = InsightService(deps)
    app.state.insight_service = service

    @app.get("/api/insights")
    async def get_insights(request: Request) -> InsightIndex:
        """列出全部精读的结论与进度，只读且不触发模型。"""
        _require_local()
        return service.index(deps.auth(request).tenant)

    @app.post("/api/insights")
    async def post_insights(
        request: Request, body: InsightBatchRequest
    ) -> InsightIndex:
        """批量精读、重写或停止；补写时已写完的不重复。"""
        _require_local()
        for task_id in body.tasks:
            # 已删除或还没有原文 PDF 的跳过，不影响其余各篇。
            with suppress(HTTPException, _ApiError):
                row = deps.get_task(request, task_id)
                if body.action == "stop":
                    service.stop(row, "reading")
                else:
                    service.analyze(row, fresh=body.action == "refresh")
        return service.index(deps.auth(request).tenant)

    @app.get("/api/task/{task_id}/insight")
    async def get_insight(request: Request, task_id: str) -> InsightState:
        """查询一篇的精读与追问，只读且不触发模型。"""
        _require_local()
        return service.state(deps.get_task(request, task_id))

    @app.post("/api/task/{task_id}/insight")
    async def post_insight(
        request: Request, task_id: str, body: InsightRequest
    ) -> InsightState:
        """撰写、重写、追问或停止；后台执行并立即返回最新状态。"""
        _require_local()
        row = deps.get_task(request, task_id)
        if body.action == "ask":
            service.ask(row, body.question)
        elif body.action == "stop":
            service.stop(row, "reading")
        elif body.action == "stop_answer":
            service.stop(row, "answer")
        else:
            service.analyze(row, fresh=body.action == "refresh")
        return service.state(row)


async def aclose(app: FastAPI) -> None:
    """停止全部后台作业；宿主须在 ``store.close()`` 之前 await 本函数。"""
    service: InsightService | None = getattr(app.state, "insight_service", None)
    if service is not None:
        await service.close()
