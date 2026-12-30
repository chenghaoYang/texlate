"""discover 路由：alphaXiv 的榜单、搜索、导读与 OG 卡，只读。

alphaXiv 的 CORS 固定回 ``allow-origin: https://www.alphaxiv.org``——
浏览器侧第三方直连被挡，发现层数据只能由服务端代取（逆向报告
``docs/research/2026-10-16-产品路线依据.md``，端点形状
均实测过）。全部是机会型增强、不进核心管线：上游失败一律 502，错误码分三种
——连不上 ``discover_unreachable``、被限制访问次数 ``discover_limited``、
对方出错或答复读不懂 ``discover_upstream``；榜单在本机存有上一份时先给那份。
overview 链上任一环 404 或目标语言未生成回 ``{"available": false}``。
"""

from __future__ import annotations

import logging
import re
from http import HTTPStatus
from typing import TYPE_CHECKING, Annotated, Any, Literal

from fastapi import Query, Request, Response
from fastapi.responses import JSONResponse

from texlate.arxiv.fetch import normalize_arxiv_id, valid_id
from texlate.server._ttlcache import LoopClientPool, _TtlCache
from texlate.server.alphaxiv_topics import CATEGORIES
from texlate.server.explore.alphaxiv import key_of, known_id, thumbnail, trouble_of
from texlate.server.explore.candidates import private
from texlate.server.explore.corpus import published_of
from texlate.server.http import _api_error
from texlate.server.schemas.discover import (
    Chart,
    DiscoverCategory,
    DiscoverHit,
    DiscoverOverviewResponse,
    DiscoverTopic,
    FeedInterval,
    FeedSort,
)
from texlate.server.schemas.explore import PaperCard
from texlate.server.settings import server_mode

if TYPE_CHECKING:
    import httpx
    from fastapi import FastAPI

    from texlate.server.explore.charts import Charts
    from texlate.server.explore.sources import Sources
    from texlate.server.http import _ApiError
    from texlate.server.routers.deps import AppDeps

log = logging.getLogger(__name__)

_AX_API = "https://api.alphaxiv.org"

#: 界面语言
Lang = Literal["zh", "en"]
_SEARCH_Q_MAX = 200
_LAST_PAGE = 100
#: 搜索结果的摘要开头带着日期，如 ``Nov 30, 2022 • ``
_SNIPPET_DATE = re.compile(r"^\s*[A-Z][a-z]{2} \d{1,2}, \d{4}\s*•\s*")


#: 进程内 TTL 缓存——搜索 2min、导读 30min、OG 字节 24h；榜单另由 ``Sources`` 存在本机。
#: 都是只读公共数据的弱新鲜度面；容量上界防内存账失控。
#: （``_TtlCache``/loop 分桶池单源在 ``texlate.server._ttlcache``）
_search_cache = _TtlCache[list[dict[str, Any]]](ttl=120, max_entries=256)
_overview_cache = _TtlCache[dict[str, Any]](ttl=1800, max_entries=256)
_og_cache = _TtlCache[bytes](ttl=86400, max_entries=64)


def _new_client() -> httpx.AsyncClient:
    """本环懒建 alphaXiv client（连接池绑创建时 running loop）。"""
    import httpx  # noqa: PLC0415 -- 重依赖惰性加载

    return httpx.AsyncClient(
        base_url=_AX_API,
        timeout=httpx.Timeout(10.0),
        follow_redirects=True,
        headers={"User-Agent": "texlate-discover"},
    )


#: 按事件环分桶的 AsyncClient——httpx 连接池绑创建时的 running loop，
#: 跨环复用炸 "attached to a different loop"（worker ``_PerCallTranslator``
#: 同款坑，桶管理/死环摘除/尽力收尾单源在 ``LoopClientPool``）。
_clients = LoopClientPool(_new_client, label="discover")


def _client() -> httpx.AsyncClient:
    """取当前环的共享 client（池懒建 + 死环摘除）。"""
    return _clients.get()


async def aclose_clients() -> None:
    """尽力关闭全部事件循环桶内的上游 HTTP 客户端，供应用 lifespan 收尾调用。

    异环或已关闭事件循环绑定的 client 在关闭时可能抛出 ``RuntimeError``，
    已由 ``aclose_all`` 逐条隔离处理。
    """
    await _clients.aclose_all()


def _down(failure: httpx.Response | httpx.HTTPError, what: str) -> _ApiError:
    """没有取到，或者取到的读不懂：一律 502，错误码说明是哪一种。"""
    return _api_error(502, f"alphaxiv {what}", f"discover_{trouble_of(failure)}")


async def _ax_get(path: str, params: dict[str, Any] | None = None) -> httpx.Response:
    """上游 GET：网络层失败一律 502；HTTP 状态留给调用方判定。"""
    import httpx  # noqa: PLC0415 -- 重依赖惰性加载

    try:
        return await _client().get(path, params=params)
    except httpx.HTTPError as e:
        raise _down(e, f"upstream: {e}") from e


