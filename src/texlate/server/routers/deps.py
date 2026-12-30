"""``AppDeps``：``create_app`` 装配产物 → 路由叶的依赖注入面。

原 ``create_app`` 内的请求级共享闭包（auth 三级决议 / tenant 隔离取行 /
配额闸 / dedup-建行 - 入队阶梯）收为方法——叶子 ``register(app, deps)``
拿到的同一个实例即当时的装配快照（store/runner/settings_store/salt 皆
同一对象，行为与原闭包捕获逐字等价）。
"""

from __future__ import annotations

import asyncio
import json
import shutil
import sqlite3
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from fastapi import HTTPException, Request

from texlate import channels as channels_pkg
from texlate.arxiv.fetch import normalize_arxiv_id
from texlate.channels.validate import validate_model
from texlate.core.config import ENV_TRANSLATOR, env_str
from texlate.server.auth import (
    AuthContext,
    env_base_url,
    env_model,
    pinned_auth,
    resolve_auth,
    routed_auth,
)
from texlate.server.explore.corpus import CorpusLoader
from texlate.server.http import _api_error, _options_json_checked
from texlate.server.library_entry import EntryLoader
from texlate.server.paper_insight import Edition
from texlate.server.runner import Secrets, artifact_urls
from texlate.server.schemas.common import TARGET_LANGS
from texlate.server.settings import server_mode
from texlate.server.store import (
    TransitionError,
    new_task_id,
    row_json,
    valid_task_id,
)
from texlate.xlat.client import AuthError

if TYPE_CHECKING:
    from collections.abc import Mapping
    from pathlib import Path

    from texlate.channels import ChannelStore, Service
    from texlate.server.events import EventBus
    from texlate.server.runner import TaskRunner
    from texlate.server.settings import SettingsStore
    from texlate.server.store import Store

#: per-IP 配额兜底桶表界（``check_quota``）——distinct peer 数有界防洪泛，
#: LRU 头出。4096 个 IPv6 字面量键 ≈ 数百 KB，量级无害。
_IP_QUOTA_MAX_PEERS = 4096


def _service(auth: AuthContext, model: str) -> dict[str, Any]:
    """任务配置里记下的服务；``default_model`` 是当时的缺省模型，见 ``_named``。"""
    service = {
        "base_url": auth.base_url,
        "model": model,
        "default_model": auth.model,
    }
    if auth.pinned is not None:
        service |= {"channel_id": auth.channel_id, "dialect": auth.dialect}
    return service


def _named(row: Mapping[str, Any]) -> bool:
    """任务的模型是不是点名要的；不是的话，它只是建任务时的缺省。"""
    return row["model"] != row_json(row, "config_json").get(
        "default_model", row["model"]
    )


