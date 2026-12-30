"""研究星图接口。"""

from __future__ import annotations

from typing import TYPE_CHECKING

from fastapi import Request  # noqa: TC002 -- FastAPI 注册端点时需要

from texlate.server.explore.atlas_service import AtlasService
from texlate.server.routers.explore import require_local
from texlate.server.schemas.explore import (  # noqa: TC001 -- FastAPI 注册端点时需要
    AtlasAction,
    AtlasState,
)

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册星图读取与更新。"""
    service = AtlasService(deps)
    app.state.atlas_service = service

    @app.get("/api/explore/atlas")
    async def explore_atlas(request: Request) -> AtlasState:
        """读取星图；论文库有变化时顺带更新。"""
        return await service.state(require_local(deps, request))

    @app.post("/api/explore/atlas")
    async def explore_atlas_edit(request: Request, body: AtlasAction) -> AtlasState:
        """重算布局，或让本机助手写标注；标注在后台进行，写好以后读取时就有。"""
        tenant = require_local(deps, request)
        if body.action == "annotate":
            return await service.annotate(tenant)
        return await service.refresh(tenant)


async def aclose(app: FastAPI) -> None:
    """停止后台作业；须在 ``store.close()`` 之前调用。"""
    service: AtlasService | None = getattr(app.state, "atlas_service", None)
    if service is not None:
        await service.close()
