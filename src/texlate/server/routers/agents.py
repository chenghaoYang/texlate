"""试一下本机助手能不能用。只在本机模式开放。

装了不等于能用，有没有登录、还有没有额度，要真的问一句才知道。问一句会用掉一点额度，
所以只在用户要求时才问；结果连同时间存进数据目录，下次打开设置还能看到。
"""

from __future__ import annotations

import time
from typing import TYPE_CHECKING

from fastapi import Request  # noqa: TC002 -- FastAPI 注册端点时需要

from texlate.server.explore.storage import ExploreStore
from texlate.server.local_agents import AgentError, run_agent
from texlate.server.routers.explore import require_local
from texlate.server.schemas.agents import AgentTrial, AgentTrials
from texlate.server.schemas.common import (  # noqa: TC001 -- FastAPI 注册端点时需要
    AgentName,
)

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps

_HELLO = "只回复一个字：好"
_LIMIT_S = 60
_NAME = "agents"


def register(app: FastAPI, deps: AppDeps) -> None:
    """挂载助手端点。"""
    store = ExploreStore(deps.root)

    def kept() -> AgentTrials:
        return store.read(AgentTrials, _NAME) or AgentTrials(trials={})

    @app.get("/api/agents/trials")
    async def agents_trials(request: Request) -> AgentTrials:
        """各个助手最近一次的结果；不会去问它们。"""
        require_local(deps, request)
        return kept()

    @app.post("/api/agents/{name}/trial")
    async def agents_try(request: Request, name: AgentName) -> AgentTrial:
        """问一句极短的话，记下能不能用、花了几秒。"""
        require_local(deps, request)
        began, error = time.monotonic(), ""
        try:
            await run_agent(_HELLO, agent=name, effort="low", limit=_LIMIT_S)
        except AgentError as exc:
            error = str(exc)
        seconds = round(time.monotonic() - began, 1)
        trial = AgentTrial(at=time.time(), seconds=seconds, error=error)
        store.write(_NAME, AgentTrials(trials=kept().trials | {name: trial}))
        return trial