@dataclass(slots=True)
class AppDeps:
    """路由叶共享的装配依赖。

    ``ip_quota``：per-IP 配额兜底桶（进程内累计，peer → ``[tasks, bytes]``）
    ——tenant=sha256(key) 换 key 即新桶，本桶按网络对端记账封轮转。
    """

    root: Path
    store: Store
    bus: EventBus
    runner: TaskRunner
    settings_store: SettingsStore
    channels_store: ChannelStore
    salt: str
    spool_dir: Path
    babeldoc: str | None
    ip_quota: OrderedDict[str, list[int]] = field(default_factory=OrderedDict)
    #: 每篇解析好的目录与参考文献，论文库与下面的语料共用一份
    entries: EntryLoader = field(init=False)
    #: 今日、画像、星图、提问与精读共用的论文库语料
    corpus: CorpusLoader = field(init=False)

    def __post_init__(self) -> None:
        """读取器要用到存储与设置，装配好以后再建。"""
        self.entries = EntryLoader(self)
        self.corpus = CorpusLoader(self)

    def auth(self, request: Request) -> AuthContext:
        """BYOK 逐项决议（§4.1）：key 走 header > 渠道 key_env > provider env，其余 header > env > 缺省；非法 header 值 → 400。

        头面直传 ``request.headers``——查名按 ``BYOK_FIELDS`` 单源，本层
        不再枚举 ``X-Texlate-*`` 字面量。每请求缓存到 ``request.state``：
        一次请求内 header 与 settings 快照都不变，而 ``load()`` 每次都
        读盘解析——translate 单链决议 3+ 次（model 回落/cache_key/
        create_and_enqueue），缓存只读一次。失败不缓存（重试同路径重炸 400）。

        渠道路由介入条件：local 形态 + 非 header 源 + env 未显式指
        端点/模型（env 是逃生舱，显式给了就压过渠道路由）——命中时整体
        替换决议结果（渠道 base_url/protocol/线名 + 渠道凭据阶梯）。
        """
        cached = getattr(request.state, "auth_ctx", None)
        if isinstance(cached, AuthContext):
            return cached
        settings = self.settings_store.load()
        try:
            auth = resolve_auth(
                settings,
                headers=request.headers,
                mode=server_mode(),
                salt=self.salt,
                key_env_lookup=self.channels_store.key_env_for,
            )
        except ValueError as e:
            raise _api_error(400, str(e), "invalid_request") from e
        if auth.source != "header" and self._by_channel():
            routed = self.channels_store.resolve_route()
            if routed is not None:
                auth = routed_auth(
                    routed,
                    settings=auth.settings,
                    mode=server_mode(),
                    salt=self.salt,
                )
        request.state.auth_ctx = auth
        return auth

    def get_task(self, request: Request, task_id: str) -> dict[str, Any]:
        """Id 形态 + 存在 + tenant 隔离三检；不过 → 404。"""
        row = self.store.get(task_id) if valid_task_id(task_id) else None
        if row is None or row["tenant"] != self.auth(request).tenant:
            raise HTTPException(404, "task not found")
        return row

    def secrets_for(self, request: Request, row: dict[str, Any]) -> Secrets:
        """重决议凭证 → 内存 ``Secrets``（retry/enqueue 用）。"""
        try:
            pinned = self.runner.pinned_secrets(row, headers=request.headers)
        except ValueError as e:
            raise _api_error(400, str(e), "invalid_request") from e
        except AuthError as e:
            raise _api_error(401, str(e), "auth_required") from e
        if pinned is not None:
            return pinned
        return Secrets.from_auth(self.auth(request), model=str(row["model"]))

    @staticmethod
    def _by_channel() -> bool:
        """用不用设置里的渠道：环境变量指定了端点或模型时以它为准，多人部署时各用各的。"""
        return server_mode() == "local" and not (env_base_url() or env_model())

    def _ready(self, auth: AuthContext) -> bool:
        """现在能不能译：有密钥，或者用不着密钥（模拟环境、注入的翻译器）。"""
        return (
            auth.source != "none"
            or env_str(ENV_TRANSLATOR) == "mock"
            or self.runner.has_translator_factory
        )

    def service(self, request: Request) -> Service:
        """现在提交一篇能不能译。

        ``resting`` 是渠道或模型刚出过错、正在歇着，密钥是好的，过几分钟就能用；
        ``missing`` 是还没有填密钥。
        """
        if self._ready(self.auth(request)):
            return "ready"
        if not self._by_channel():
            return "missing"
        rested = self.channels_store.resolve_route(
            active_cooldowns=channels_pkg.Cooldowns()
        )
        return "resting" if rested is not None and rested.api_key else "missing"

    def renew(self, request: Request, row: dict[str, Any]) -> dict[str, Any]:
        """停在等密钥的任务接着译之前，换上现在的服务；还是没有密钥时 401。

        没有密钥时建的任务从没跑过，模型和地址只是那时的缺省，新服务多半没有那个模型；
        点名要的模型不换。用一次性密钥建的要重新带上密钥，指定了渠道的仍用那个渠道。
        """
        auth = self.auth(request)
        if row["auth_source"] == "header":
            if auth.source != "header":
                raise _api_error(
                    401,
                    "这篇当时用的是一次性密钥，现在没有了。到翻译页重新提交就能接着译",
                    "auth_required",
                )
            return row
        config = row_json(row, "config_json")
        if "channel_id" in config:
            return row
        if not self._ready(auth):
            why = (
                "渠道刚才出过错，暂时停用，过几分钟再试"
                if self.service(request) == "resting"
                else "还没有可用的模型服务，先到设置里填好密钥"
            )
            raise _api_error(401, why, "auth_required")
        model = str(row["model"]) if _named(row) else auth.model
        options = row_json(row, "options_json")
        options["reasoning_effort"] = self.reasoning_effort_for(request, model)
        fields = {
            "model": model,
            "config_json": json.dumps(
                config | _service(auth, model), ensure_ascii=False
            ),
            "options_json": _options_json_checked(options),
        }
        if row["cache_key"]:
            fields["cache_key"] = self.runner.cache_key_of(
                {**row, **fields},
                Secrets.from_auth(auth, model=model),
                *normalize_arxiv_id(row["arxiv_id"]),
            )
        self.store.tasks.update_fields(row["id"], **fields)
        return {**row, **fields}

    def _waiting(
        self,
        auth: AuthContext,
        *,
        cache_key: str,
        kind: str,
        arxiv_id: str | None,
        target_lang: str,
    ) -> dict[str, Any] | None:
        """同一篇停在等密钥的那一条，重新提交时接着用它；共享包自带译文，不用等。"""
        if kind == "share":
            return None
        tasks = self.store.tasks
        same = tasks.find_needs_auth_by_cache_key(cache_key, tenant=auth.tenant)
        if same is not None or not self._ready(auth):
            return same
        # 缓存键里有模型：那时的缺省模型换过以后键就对不上了，只能按论文找
        never_run = tasks.never_run(
            tenant=auth.tenant, kind=kind, arxiv_id=arxiv_id, target_lang=target_lang
        )
        return next((row for row in never_run if not _named(row)), None)

    def requeue(self, row: dict[str, Any], *, force: bool = False) -> dict[str, Any]:
        """把任务放回队列；状态不允许，或同一篇正由另一次翻译处理时 409。

        抢到 queued 之前不做任何破坏清理。正在执行或待重译的任务与双发 retry 都在这里
        出局；已取消的陈旧排队项由 dispatcher 跳过。
        """
        tid = row["id"]
        if self.runner.has_blocking_job(tid):
            raise _api_error(
                409,
                f"task {tid} has an inflight job: wait or cancel first",
                "invalid_transition",
            )
        try:
            return self.store.transition(tid, "queued", message="重试入队", force=force)
        except TransitionError as e:
            raise _api_error(409, str(e), "invalid_transition") from e
        except sqlite3.IntegrityError as e:
            # 没译成之后又提交过一次；查重保证同一篇只有一个在译
            other = self.store.tasks.find_active_by_cache_key(row["cache_key"]) or {}
            raise _api_error(
                409,
                "这篇论文已经在另一次翻译里进行，等它结束或先停止它",
                "duplicate_active",
                task_id=other.get("id"),
            ) from e

    def reasoning_effort_for(self, request: Request, model: str) -> str:
        """渠道 + 模型名 → Responses reasoning effort；无渠道/条目 → 空串。"""
        auth = self.auth(request)
        secrets = Secrets.from_auth(auth, model=model)
        return self.runner.reasoning_effort_for(secrets)

    def resolve_model_lang(
        self, request: Request, model_raw: str, lang_raw: str, options: dict[str, Any]
    ) -> tuple[str, str]:
        """``model``/``target_lang`` 入参决议 + 校验 → ``(model, target_lang)``。

        空值回落 ``auth(request)`` 快照（``.model`` /
        ``settings["target_lang"]``）——一次 auth 决议同时供两侧回落；
        违例 → ``_ApiError(400, invalid_request)``。tasks/upload 两域
        共用此解析与校验逻辑。
        """
        try:
            if "channel_id" in options:
                auth = pinned_auth(
                    self.channels_store,
                    options["channel_id"],
                    model_raw,
                    headers=request.headers,
                    settings=self.settings_store.load(),
                )
                # 缓存键、配额与入队必须共用该请求的凭据快照。
                request.state.auth_ctx = auth
            else:
                auth = self.auth(request)
            model = validate_model(model_raw or auth.model)
        except ValueError as e:
            raise _api_error(400, str(e), "invalid_request") from e
        target_lang = lang_raw or str(auth.settings["target_lang"])
        if target_lang not in TARGET_LANGS:
            raise _api_error(
                400, f"target_lang ∈ {sorted(TARGET_LANGS)}", "invalid_request"
            )
        return model, target_lang

    def task_dir(self, task_id: str) -> Path:
        """任务产物目录 ``root/tasks/<task_id>``——单源防各叶手拼漂移。"""
        return self.root / "tasks" / task_id

    def edition(self, row: Mapping[str, Any]) -> Edition:
        """任务表的一行当前发布的那一版。"""
        pdf = self.store.files.file_record(row["id"], "en_pdf") or {}
        folder, rev = self.task_dir(row["id"]), row["published_rev"] or 0
        return Edition(folder, rev, pdf.get("path"), pdf.get("sha256"))

    async def drop_task_dir(self, task_id: str) -> None:
        """任务目录 rmtree（``ignore_errors``）——GB 级产物树重 I/O 卸出 loop。"""
        await asyncio.to_thread(
            shutil.rmtree, self.task_dir(task_id), ignore_errors=True
        )

    def snapshot(self, task_id: str) -> dict[str, Any]:
        """§2.2 快照 + 产物 URL 映射——``store.snapshot`` 与 ``artifact_urls`` 的固定组合。"""
        return self.store.snapshot(
            task_id, artifacts=artifact_urls(self.store, task_id)
        )

    def check_quota(
        self, auth: AuthContext, incoming_bytes: int, peer: str = ""
    ) -> None:
        """租户配额校验（``settings.quota_max_*``，0 表示不限），超限时返回 429。

        任务数按 ``tasks`` 行全量计（含终态行）；字节按已登记产物
        ``files.bytes`` 合计 + 本次入队载荷。reuse/idempotent 命中不建行，
        在调用方此处之前就返回，不占配额。

        ``peer`` 非空时再叠加进程内 per-IP 兜底桶（同字节口径累计）：
        tenant=sha256(key) 的锅——换 key 即新桶，轮转 key 刷 upload 把
        tenant 配额打成筛子。IP 桶按对端地址记进程内累计，key 轮转不改
        对端事实。局限（记注释不瞒）：进程重启清零、NAT 后多用户共 IP
        会互占额度、local 形态全量请求共享回环桶（同机用户配额同桶，
        语义上可接受——local 本就是单机面）。
        """
        st = auth.settings  # 与 auth() 同一份请求快照——不再读一次盘
        q_tasks = int(st.get("quota_max_tasks") or 0)
        q_bytes = int(st.get("quota_max_bytes") or 0)
        if not (q_tasks or q_bytes):
            return
        usage = self.store.files.tenant_usage(auth.tenant)
        if q_tasks and usage["tasks"] >= q_tasks:
            raise _api_error(
                429, f"tenant 任务配额已用尽（{q_tasks}）", "quota_exceeded"
            )
        if q_bytes and usage["bytes"] + incoming_bytes > q_bytes:
            raise _api_error(
                429, f"tenant 字节配额超限（{q_bytes}B）", "quota_exceeded"
            )
        if not peer:
            return
        bucket = self.ip_quota.get(peer)
        if bucket is None:
            if len(self.ip_quota) >= _IP_QUOTA_MAX_PEERS:
                self.ip_quota.popitem(last=False)  # LRU 头出——有界表防 IP 洪泛
            bucket = [0, 0]
            self.ip_quota[peer] = bucket
        else:
            self.ip_quota.move_to_end(peer)
        if q_tasks and bucket[0] >= q_tasks:
            raise _api_error(
                429, f"同 IP 任务配额已用尽（{q_tasks}）", "quota_exceeded"
            )
        if q_bytes and bucket[1] + incoming_bytes > q_bytes:
            raise _api_error(429, f"同 IP 字节配额超限（{q_bytes}B）", "quota_exceeded")
        # 校验通过后再累加计数，确保被拒请求不占用配额桶。
        bucket[0] += 1
        bucket[1] += incoming_bytes

    def create_and_enqueue(  # noqa: C901, PLR0912, PLR0913 -- dedup/reuse/建行阶梯 + 参数面平铺
        self,
        request: Request,
        *,
        kind: str,
        arxiv_id: str | None,
        source_name: str,
        title: str,
        model: str,
        target_lang: str,
        options: dict[str, Any],
        prefer: str,
        cache_key: str | None,
        task_id: str | None = None,
        incoming_bytes: int = 0,
    ) -> tuple[dict[str, Any], int, dict[str, Any]]:
        """dedup/reuse/idempotency 判别 + 建行 + 入队。

        返回 ``(row, http_status, extra_body)``——reuse/idempotent 命中时
        status 200/202 且不新建。
        """
        auth = self.auth(request)
        store = self.store
        ready = self._ready(auth)
        idem = request.headers.get("idempotency-key") or options.get("idempotency_key")
        if idem:
            hit = store.tasks.find_by_idempotency(auth.tenant, str(idem))
            if hit is not None:
                return hit, 202, {"cache": "idempotent"}
            options = {**options, "idempotency_key": str(idem)}
        waiting = None
        if cache_key and prefer == "reuse":
            # oracle 权衡：shared 模式下 dedup 命中可被他租户探测
            # （「这篇论文是否译过」存在性侧信道）——hjfy 对等共享缓存是
            # 既定产品特性，须消除时 TEXLATE_CACHE_SCOPE=per_key 按
            # 凭证指纹分桶（见 settings.cache_scope）。
            active = store.tasks.find_active_by_cache_key(cache_key)
            if active is not None:
                raise _api_error(
                    409,
                    f"active task {active['id']} exists",
                    "duplicate_active",
                    task_id=active["id"],
                )
            # 只可直返本租户完整的任务。其他租户另建行，仍可使用共享段缓存。
            done = store.tasks.find_reusable(cache_key, tenant=auth.tenant)
            if done is not None:
                return done, 200, {"reused": True}
            waiting = self._waiting(
                auth,
                cache_key=cache_key,
                kind=kind,
                arxiv_id=arxiv_id,
                target_lang=target_lang,
            )
            # 已有译本的要带着修订证据续译，留给接着译
            if waiting is not None and (not ready or waiting["published_rev"]):
                return waiting, 200, {"reused": True}
        if waiting is None:
            self.check_quota(
                auth,
                incoming_bytes,
                request.client.host if request.client is not None else "",
            )
        if env_str(ENV_TRANSLATOR) == "mock" and kind != "share":
            # env mock 形态建行即打 mock_run 审计键——queued 未跑的行
            # 也提前进排除集（worker 侧 ``_flag_mock_run`` 在 resolve 时
            # 对 factory/存量行补同一标记，两处幂等会合）。share 豁免：
            # 共享包译文是真实产物非 mock 占位，误标会把真译文踢出
            # reuse 命中集。
            options = {**options, "mock_run": 1}
        tid = task_id or new_task_id()
        config = {
            **_service(auth, model),
            "glossary": str(
                options.get("glossary") or auth.settings.get("glossary") or ""
            ),
            # settings 侧受信术语表根（worker 的 glossary 相对路径解析根之一；
            # 不透传请求面，防调用方自选根绕 confine）
            "glossary_dir": str(auth.settings.get("glossary_dir") or ""),
            "engine": str(
                options.get("engine") or auth.settings.get("engine") or "auto"
            ),
            "context_guidance": auth.settings.get("context_guidance", True),
            # 任务并发缺省 = settings.concurrency（服务级并发单源）——
            # 原 ``or 3`` 硬编码把 settings 旋钮写成死键（读侧在
            # ``_stage_translate`` 的 options→config 回落链上）
            "concurrency": int(
                options.get("concurrency") or auth.settings.get("concurrency") or 3
            ),
        }
        if auth.pinned is not None:
            options["reasoning_effort"] = auth.pinned.entry.reasoning_effort
            _options_json_checked(options)
        secrets = Secrets.from_auth(auth, model=model)
        if waiting is not None:
            # 照这次的要求重新开始，论文库里还是那一条
            tid = str(waiting["id"])
            store.events.clear_warnings(tid)
            store.tasks.update_fields(
                tid,
                title=title or waiting["title"],
                model=model,
                config_json=json.dumps(config, ensure_ascii=False),
                options_json=json.dumps(options, ensure_ascii=False),
                auth_source=auth.source,
                cache_key=cache_key,
                idempotency_key=options.get("idempotency_key"),
            )
            row = self.requeue({**waiting, "cache_key": cache_key})
            self.runner.enqueue(tid, secrets)
            return row, 202, {"cache": "retry"}
        kw: dict[str, Any] = {
            "task_id": tid,
            "kind": kind,
            "target_lang": target_lang,
            "model": model,
            "arxiv_id": arxiv_id,
            "source_name": source_name,
            "title": title,
            "config": config,
            "options": options,
            "auth_source": auth.source,
            "tenant": auth.tenant,
            "cache_key": cache_key,
        }
        try:
            row = store.create_task(**kw)
        except sqlite3.IntegrityError:
            if prefer != "fresh" and cache_key is not None:
                # 检查 - 建行之间并发插入撞 ACTIVE 唯一索引——归 duplicate_active
                # （原来裸 re-raise 出 FastAPI 成无码 500）
                active = store.tasks.find_active_by_cache_key(cache_key)
                if active is not None:
                    raise _api_error(
                        409,
                        f"active task {active['id']} exists",
                        "duplicate_active",
                        task_id=active["id"],
                    ) from None
                # 剩余撞键面：持槽行是 mock_run 排除集内行（唯一索引不含
                # mock 谓词，active mock 行仍占槽）或持槽行在查 - 写窗内
                # 消失——无可指认对象时放弃 dedup 键建行（fresh 同语义，
                # 优于死信 409）
                kw["cache_key"] = None
                row = store.create_task(**kw)
            else:
                # fresh：cache_key 撞活跃行——放弃 dedup 键强行新建（§2.1）
                kw["cache_key"] = None
                row = store.create_task(**kw)
        if not ready and kind != "share":
            # 缺少 API key 时直接落 needs_auth 终态而不入队（避免静默回落至 Mock 翻译）。
            # share 任务全程不调用翻译器，免除 key 校验。
            row = store.transition(
                tid, "needs_auth", force=True, message="未配置 API Key"
            )
            return row, 202, {"cache": "miss"}
        self.runner.enqueue(tid, secrets)
        return row, 202, {"cache": "miss"}