def _check_2xx(resp: httpx.Response, what: str) -> None:
    """上游非 200 → 502（404 语义由调用方在调本函数前自行拦截）。"""
    if resp.status_code != HTTPStatus.OK:
        raise _down(resp, f"{what}: {resp.status_code}")


def _ax_json[T](resp: httpx.Response, what: str, expect: type[T]) -> T:
    """解析上游 ``.json()`` 并校验顶层类型：非法 JSON 或非 ``expect`` 类型返回 502 ``discover_upstream``。

    裸 ``resp.json()`` 的 ``JSONDecodeError``、以及下游 ``.get``/下标撞上
    非标量形状的 ``AttributeError``/``TypeError`` 都会漏成无码 500——
    上游数据病归一到本口径（端点 ``-> dict`` 注解同理救不了运行时形状）。
    """
    try:
        data = resp.json()
    except (TypeError, ValueError) as e:
        raise _down(resp, f"{what}: bad json: {e}") from e
    if not isinstance(data, expect):
        got = type(data).__name__
        raise _down(resp, f"{what}: expect {expect.__name__}, got {got}")
    return data


def _checked_arxiv_id(raw: str) -> str:
    """校验 arXiv id 形态。

    ``normalize_arxiv_id``+``valid_id`` 单源口径（compat/tasks 同套，
    容忍 ``arXiv:``/URL/``.pdf`` 等装饰形）；``vN`` 钉版形原样拼回
    转发上游。
    """
    base, ver = normalize_arxiv_id(raw)
    if not valid_id(base):
        raise _api_error(400, f"bad arxiv id {raw!r}", "invalid_request")
    return f"{base}v{ver}" if ver is not None else base


async def _fetch_overview(aid: str, want: Lang) -> dict[str, Any] | None:
    """legacy→pvid→status→导读三步链，没有 ``want`` 就取另一种；任一 404/未生成 → ``None``。"""
    resp = await _ax_get(f"/papers/v3/legacy/{aid}")
    if resp.status_code == HTTPStatus.NOT_FOUND:
        return None
    _check_2xx(resp, "legacy")
    try:
        pvid = _ax_json(resp, "legacy", dict)["paper"]["paper_version"]["id"]
    except (KeyError, TypeError) as e:
        raise _down(resp, f"legacy 形状异常: {e}") from e
    resp = await _ax_get(f"/papers/v3/{pvid}/overview/status")
    if resp.status_code == HTTPStatus.NOT_FOUND:
        return None
    _check_2xx(resp, "overview/status")
    status = _ax_json(resp, "overview/status", dict)
    translations = status.get("translations") or {}
    if not isinstance(translations, dict):
        translations = {}
    done = {
        name
        for name in translations
        if (translations[name] or {}).get("state") == "done"
    }
    if status.get("state") == "done":
        done.add("en")
    lang = next((name for name in (want, "zh", "en") if name in done), "")
    if not lang:
        return None
    resp = await _ax_get(f"/papers/v3/{pvid}/overview/{lang}")
    if resp.status_code == HTTPStatus.NOT_FOUND:
        return None
    _check_2xx(resp, "overview")
    ov = _ax_json(resp, "overview", dict)
    return {
        "available": True,
        "lang": lang,
        "arxiv_id": aid,
        "alphaxiv_url": f"https://www.alphaxiv.org/abs/{aid}",
        "title": ov.get("title"),
        "abstract": ov.get("abstract"),
        "summary": ov.get("summary"),
        "overview": ov.get("overview"),
        "citations": ov.get("citations"),
    }


async def _withheld(deps: AppDeps, request: Request, aid: str) -> bool:
    """这一篇只有用户自己上传的文件引用过，编号不往外发；多租户部署没有论文库可查。"""
    if server_mode() != "local":
        return False
    corpus = await deps.corpus.load(deps.auth(request).tenant)
    base, _ = normalize_arxiv_id(aid)
    return private(corpus, base, request.app.state.explore_sources)


def _hit_card(hit: dict[str, Any], sources: Sources) -> PaperCard | None:
    """一条搜索结果的名片：见过的论文用存着的那张，没见过的先用搜索给的这点信息。"""
    name, title, snippet = (hit.get(it) for it in ("paperId", "title", "snippet"))
    if not isinstance(name, str) or not name:
        return None
    key, aid = key_of(name), known_id(name)
    if (known := sources.known(aid or key)) is not None:
        return known
    if not isinstance(title, str) or not title.strip():
        return None
    return PaperCard(
        key=key,
        arxiv_id=aid,
        title=" ".join(title.split()),
        published=published_of(aid),
        summary=_SNIPPET_DATE.sub("", snippet) if isinstance(snippet, str) else "",
        image=thumbnail(aid) if aid else "",
    )


def _hits(body: list[Any], sources: Sources) -> list[dict[str, Any]]:
    """上游的条目原样保留，另附名片。"""
    out = []
    for hit in body:
        if isinstance(hit, dict):
            card = _hit_card(hit, sources)
            out.append(hit | {"card": card and card.model_dump(mode="json")})
    return out


