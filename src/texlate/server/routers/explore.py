"""今日刊、兴趣画像与论文反馈接口。"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING

from fastapi import Request  # noqa: TC002 -- FastAPI 注册端点时需要

from texlate.server.explore.cache import Cache
from texlate.server.explore.charts import Charts
from texlate.server.explore.papers import PaperService
from texlate.server.explore.profile import edit, profile_of
from texlate.server.explore.sources import Sources, install
from texlate.server.explore.storage import ExploreStore
from texlate.server.explore.today import TodayService
from texlate.server.http import _api_error
from texlate.server.schemas.explore import (  # noqa: TC001 -- FastAPI 注册端点时需要
    FeedbackRequest,
    PaperDetail,
    Profile,
    ProfileAction,
    SavedPapers,
    TodayAction,
    TodayState,
)
from texlate.server.settings import server_mode

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps


def require_local(deps: AppDeps, request: Request) -> str:
    """探索依赖本机论文库与本机助手，多租户部署不开放；返回租户。"""
    if server_mode() != "local":
        raise _api_error(403, "探索功能仅在本机模式下可用", "forbidden")
    return deps.auth(request).tenant


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册今日刊、画像、反馈与论文速览，并装配全部探索功能共用的库外来源。"""
    sources = Sources(
        Cache(deps.root / "explore" / "cache.sqlite"),
        ratelimit=deps.runner.source_cache().root / "ratelimit.json",
        fetcher=deps.runner.fetcher,
    )
    install(sources)
    app.state.explore_sources = sources
    app.state.explore_charts = Charts(deps, sources)
    today = TodayService(deps, sources)
    papers = PaperService(deps, sources, today.shown)
    app.state.explore_today, app.state.explore_papers = today, papers
    _today(app, deps, today)
    _profile(app, deps)
    _papers(app, deps, papers)


def _today(app: FastAPI, deps: AppDeps, service: TodayService) -> None:
    @app.get("/api/explore/today")
    async def explore_today(request: Request, date: str = "") -> TodayState:
        """读取某天的今日刊，缺省为最近一期；今天的还没排时在后台排好。"""
        return await service.read(require_local(deps, request), date)

    @app.post("/api/explore/today")
    async def explore_build(request: Request, body: TodayAction) -> TodayState:
        """重新编排今天的一期，或者允许、停止助手每天撰写；立即返回当前状态。"""
        tenant = require_local(deps, request)
        chosen = {"explore_daily": body.consent, "explore_agent": body.agent}
        if updates := {name: x for name, x in chosen.items() if x is not None}:
            await asyncio.to_thread(deps.settings_store.save, updates)
        if body.consent is False:
            return await service.read(tenant)
        if body.mode == "local":
            return await service.rebuild(tenant)
        if not deps.settings_store.load()["explore_daily"]:
            raise _api_error(409, "还没有允许助手撰写今日刊", "conflict")
        return await service.write(tenant, again=body.consent is None)


def _profile(app: FastAPI, deps: AppDeps) -> None:
    documents = ExploreStore(deps.root)

    @app.get("/api/explore/profile")
    async def explore_profile(request: Request) -> Profile:
        """读取兴趣画像。"""
        return profile_of(await deps.corpus.load(require_local(deps, request)))

    @app.post("/api/explore/profile")
    async def explore_profile_edit(request: Request, body: ProfileAction) -> Profile:
        """编辑或重建兴趣画像。"""
        corpus = await deps.corpus.load(require_local(deps, request))
        if body.action == "rebuild":
            raise _api_error(503, "助手归纳方向尚未就绪", "not_ready")
        if not edit(corpus, body):
            raise _api_error(404, "没有找到这个方向", "not_found")
        documents.write("profile", corpus.profile)
        return profile_of(corpus)


def _papers(app: FastAPI, deps: AppDeps, service: PaperService) -> None:
    @app.post("/api/explore/feedback")
    async def explore_feedback(request: Request, body: FeedbackRequest) -> SavedPapers:
        """记录反馈并返回最新的稍后读列表。"""
        keys = [*([body.key] if body.key else []), *body.keys]
        return await service.react(require_local(deps, request), keys, body.signal)

    @app.get("/api/explore/saved")
    async def explore_saved(request: Request) -> SavedPapers:
        """稍后读列表。"""
        return await service.saved(require_local(deps, request))

    @app.get("/api/explore/paper/{key:path}")
    async def explore_paper(request: Request, key: str) -> PaperDetail:
        """论文速览，``key`` 为 ``task:`` 或 ``arxiv:`` 开头的论文键，库外的也可以。"""
        return await service.detail(require_local(deps, request), key)


async def aclose(app: FastAPI) -> None:
    """停止后台编排、取资料与补全；须在 ``store.close()`` 之前调用。"""
    services: list[TodayService | PaperService | Charts | None] = [
        getattr(app.state, "explore_today", None),
        getattr(app.state, "explore_papers", None),
        getattr(app.state, "explore_charts", None),
    ]
    for service in services:
        if service is not None:
            await service.close()
    sources: Sources | None = getattr(app.state, "explore_sources", None)
    if sources is not None:
        await sources.close()
