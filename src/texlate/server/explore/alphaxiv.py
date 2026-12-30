"""alphaXiv 公共接口：榜单、相近论文、参考文献与中文导读。

只读、无需登录，请求里只有榜单条件和论文编号。任何失败都返回 ``None``，由
``sources`` 用缓存兜底；连不上时一分钟内不再重试，离线用户不必逐条等超时。
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

from texlate.arxiv.fetch import normalize_arxiv_id, valid_id
from texlate.server._ttlcache import LoopClientPool
from texlate.server.explore.corpus import published_of
from texlate.server.schemas.explore import PaperCard

if TYPE_CHECKING:
    from collections.abc import Callable, Sequence

    import httpx

    from texlate.server.schemas.discover import FeedInterval, FeedSort, Trouble

log = logging.getLogger(__name__)

_API = "https://api.alphaxiv.org"
_THUMBNAIL = "https://thumbnails.assets.alphaxiv.org/{}v1.png"
#: 没有选方向时，榜单只看计算机与统计机器学习
_SUBJECTS = ("Computer Science", "stat.ML")
_PARALLEL = 4
_PAUSE = 60.0
_TOPIC = re.compile(r"^[a-z][a-z0-9-]+$")
#: 对方给的内容形状不对时，解析会抛出的几种错误
_ODD = (AttributeError, TypeError, ValueError)


def _new_client() -> httpx.AsyncClient:
    import httpx  # noqa: PLC0415 -- 重依赖惰性加载

    return httpx.AsyncClient(
        base_url=_API,
        timeout=httpx.Timeout(12.0, connect=6.0),
        follow_redirects=True,
        headers={"User-Agent": "texlate-explore"},
    )


class AlphaXiv:
    """alphaXiv 的只读客户端；同时最多四个请求。"""

    def __init__(self, connect: Callable[[], httpx.AsyncClient] = _new_client) -> None:
        """``connect`` 在首次请求时调用，测试借此换掉网络。"""
        self._http = LoopClientPool(connect, label="explore")
        self._slots = asyncio.Semaphore(_PARALLEL)
        self._paused_until = 0.0
        #: 最近一次没有取到是为什么
        self.trouble: Trouble = "upstream"

    @property
    def reachable(self) -> bool:
        """最近一次请求没有失败；据此区分「没有这篇」和「没问成」。"""
        return time.monotonic() >= self._paused_until

    def resume(self) -> None:
        """刚失败过也马上再试；用户正等着看结果时用。"""
        self._paused_until = 0.0

    @property
    def connected(self) -> bool:
        """没有刚刚才连不上；对方答复了错误也算连得上。"""
        return self.reachable or self.trouble != "unreachable"

    async def feed(
        self,
        sort: FeedSort,
        interval: FeedInterval,
        page: int = 0,
        topics: Sequence[str] = _SUBJECTS,
    ) -> list[PaperCard] | None:
        """一页榜单，每页 30 篇，页码从 0 开始；``topics`` 命中任一即可。

        没有取到时返回 ``None``，原因在 ``trouble``；答复里没有列出论文，或者一条也读
        不成，都算没取到。
        """
        body = await self.get(
            "/papers/v3/feed",
            sort=sort,
            interval=interval,
            pageNum=page,
            pageSize=30,
            topics=json.dumps(list(topics), separators=(",", ":")),
        )
        if body is None:
            return None
        records = body.get("papers") if isinstance(body, dict) else None
        cards = _cards(records)
        if cards or records == []:
            return cards
        self.trouble = "upstream"
        return None

    async def similar(self, arxiv_id: str) -> list[PaperCard] | None:
        """内容相近的论文，约六十篇。"""
        body = await self.get(f"/papers/v3/{arxiv_id}/similar-papers")
        return _cards(body) if isinstance(body, list) else None

    async def references(self, arxiv_id: str) -> list[tuple[str, str]] | None:
        """参考文献的 ``(arXiv 编号, 条目文字)``；编号认不出时为空串。"""
        body = await self.get(f"/papers/v3/{arxiv_id}/references")
        if not isinstance(body, dict) or body.get("status") != "ok":
            return None
        return [
            (known_id(entry.get("arxivId")), str(entry.get("text") or ""))
            for entry in _list(body.get("entries"))
            if isinstance(entry, dict)
        ]

    async def paper(self, arxiv_id: str) -> tuple[PaperCard, str] | None:
        """一篇论文的名片与版本号；版本号用来取导读。"""
        body = await self.get(f"/papers/v3/legacy/{arxiv_id}")
        try:
            inner = body["paper"]
            version, group = inner["paper_version"], inner["paper_group"]
            authors = [str(a["full_name"]) for a in inner.get("authors_v2") or []]
            orgs = inner.get("organization_info")
            card = card_of(
                group | version | {"authors": authors, "organization_info": orgs}
            )
            return (card, str(version["id"])) if card else None
        except (KeyError, *_ODD):
            return None

    async def chinese(self, version_id: str) -> dict[str, str] | None:
        """中文题目、摘要与要点；没有中文导读时返回空字典。"""
        body = await self.get(f"/papers/v3/{version_id}/overview/zh", absent={})
        if not isinstance(body, dict):
            return None
        points = body.get("summary")
        points = points if isinstance(points, dict) else {}
        return {
            name: " ".join(value.split())
            for name, value in {
                "title": body.get("title"),
                "abstract": body.get("abstract"),
                "summary": points.get("summary"),
            }.items()
            if isinstance(value, str) and value.strip()
        }

    async def get(self, path: str, *, absent: Any = None, **params: Any) -> Any:  # noqa: ANN401 -- 任意 JSON 值
        """取一个 JSON 响应；404 返回 ``absent``，其余失败返回 ``None``。"""
        import httpx  # noqa: PLC0415 -- 重依赖惰性加载

        async with self._slots:
            if not self.reachable:
                return None
            try:
                response = await self._http.get().get(path, params=params)
            except httpx.HTTPError as error:
                self._pause(type(error).__name__, trouble_of(error))
                return None
            if response.status_code == HTTPStatus.NOT_FOUND:
                return absent
            if response.status_code != HTTPStatus.OK:
                self._pause(str(response.status_code), trouble_of(response))
                return None
            try:
                return response.json()
            except ValueError:
                self.trouble = "upstream"
                return None

    async def close(self) -> None:
        """关闭连接。"""
        await self._http.aclose_all()

    def _pause(self, why: str, trouble: Trouble) -> None:
        log.info("alphaXiv 暂不可用（%s），一分钟后再试", why)
        self._paused_until, self.trouble = time.monotonic() + _PAUSE, trouble


def trouble_of(failure: httpx.Response | httpx.HTTPError) -> Trouble:
    """一次失败的请求属于哪一种：没连上、被限制了访问次数，还是对方出错。"""
    import httpx  # noqa: PLC0415 -- 重依赖惰性加载

    if isinstance(failure, httpx.HTTPError):
        cut = (httpx.NetworkError, httpx.ConnectTimeout, httpx.ProxyError)
        return "unreachable" if isinstance(failure, cut) else "upstream"
    limited = failure.status_code == HTTPStatus.TOO_MANY_REQUESTS
    return "limited" if limited else "upstream"


def known_id(raw: object) -> str:
    """规范 arXiv 编号；不是编号时返回空串。"""
    base = normalize_arxiv_id(raw)[0] if isinstance(raw, str) else ""
    return base if valid_id(base) else ""


def thumbnail(arxiv_id: str) -> str:
    """首页缩略图地址；alphaXiv 为每篇 arXiv 论文都生成了一张。"""
    return _THUMBNAIL.format(arxiv_id)


def key_of(name: str) -> str:
    """站内编号对应的论文键；只在 alphaXiv 发布的文章没有 arXiv 编号，另用一种键。"""
    aid = known_id(name)
    return f"arxiv:{aid}" if aid else f"alphaxiv:{name}"


def id_of(card: PaperCard) -> str:
    """缓存与排序里用的编号：arXiv 编号；没有的用论文键。"""
    return card.arxiv_id or card.key


def card_of(record: dict[str, Any]) -> PaperCard | None:
    """榜单条目转名片；撤下的不收。"""
    name = str(record.get("universal_paper_id") or record.get("canonical_id") or "")
    aid = known_id(name)
    title = " ".join(str(record.get("title") or "").split())
    if not name or not title or record.get("withdrawn"):
        return None
    metrics = _dict(record.get("metrics"))
    summary = _dict(record.get("paper_summary"))
    return PaperCard(
        key=key_of(name),
        arxiv_id=aid,
        title=title,
        authors=[str(name) for name in record.get("authors") or []],
        org=_org(record.get("organization_info")),
        published=_published(aid, str(record.get("first_publication_date") or "")),
        summary=str(record.get("feed_description") or summary.get("summary") or ""),
        abstract=" ".join(str(record.get("abstract") or "").split()),
        topics=[
            topic.replace("-", " ")
            for topic in record.get("topics") or []
            if isinstance(topic, str) and _TOPIC.match(topic)
        ],
        views=_count(_dict(metrics.get("visits_count")).get("all")),
        likes=_count(metrics.get("public_total_votes")),
        stars=_count(record.get("github_stars")) or None,
        citations=_count(record.get("citations_count")) or None,
        image=str(record.get("image_url") or (thumbnail(aid) if aid else "")),
    )


def _cards(records: object) -> list[PaperCard]:
    """各条的名片；有一条形状古怪、读不成，只丢它自己。"""
    cards = []
    for record in _list(records):
        try:
            cards.append(card_of(record))
        except _ODD as error:
            log.info("alphaXiv 有一条读不成，跳过（%s）", type(error).__name__)
    return [card for card in cards if card]


def _list(value: object) -> list[Any]:
    return value if isinstance(value, list) else []


def _dict(value: object) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _count(value: object) -> int | None:
    return value if isinstance(value, int) and value >= 0 else None


def _published(arxiv_id: str, raw: str) -> str:
    """首次提交日；站方对旧论文记的是收录日，与编号里的年月对不上时只留年月。"""
    if not arxiv_id:
        return raw[:10]
    month = published_of(arxiv_id)
    return raw[:10] if month and raw.startswith(month) else month


def _org(rows: object) -> str:
    """第一家机构的简称；简称缺失时用全名。"""
    for row in rows if isinstance(rows, list) else []:
        known = _dict(_dict(row).get("organization"))
        name = known.get("short_name") or known.get("name") or _dict(row).get("name")
        if isinstance(name, str) and name:
            return name
    return ""


__all__ = [
    "AlphaXiv",
    "card_of",
    "id_of",
    "key_of",
    "known_id",
    "thumbnail",
    "trouble_of",
]
