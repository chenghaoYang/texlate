"""研究星图接口。"""

from __future__ import annotations

from typing import TYPE_CHECKING

from fastapi import Request  # noqa: TC002

from texlate.server.http import _api_error
from texlate.server.routers.explore import require_local
from texlate.server.schemas.explore import AtlasAction, AtlasState, Job

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册星图读取与更新。"""

    @app.get("/api/explore/atlas")
    async def explore_atlas(request: Request) -> AtlasState:
        """读取星图。"""
        require_local(deps, request)
        return AtlasState(atlas=None, job=Job())

    @app.post("/api/explore/atlas")
    async def explore_atlas_edit(request: Request, body: AtlasAction) -> AtlasState:
        """重算布局，或让本机助手命名星群。"""
        require_local(deps, request)
        del body
        raise _api_error(503, "星图尚未就绪", "not_ready")


async def aclose(app: FastAPI) -> None:
    """停止后台作业；须在 ``store.close()`` 之前调用。"""
    del app
