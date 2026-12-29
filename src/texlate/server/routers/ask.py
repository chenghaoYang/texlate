"""研究提问接口。"""

from __future__ import annotations

from typing import TYPE_CHECKING

from fastapi import Request  # noqa: TC002

from texlate.server.http import _api_error
from texlate.server.routers.explore import require_local
from texlate.server.schemas.explore import AskList, AskRequest, AskThread

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册提问、轮询、停止与删除。"""

    @app.get("/api/explore/asks")
    async def explore_asks(request: Request) -> AskList:
        """全部对话与提问建议。"""
        require_local(deps, request)
        return AskList(threads=[], suggestions=[])

    @app.post("/api/explore/asks")
    async def explore_ask(request: Request, body: AskRequest) -> AskThread:
        """发起提问或追问，后台回答并立即返回对话。"""
        require_local(deps, request)
        del body
        raise _api_error(503, "提问尚未就绪", "not_ready")

    @app.get("/api/explore/asks/{thread_id}")
    async def explore_ask_get(request: Request, thread_id: str) -> AskThread:
        """读取对话，回答进行中时供前端轮询。"""
        require_local(deps, request)
        raise _api_error(404, f"没有找到对话 {thread_id}", "not_found")

    @app.post("/api/explore/asks/{thread_id}/stop")
    async def explore_ask_stop(request: Request, thread_id: str) -> AskThread:
        """停止正在进行的回答，已收到的内容保留。"""
        require_local(deps, request)
        raise _api_error(404, f"没有找到对话 {thread_id}", "not_found")

    @app.delete("/api/explore/asks/{thread_id}")
    async def explore_ask_delete(request: Request, thread_id: str) -> AskList:
        """删除一段对话，返回剩余列表。"""
        require_local(deps, request)
        raise _api_error(404, f"没有找到对话 {thread_id}", "not_found")


async def aclose(app: FastAPI) -> None:
    """停止进行中的回答；须在 ``store.close()`` 之前调用。"""
    del app
