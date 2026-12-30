"""``/api/channels*`` 强类型 FastAPI 路由：渠道配置读写、路由选择、预设与两阶段探针。"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Annotated, Any

from fastapi import APIRouter, Body, Depends, Request

from texlate.core.config import env_raw
from texlate.llm import channels as channels_pkg
from texlate.llm.channels import (
    CHANNEL_PRESETS,
    ChannelPresetItem,
    ChannelPresetsResponse,
    ChannelProbeByIdRequest,
    ChannelProbeRequest,
    ChannelsPutRequest,
    ChannelsViewResponse,
    ModelEntry,
    ProbeReport,
    PublicChannel,
    RouteUpdateRequest,
    credential_for,
    local_model_name,
    probe_channel,
    wire_model,
)
from texlate.server.channel_runtime import ChannelRuntimeResponse, channel_runtime
from texlate.server.http import _api_error
from texlate.server.settings import server_mode

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.llm.channels import ChannelRecord
    from texlate.server.routers.deps import AppDeps


def _channels_gate() -> None:
    """Server 模式渠道面全关（channels.json/env 由部署方管理）。"""
    if server_mode() == "server":
        raise _api_error(
            403,
            "server 模式下渠道由部署方管理（channels.json/env），API 关闭",
            "forbidden",
        )


_GATE_DEP = Depends(_channels_gate)
_ROUTE_BODY_DEFAULT = Body(default_factory=RouteUpdateRequest)


def _view(deps: AppDeps, request: Request) -> ChannelsViewResponse:
    """组装 ``channels.json`` 脱敏公开视图、当前路由决议、渠道级冷却列表与能不能译。"""
    data = deps.channels_store.load()
    resolved = deps.channels_store.resolve_route()
    return ChannelsViewResponse(
        channels=[
            PublicChannel.from_record(c, needs_key=not credential_for(c)[0])
            for c in data.channels
        ],
        route=data.route,
        active_id=resolved.channel.id if resolved else "",
        active_model=resolved.wire_model if resolved else "",
        cooling=channels_pkg.cooldowns.cooled_channel_ids(data.channels),
        service=deps.service(request),
    )


async def _probe_by_id(deps: AppDeps, payload: ChannelProbeByIdRequest) -> ProbeReport:
    """按渠道 id 解析凭据与模型列表、执行两阶段探针并将报告写回 ``last_probe``。"""
    channels = deps.channels_store.load().channels
    c = next((x for x in channels if x.id == payload.id), None)
    if c is None:
        raise _api_error(404, f"渠道不存在：{payload.id}", "not_found")
    key, _src = credential_for(c)
    if payload.models is not None:
        by_local = {local_model_name(m): m for m in c.models}
        models = [by_local.get(n, ModelEntry(model=n)) for n in payload.models]
    else:
        models = list(c.models)
    report = await probe_channel(c.base_url, key, c.protocol, models)
    if not await asyncio.to_thread(
        deps.channels_store.record_probe, payload.id, report, expected=c
    ):
        raise _api_error(409, "测试期间它的设置改过了，请再试一次", "channel_changed")
    for entry in models:
        result = report.models.get(local_model_name(entry))
        if result is not None and result.verdict == "usable":
            channels_pkg.cooldowns.lift(c.id, wire_model(entry))
    return report


def _lift_changed(before: list[ChannelRecord], after: list[ChannelRecord]) -> None:
    """地址、凭据、模型或开关改过的渠道，之前的失败不再作数。"""

    def essence(channel: ChannelRecord) -> dict[str, Any]:
        return channel.model_dump(exclude={"name", "preset", "priority", "last_probe"})

    known = {c.id: essence(c) for c in before}
    for channel in after:
        if essence(channel) != known.get(channel.id):
            channels_pkg.cooldowns.lift(channel.id)


def register(app: FastAPI, deps: AppDeps) -> None:
    """挂载 ``/api/channels*`` 强类型路由。"""
    router = APIRouter(
        prefix="/api/channels",
        tags=["channels"],
        dependencies=[_GATE_DEP],
    )

    @router.get("", response_model=ChannelsViewResponse)
    async def channels_get(request: Request) -> ChannelsViewResponse:
        """获取脱敏渠道列表、期望路由、当前生效决议与冷却中的渠道 id。"""
        return _view(deps, request)

    @router.get("/runtime", response_model=ChannelRuntimeResponse)
    async def channels_runtime() -> ChannelRuntimeResponse:
        """按渠道与上游模型读取近期本机翻译任务结果。"""
        return channel_runtime(deps.store, deps.channels_store.load().channels)

    @router.put(
        "",
        response_model=ChannelsViewResponse,
    )
    async def channels_put(
        request: Request, payload: ChannelsPutRequest
    ) -> ChannelsViewResponse:
        """整表替换写渠道配置（``ChannelStore.save`` 归一化与凭据保留语义）。"""
        before = deps.channels_store.load().channels
        try:
            saved = await asyncio.to_thread(
                deps.channels_store.save,
                payload.channels,
                payload.route,
            )
        except (TypeError, ValueError) as e:
            raise _api_error(400, str(e), "invalid_request") from e
        _lift_changed(before, saved.channels)
        return _view(deps, request)

    @router.post(
        "/route",
        response_model=ChannelsViewResponse,
    )
    async def channels_route(
        request: Request,
        payload: Annotated[RouteUpdateRequest, _ROUTE_BODY_DEFAULT],
    ) -> ChannelsViewResponse:
        """更新路由选择（``channel_id`` + ``model``），渠道本体与凭据保持不动。"""
        try:
            await asyncio.to_thread(deps.channels_store.update_route, payload)
        except (TypeError, ValueError) as e:
            raise _api_error(400, str(e), "invalid_request") from e
        return _view(deps, request)

    @router.get("/presets", response_model=ChannelPresetsResponse)
    async def channels_presets() -> ChannelPresetsResponse:
        """返回服务商预设目录及对应 env 凭据是否已配置状态。"""
        return ChannelPresetsResponse(
            presets=[
                ChannelPresetItem(
                    id=str(p["id"]),
                    name=str(p["name"]),
                    protocol=str(p["protocol"]),
                    base_url=str(p["base_url"]),
                    models=list(p["models"]),
                    key_env=str(p["key_env"]),
                    has_env_key=bool(env_raw(str(p.get("key_env") or ""))),
                )
                for p in CHANNEL_PRESETS
            ]
        )

    @router.post(
        "/probe",
        response_model=ProbeReport,
    )
    async def channels_probe(payload: ChannelProbeRequest) -> ProbeReport:
        """两段行为探针：按渠道 id 探（含回钉 ``last_probe``）或裸端点显式 key 直探。"""
        if isinstance(payload, ChannelProbeByIdRequest):
            return await _probe_by_id(deps, payload)
        return await probe_channel(
            payload.base_url,
            payload.api_key,
            payload.protocol,
            list(payload.models),
        )

    app.include_router(router)
