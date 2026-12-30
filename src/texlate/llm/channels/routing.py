"""渠道路由选择、三级凭据解析与进程内两级冷却熔断器。"""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from texlate.core.config import env_raw
from texlate.llm.channels.schema import (
    KEYLESS,
    ChannelRecord,
    ModelEntry,
    RouteConfig,
    local_model_name,
    wire_model,
)
from texlate.llm.channels.validate import on_own_network
from texlate.llm.gateway.client import (
    AuthError,
    BillingError,
    ChatError,
    ContentFilterError,
    EmptyContentError,
    EndpointNotFoundError,
    LengthTruncatedError,
    RetryableHTTPError,
    env_key_for_url,
)
from texlate.llm.protocol.adapters import adapter_for

if TYPE_CHECKING:
    from collections.abc import Sequence

_COOLDOWN_AUTH_S: Final = 300.0
_COOLDOWN_MODEL_S: Final = 600.0
_COOLDOWN_RETRYABLE_S: Final = 60.0


@dataclass(frozen=True, slots=True)
class RoutedChannel:
    """路由决议结果：选中的渠道记录、模型条目、已解析凭据与线上模型名。"""

    channel: ChannelRecord
    entry: ModelEntry
    api_key: str
    key_source: str
    wire_model: str


class Cooldowns:
    """``(channel_id, wire_model)`` 与 ``channel_id`` 两级线程安全冷却表。"""

    def __init__(self) -> None:
        """初始化空冷却表与互斥锁。"""
        self._until: dict[tuple[str, str], float] = {}
        self._lock = threading.Lock()

    def mark(self, channel_id: str, wire: str, ttl: float) -> None:
        """标记冷却：``wire=""`` 为渠道级冷却，非空为模型级冷却。"""
        if not channel_id or ttl <= 0:
            return
        now = time.monotonic()
        with self._lock:
            self._sweep_locked(now)
            self._until[(channel_id, wire)] = now + ttl

    def is_cooled(self, channel_id: str, wire: str) -> bool:
        """渠道级或指定模型级任一处于冷却期时返回 ``True``。"""
        now = time.monotonic()
        with self._lock:
            ch_until = self._until.get((channel_id, ""), 0.0)
            m_until = self._until.get((channel_id, wire), 0.0)
        return ch_until > now or m_until > now

    def lift(self, channel_id: str, wire: str | None = None) -> None:
        """立即解除冷却：给出 ``wire`` 时解除渠道级与这个模型的，否则整条渠道都解除。"""
        with self._lock:
            for key in list(self._until):
                if key[0] == channel_id and (wire is None or key[1] in ("", wire)):
                    del self._until[key]

    def clear(self) -> None:
        """清空全部冷却记录。"""
        with self._lock:
            self._until.clear()

    def cooled_channel_ids(self, channels: Sequence[ChannelRecord]) -> list[str]:
        """返回处于渠道级冷却中的渠道 id 列表（保持原有顺序）。"""
        return [c.id for c in channels if self.is_cooled(c.id, "")]

    def mark_error(self, channel_id: str, wire: str, e: ChatError) -> float:
        """按错误类型记录冷却并返回 TTL（内容过滤/截断/空响应不冷却，防误熔断健康模型）。"""
        if not channel_id:
            return 0.0
        if isinstance(e, (AuthError, BillingError)):
            ttl, scope_wire = _COOLDOWN_AUTH_S, ""
        elif isinstance(e, RetryableHTTPError) and e.status < 0:
            ttl, scope_wire = _COOLDOWN_RETRYABLE_S, ""
        elif isinstance(
            e, (ContentFilterError, LengthTruncatedError, EmptyContentError)
        ):
            return 0.0
        elif isinstance(e, EndpointNotFoundError):
            ttl, scope_wire = _COOLDOWN_MODEL_S, wire
        elif e.retryable:
            ttl, scope_wire = _COOLDOWN_RETRYABLE_S, wire
        else:
            ttl, scope_wire = _COOLDOWN_MODEL_S, wire
        self.mark(channel_id, scope_wire, ttl)
        return ttl

    def _sweep_locked(self, now: float) -> None:
        dead = [k for k, until in self._until.items() if until <= now]
        for k in dead:
            del self._until[k]

    def _sweep(self) -> None:
        with self._lock:
            self._sweep_locked(time.monotonic())


