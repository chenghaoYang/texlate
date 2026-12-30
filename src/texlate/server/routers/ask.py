"""研究提问接口。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Annotated

from fastapi import Query, Request

from texlate.server.explore.ask_service import AskService
from texlate.server.routers.explore import require_local
from texlate.server.schemas.explore import (
    SCOPE_LIMIT,
    AskIdeas,
    AskList,
    AskRequest,
    AskThread,
)

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册提问、轮询、停止、接着写、删除与恢复。"""
    service = AskService(deps, lambda: app.state.explore_sources)
    app.state.ask_service = service

    @app.get("/api/explore/asks")
    async def explore_asks(request: Request) -> AskList:
        """全部对话与提问建议。"""
        return await service.threads(require_local(deps, request))

    @app.post("/api/explore/asks")
    async def explore_ask(request: Request, body: AskRequest) -> AskThread:
        """发起提问或追问，后台回答并立即返回对话；重问停下或失败的同一问时就地重答。"""
        return await service.ask(require_local(deps, request), body)

    @app.get("/api/explore/asks/suggestions")
    async def explore_ask_ideas(
        request: Request,
        scope: Annotated[list[str] | None, Query(max_length=SCOPE_LIMIT)] = None,
    ) -> AskIdeas:
        """围着选中的几篇能问什么；``scope`` 的写法同提问时，不给就是全库的建议。"""
        return await service.ideas(require_local(deps, request), scope or [])

    @app.get("/api/explore/asks/{thread_id}")
    async def explore_ask_get(request: Request, thread_id: str) -> AskThread:
        """读取对话，回答进行中时供前端轮询。"""
        return await service.thread(require_local(deps, request), thread_id)

    @app.post("/api/explore/asks/{thread_id}/stop")
    async def explore_ask_stop(request: Request, thread_id: str) -> AskThread:
        """停止正在进行的回答，已收到的内容保留。"""
        return await service.stop(require_local(deps, request), thread_id)

    @app.post("/api/explore/asks/{thread_id}/resume")
    async def explore_ask_resume(request: Request, thread_id: str) -> AskThread:
        """接着写停下或失败的最后一轮，不重读论文，也不改已有的块。"""
        return await service.resume(require_local(deps, request), thread_id)

    @app.delete("/api/explore/asks/{thread_id}")
    async def explore_ask_delete(request: Request, thread_id: str) -> AskList:
        """删除一段对话，返回剩余列表；一个月内可以恢复。"""
        return await service.delete(require_local(deps, request), thread_id)

    @app.post("/api/explore/asks/{thread_id}/restore")
    async def explore_ask_restore(request: Request, thread_id: str) -> AskList:
        """恢复删除的对话，返回新的列表。"""
        return await service.restore(require_local(deps, request), thread_id)


async def aclose(app: FastAPI) -> None:
    """停止进行中的回答；须在 ``store.close()`` 之前调用。"""
    service: AskService | None = getattr(app.state, "ask_service", None)
    if service is not None:
        await service.close()
