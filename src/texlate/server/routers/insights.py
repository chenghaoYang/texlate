"""单篇精读接口：查询、撰写、追问与停止。后台执行，前端轮询。"""

from __future__ import annotations

from http import HTTPStatus
from typing import TYPE_CHECKING, Any

from fastapi import HTTPException, Request

from texlate.server.http import _api_error, _ApiError
from texlate.server.insight_service import InsightService
from texlate.server.schemas.insight import (
    InsightBatchRequest,  # noqa: TC001 -- FastAPI 注册端点时需要
    InsightIndex,  # noqa: TC001 -- FastAPI 注册端点时需要
    InsightRequest,  # noqa: TC001 -- FastAPI 注册端点时需要
    InsightState,  # noqa: TC001 -- FastAPI 注册端点时需要
)
from texlate.server.settings import server_mode

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps


def _require_local() -> None:
    if server_mode() != "local":
        raise _api_error(403, "论文精读仅在本机模式下可用", "forbidden")


def _act(
    service: InsightService,
    row: dict[str, Any],
    action: str,
    question: str = "",
    finished_at: float | None = None,
) -> None:
    """对一篇论文做一件事。"""
    if action == "ask":
        service.ask(row, question)
    elif action == "restore":
        service.restore(row, finished_at)
    elif action == "stop":
        service.stop(row, "reading")
    elif action == "stop_answer":
        service.stop(row, "answer")
    else:
        service.analyze(row, fresh=action == "refresh")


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
            try:
                _act(service, deps.get_task(request, task_id), body.action)
            except HTTPException:
                continue  # 已经删除
            except _ApiError as exc:
                # 只有这一篇不行的跳过；磁盘满了则哪篇都写不了，要说清楚。
                if exc.status == HTTPStatus.INSUFFICIENT_STORAGE:
                    raise
        return service.index(deps.auth(request).tenant)

    @app.get("/api/task/{task_id}/insight")
    async def get_insight(request: Request, task_id: str) -> InsightState:
        """查询一篇的精读与追问，只读且不触发模型。"""
        _require_local()
        row = deps.get_task(request, task_id)
        await service.follow(row)
        return service.state(row)

    @app.post("/api/task/{task_id}/insight")
    async def post_insight(
        request: Request, task_id: str, body: InsightRequest
    ) -> InsightState:
        """撰写、重写、换回上一份、追问或停止；后台执行并立即返回最新状态。"""
        _require_local()
        row = deps.get_task(request, task_id)
        await service.follow(row)
        _act(service, row, body.action, body.question, body.finished_at)
        return service.state(row)


async def aclose(app: FastAPI) -> None:
    """停止全部后台作业；宿主须在 ``store.close()`` 之前 await 本函数。"""
    service: InsightService | None = getattr(app.state, "insight_service", None)
    if service is not None:
        await service.close()