def register(app: FastAPI, deps: AppDeps) -> None:  # noqa: C901 -- 嵌套端点分支计入
    """挂载 discover 端点，全是只读 GET，不占配额。"""

    @app.get("/api/discover/topics", response_model=list[DiscoverCategory])
    async def discover_topics() -> list[DiscoverCategory]:
        """提供 alphaXiv 的学科和主题目录，value 可直接作为榜单 topic 参数。"""
        return [
            DiscoverCategory(
                value=value,
                label=label,
                subcategories=[
                    DiscoverTopic(value=k, label=v) for k, v in subcategories.items()
                ],
                custom_categories=[DiscoverTopic(value=k, label=k) for k in custom],
            )
            for value, label, subcategories, custom in CATEGORIES
        ]

    @app.get("/api/discover/feed")
    async def discover_feed(
        request: Request,
        sort: FeedSort = "Hot",
        interval: FeedInterval = "7 Days",
        page: int = 1,
        topic: Annotated[list[str] | None, Query()] = None,
    ) -> Chart:
        """一页榜单，每页最多 30 篇，页码从 1 开始；重复 ``topic`` 参数取并集。

        本机模式下写明每篇和论文库的关系；多租户部署只有名次。没有取到也没有存着的
        返回 502：连不上是 ``discover_unreachable``，被限制访问次数是
        ``discover_limited``，对方出错是 ``discover_upstream``。
        """
        wanted = (sort, interval, max(1, min(_LAST_PAGE, page)), topic or ())
        sources: Sources = app.state.explore_sources
        if server_mode() == "local":
            charts: Charts = app.state.explore_charts
            chart = await charts.page(deps.auth(request).tenant, *wanted)
        else:
            chart = await sources.chart(*wanted)
        if chart is None:
            raise _api_error(
                502, "alphaxiv feed unavailable", f"discover_{sources.trouble}"
            )
        return chart

    @app.get(
        "/api/discover/search",
        response_model=list[DiscoverHit],
        response_model_exclude_none=True,
    )
    async def discover_search(q: str = "") -> Response:
        """快搜（``search/v2/paper/fast``，``{paperId,title,snippet,link}`` 列表），另附名片。"""
        q = q.strip()
        if not q or len(q) > _SEARCH_Q_MAX:
            raise _api_error(400, f"q 须为 1–{_SEARCH_Q_MAX} 字符", "invalid_request")
        body = _search_cache.get(q)
        if body is None:
            resp = await _ax_get(
                "/search/v2/paper/fast",
                params={"q": q, "includePrivate": "false"},
            )
            _check_2xx(resp, "search")
            body = _ax_json(resp, "search", list)
            _search_cache.put(q, body)
        return JSONResponse(_hits(body, app.state.explore_sources))

    @app.get(
        "/api/discover/overview/{arxiv_id:path}",
        response_model=DiscoverOverviewResponse,
        response_model_exclude_none=True,
    )
    async def discover_overview(
        request: Request, arxiv_id: str, lang: Lang = "zh"
    ) -> Response:
        """机会型 AI 导读，优先给 ``lang`` 这种语言的，没有就给另一种。

        未收录或未生成 → ``{"available": false}``（非错误，前端静默隐藏）；只有用户上传的
        文件引用过的论文也这样回，不拿编号去问。
        回包裁掉 ``intermediateReport``（25KB 纯英文中间件，非用户内容）。
        """
        aid = _checked_arxiv_id(arxiv_id)
        key = f"{aid} {lang}"
        cached = _overview_cache.get(key)
        if cached is not None:
            return JSONResponse(cached)
        if await _withheld(deps, request, aid):
            return JSONResponse({"available": False})
        body = await _fetch_overview(aid, lang)
        if body is None:
            body = {"available": False}
        # 负结果同进 30min 缓存——否则未收录论文每次首页加载都打穿三步上游链
        _overview_cache.put(key, body)
        return JSONResponse(body)

    @app.get("/api/discover/og/{arxiv_id:path}")
    async def discover_og(request: Request, arxiv_id: str) -> Response:
        """OG 分享卡 PNG 代理（``open-graph/v1/paper/{id}``，任意 id 实时渲染）。"""
        aid = _checked_arxiv_id(arxiv_id)
        cached = _og_cache.get(aid)
        if cached is None:
            resp = await _ax_get(f"/open-graph/v1/paper/{aid}")
            if resp.status_code == HTTPStatus.NOT_FOUND:
                raise _api_error(404, "og not available", "not_found")
            _check_2xx(resp, "open-graph")
            cached = resp.content
            _og_cache.put(aid, cached)
        # 渲染图按 id 稳定——私有缓存一天（no_store_mw 认 request.state 标记）
        request.state.cache_control = "private, max-age=86400"
        return Response(content=cached, media_type="image/png")