cooldowns = Cooldowns()


def credential_for(channel: ChannelRecord) -> tuple[str, str]:
    """按内联 key > ``key_env`` > 服务商默认 env 解析凭据，返回 ``(api_key, source)``。

    都没有而这个服务又不看密钥时，给一个占位的值，来源记作 ``keyless``。
    """
    if channel.api_key:
        return channel.api_key, "channel"
    if channel.key_env:
        key = env_raw(channel.key_env)
        if key:
            return key, f"env:{channel.key_env}"
    key = env_key_for_url(channel.base_url)
    if key:
        return key, "provider_env"
    return (KEYLESS, "keyless") if _takes_no_key(channel) else ("", "none")


def _takes_no_key(channel: ChannelRecord) -> bool:
    """空着密钥试过的看结果；还没试过时，本机与内网的服务多半不看，内建网关要看。"""
    tried = channel.last_probe
    if tried is not None and not tried.key_fp:
        verdicts = {result.verdict for result in tried.models.values()}
        if "usable" in verdicts:
            return True
        if "auth_failed" in {tried.stage1.verdict, *verdicts}:
            return False
    return (
        channel.preset != "gateway"
        and not channel.key_env
        and on_own_network(channel.base_url)
    )


def _routed_bundle(ch: ChannelRecord, entry: ModelEntry) -> RoutedChannel:
    """组装 ``select_route`` 返回的强类型路由结果。"""
    key, src = credential_for(ch)
    return RoutedChannel(
        channel=ch.model_copy(deep=True),
        entry=entry.model_copy(deep=True),
        api_key=key,
        key_source=src,
        wire_model=wire_model(entry),
    )


def select_exact_route(
    channels: Sequence[ChannelRecord], channel_id: str, model: str
) -> RoutedChannel | None:
    """显式任务只接受指定渠道的启用线上模型，不按别名、优先级或冷却状态切换。"""
    for ch in channels:
        if ch.enabled and ch.id == channel_id and ch.id != "auto":
            for entry in ch.models:
                if entry.enabled and wire_model(entry) == model:
                    return _routed_bundle(ch, entry)
    return None


def select_route(
    channels: Sequence[ChannelRecord],
    route: RouteConfig,
    *,
    active_cooldowns: Cooldowns | None = None,
) -> RoutedChannel | None:
    """按优先级与冷却状态选择渠道与模型；无可用候选时返回 ``None``。

    没有指定渠道时先跳过没有密钥的，全都没有时照旧取第一个，由任务提示缺密钥。本机 Agent
    只在路由点名它时才选，指定的模型不可用也不换成同一渠道的另一个命令行工具。
    """
    cd = active_cooldowns if active_cooldowns is not None else cooldowns
    candidates = [
        c
        for c in channels
        if c.enabled
        and (
            c.preset != "local-agent"
            if route.channel_id == "auto"
            else c.id == route.channel_id
        )
    ]
    candidates.sort(key=lambda c: -c.priority)
    candidates = [c for c in candidates if credential_for(c)[0]] or candidates
    want = route.model

    for ch in candidates:
        if cd.is_cooled(ch.id, ""):
            continue
        entry = next(
            (
                e
                for e in ch.models
                if e.enabled
                and want
                and (local_model_name(e) == want or wire_model(e) == want)
            ),
            None,
        )
        if entry is None or cd.is_cooled(ch.id, wire_model(entry)):
            continue
        return _routed_bundle(ch, entry)

    # 指定单段本地模型后，即使渠道冷却也不把它的请求改发其他模型。
    if not adapter_for(want).supports_system:
        return None

    for ch in candidates:
        if cd.is_cooled(ch.id, ""):
            continue
        if ch.preset == "local-agent" and want:
            continue
        entry = (
            next((e for e in ch.models if e.enabled), None)
            if ch.models
            else (ModelEntry(model=want) if want else None)
        )
        if entry is None or cd.is_cooled(ch.id, wire_model(entry)):
            continue
        return _routed_bundle(ch, entry)
    return None
