"""库外论文的来源：arXiv 检索与元数据、alphaXiv 榜单与导读。

发往外部的只有通用检索词、论文编号，和公开论文的参考文献题目（见 ``claims``），不发送
论文库内容、分组名、用户的问题原文，也不说出用户自己上传的文件引用了谁（见
``candidates.private``）。结果存进本机缓存；上游失败时用旧缓存或空结果，不抛异常。

``Sources`` 由接口层按数据目录装配并 ``install``，``search_arxiv`` 与 ``lookup``
是给其他功能用的入口。未装配时只在内存里缓存。
"""

from __future__ import annotations

import asyncio
import json
import re
import time
from datetime import date
from typing import TYPE_CHECKING, Any, NoReturn

import httpx

from texlate.arxiv.fetch import Fetcher, req_base_ver
from texlate.arxiv.meta import fetch_metadata_batch, search_metadata
from texlate.arxiv.ratelimit import BudgetExhaustedError, ParkedError, RateLimiter
from texlate.core.config import ENV_OFFLINE, env_flag
from texlate.server.explore.alphaxiv import AlphaXiv, id_of, known_id, thumbnail
from texlate.server.explore.cache import DAY, HOUR, Cache
from texlate.server.explore.corpus import published_of
from texlate.server.schemas.discover import Chart
from texlate.server.schemas.explore import Month, PaperCard
from texlate.server.schemas.translate import ArxivPaper

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Sequence
    from pathlib import Path

    from texlate.arxiv.fetch import HeadInfo
    from texlate.arxiv.meta import PaperMeta
    from texlate.server.schemas.discover import FeedInterval, FeedSort, Trouble

#: 当天 arXiv 请求到这个数就不再为探索发出，余下的留给翻译取源（每日上限 180，
#: 每篇翻译约用三次）
_ARXIV_SHARE = 120
#: 检索与榜单半天内复用：每天首次打开必定重查，同一天反复编排不重复请求
_FRESH = 6 * HOUR
#: 用户正在翻看的榜单，隔这么久就重新取
_LIVE = 600.0
_NEIGHBOURS = 7 * DAY
#: 还没有的导读和参考文献，隔这么久再问一次
_ABSENT = 2 * DAY
FIELDS = "(cat:cs.* OR cat:stat.ML OR cat:eess.AS OR cat:eess.IV)"
#: 一次检索最多并列的短语数，受网址长度限制
_MAX_PHRASES = 6
_MOST_WORDS = 14
#: arXiv 失败时改由 alphaXiv 逐篇查，篇数太多就算了
_FALLBACK = 12

#: 名片与首页信息里意思相同的字段
_SHARED = {"arxiv_id", "title", "authors", "abstract", "published"}
_PAGES = re.compile(r"(\d{1,4})[ ~-]*pages?\b", re.IGNORECASE)

#: 只由程序在响应时填写的字段不进缓存
_VOLATILE = {"art", "reasons", "match", "saved", "seen", "task_id"}


def _give_up(_delay: float) -> NoReturn:
    """探索有缓存兜底，失败一次就放弃，不像翻译取源那样等上几分钟重试。"""
    msg = "no retry"
    raise httpx.TransportError(msg)


class Sources:
    """库外论文的统一入口，只在事件循环线程使用。"""

    def __init__(
        self,
        cache: Cache | None = None,
        *,
        ratelimit: Path | None = None,
        fetcher: Fetcher | None = None,
        alphaxiv: AlphaXiv | None = None,
    ) -> None:
        """``ratelimit`` 是与翻译共用的限速状态文件；其余参数供测试注入。"""
        self.cache = cache or Cache()
        self.alphaxiv = alphaxiv or AlphaXiv()
        self._ratelimit = ratelimit
        self._fetcher = fetcher
        self._lock = asyncio.Lock()

    @property
    def online(self) -> bool:
        """连得上网；离线，或刚刚连不上时为假。"""
        return not env_flag(ENV_OFFLINE, default=False) and self.alphaxiv.connected

    @property
    def trouble(self) -> Trouble:
        """最近一次没有从 alphaXiv 取到是为什么。"""
        offline = env_flag(ENV_OFFLINE, default=False)
        return "unreachable" if offline else self.alphaxiv.trouble

    # ---- arXiv ----

    async def search(
        self, phrases: Sequence[str], *, limit: int, since: float = 0
    ) -> list[PaperCard]:
        """题目或摘要含任一短语的论文，最新的在前。

        ``since`` 是最近一次公布新论文的时刻，在它以后查到的一直可用；不给时按时效。
        """
        if not (query := _any_of(phrases)):
            return []
        key = f"{limit} {query}"
        ids = self.cache.get("search", key, _age(since))
        if ids is None:
            found = await self._arxiv(
                lambda f: search_metadata(query, fetcher=f, limit=limit)
            )
            if found is None:
                ids = self.cache.get("search", key) or []
            else:
                ids = [paper.arxiv_id for paper in found[0]]
                self._remember(map(_card, found[0]))
                self.cache.put("search", key, ids)
        return [card for aid in ids if (card := self.known(aid)) is not None]

    def searched(self, phrases: Sequence[str], *, limit: int, since: float) -> bool:
        """``since`` 以后已经查过这组短语，再 ``search`` 一次不会联网。"""
        query = _any_of(phrases)
        key = f"{limit} {query}"
        return not query or self.cache.get("search", key, _age(since)) is not None

    async def lookup(self, keys: Iterable[str]) -> dict[str, PaperCard]:
        """按 ``arxiv:<编号>`` 批量取名片，查不到的键不出现在结果里。"""
        wanted = {
            key: aid for key in keys if (aid := known_id(key.removeprefix("arxiv:")))
        }
        missing = [aid for aid in dict.fromkeys(wanted.values()) if self.lacks(aid)]
        if missing:
            await self._ask(missing)
        return {
            key: card
            for key, aid in wanted.items()
            if (card := self.known(aid)) is not None
        }

    async def _ask(self, names: Sequence[str]) -> dict[str, PaperMeta]:
        """合成一次请求问 arXiv，把名片记下来；它没有回答的不多时，改问 alphaXiv。"""
        found = await self._arxiv(lambda f: fetch_metadata_batch(names, fetcher=f))
        found = found or {}
        self._remember(map(_card, found.values()))
        left = {known_id(name) for name in names} - found.keys()
        # 一篇也没答上来的多半是请求没成功，不算查过；写明版本的也不算，可能只是没有那一版。
        for aid in left.intersection(names) if found else ():
            self.cache.put("unlisted", aid, "")
        if len(left) <= _FALLBACK:
            await asyncio.gather(*(self.describe(aid) for aid in left))
        return found

    async def fill(self, arxiv_id: str) -> None:
        """把一篇的资料取全：题目、作者、摘要、中文介绍与参考文献。

        先问 alphaXiv，它一次就能答全；还缺摘要或作者时才用 arXiv 有限的次数。
        """

        async def introduce() -> None:
            await self.describe(arxiv_id)
            await self.lookup([f"arxiv:{arxiv_id}"])

        await asyncio.gather(introduce(), self.references(arxiv_id))

    async def about(self, names: Iterable[str]) -> dict[str, ArxivPaper]:
        """论文的首页信息，键是问的写法，可以写明版本；不是编号或查不到的不出现。

        没有记录的合成一次请求去问；arXiv 没有回应时用旧记录，或名片里已有的部分。
        """
        asked = {name: pin for name in names if (pin := _pinned(name))}
        missing = [
            pin
            for pin in dict.fromkeys(asked.values())
            if self.cache.get("record", pin, DAY) is None
        ]
        found = await self._ask(missing) if missing else {}
        for pin in missing:
            base, version = req_base_ver(pin)
            answer = found.get(base)
            if answer and version in {None, answer.resolved_version}:
                self.cache.put("record", pin, _record(answer).model_dump())
        return {
            name: paper
            for name, pin in asked.items()
            if (paper := self._recorded(pin)) is not None
        }

    def _recorded(self, pin: str) -> ArxivPaper | None:
        if (saved := self.cache.get("record", pin)) is not None:
            return ArxivPaper.model_validate(saved)
        base, version = req_base_ver(pin)
        if (card := self.known(base)) is None:
            return None
        return ArxivPaper(**card.model_dump(include=_SHARED), version=version)

    async def query(self, query: str, *, limit: int) -> list[PaperCard] | None:
        """按相关度查 arXiv，``query`` 是完整的检索式；请求没有成功时为 ``None``。"""
        found = await self._arxiv(
            lambda f: search_metadata(query, fetcher=f, limit=limit, newest=False)
        )
        if found is None:
            return None
        self._remember(map(_card, found[0]))
        ids = (paper.arxiv_id for paper in found[0])
        return [card for aid in ids if (card := self.known(aid)) is not None]

    async def monthly(
        self, phrases: Sequence[str], months: Sequence[str]
    ) -> list[Month]:
        """题目或摘要含任一短语的论文每月各有多少篇；``months`` 形如 ``2026-07``。

        过去的月份不会再变，长期缓存；请求中断时返回已经拿到的部分。
        """
        out: list[Month] = []
        current = f"{date.today():%Y-%m}"  # noqa: DTZ011 -- 与用户所见日期一致
        for month in months if (base := _any_of(phrases)) else ():
            query = f"{base} AND {_within(month)}"
            count = self.cache.get("month", query, DAY if month >= current else None)
            if count is None:
                found = await self._arxiv(
                    lambda f, q=query: search_metadata(q, fetcher=f, limit=1)
                )
                if found is None:
                    break
                count = found[1]
                self.cache.put("month", query, count)
            out.append(Month(month=month, count=count))
        return out

    async def latest(self, arxiv_id: str) -> HeadInfo | None:
        """问 arXiv 这一篇最新是第几版；离线、被限流或份额用完时为 ``None``，连不上时抛错。"""

        def ask(fetcher: Fetcher) -> HeadInfo | None:
            try:
                return fetcher.head_src(arxiv_id)
            except (ParkedError, BudgetExhaustedError):
                return None

        return await self._arxiv(ask)

    async def _arxiv[T](self, call: Callable[[Fetcher], T | None]) -> T | None:
        """串行发出一次请求；离线、被限流或当天份额用完时返回 ``None``。"""

        def run() -> T | None:
            if self._fetcher is not None:
                return call(self._fetcher)
            # 每次重读限速状态，与翻译取源共用同一份间隔、熔断和日预算。
            limiter = RateLimiter(self._ratelimit)
            if limiter.requests_today >= _ARXIV_SHARE:
                return None
            with Fetcher(limiter, sleep=_give_up) as fetcher:
                return call(fetcher)

        if env_flag(ENV_OFFLINE, default=False):
            return None
        async with self._lock:
            return await asyncio.to_thread(run)

    # ---- alphaXiv ----

    async def chart(
        self,
        sort: FeedSort,
        interval: FeedInterval,
        page: int = 1,
        topics: Iterable[str] = (),
    ) -> Chart | None:
        """用户正在翻看的一页榜单，页码从 1 开始，方向的先后不影响结果。

        取不到新的时给上一次的那份，``at`` 是它的时刻，``trouble`` 是原因；从没取到过时
        为 ``None``。只在 alphaXiv 发布的文章也在榜上，其余几种来源只给 arXiv 论文。
        """
        chosen = sorted({name for topic in topics if (name := topic.strip())})
        key = json.dumps([sort, interval, page, *chosen])
        saved: dict[str, Any] | None = self.cache.get("chart", key, _LIVE)
        if saved is None and not env_flag(ENV_OFFLINE, default=False):
            self.alphaxiv.resume()
            wanted = {"topics": chosen} if chosen else {}
            found = await self.alphaxiv.feed(sort, interval, page - 1, **wanted)
            if found is not None:
                self._remember(found)
                saved = {"at": time.time(), "ids": [id_of(card) for card in found]}
                self.cache.put("chart", key, saved)
        trouble = None if saved else self.trouble
        saved = saved or self.cache.get("chart", key)
        if saved is None:
            return None
        papers = [card for aid in saved["ids"] if (card := self.known(aid)) is not None]
        return Chart(page=page, papers=papers, at=saved["at"], trouble=trouble)

    async def trending(
        self, sort: FeedSort, interval: FeedInterval, page: int = 0
    ) -> list[PaperCard]:
        """一页榜单，带浏览、点赞与机构。"""
        return await self._listed(
            "feed",
            f"{sort} {interval} {page}",
            _FRESH,
            lambda: self.alphaxiv.feed(sort, interval, page),
        )

    async def similar(self, arxiv_id: str) -> list[PaperCard]:
        """与某篇内容相近的论文，约六十篇。"""
        return await self._listed(
            "similar", arxiv_id, _NEIGHBOURS, lambda: self.alphaxiv.similar(arxiv_id)
        )

    async def _listed(
        self,
        kind: str,
        key: str,
        fresh: float,
        fetch: Callable[[], Any],
    ) -> list[PaperCard]:
        ids = self.cache.get(kind, key, fresh)
        if ids is None and not env_flag(ENV_OFFLINE, default=False):
            found: list[PaperCard] | None = await fetch()
            if found is not None:
                listed = [card for card in found if card.arxiv_id]
                self._remember(listed)
                ids = [card.arxiv_id for card in listed]
                self.cache.put(kind, key, ids)
        if ids is None:
            ids = self.cache.get(kind, key) or []
        return [card for aid in ids if (card := self.known(aid)) is not None]

    async def references(self, arxiv_id: str) -> list[tuple[str, str]]:
        """某篇的参考文献：``(arXiv 编号, 条目文字)``；还没有时为空。"""
        saved = self.cache.get("references", arxiv_id)
        if saved:
            return [(aid, text) for aid, text in saved]
        if self._asked("references", arxiv_id):
            return []
        found = await self.alphaxiv.references(arxiv_id)
        if found is not None:
            self.cache.put("references", arxiv_id, found)
        return found or []

    async def describe(self, arxiv_id: str) -> PaperCard | None:
        """补全一篇的热度、机构与中文题目、摘要；查不到时返回已知的名片。"""
        # 新论文的中文导读晚几天才有，已经拿到摘要的不再查。
        settled = "abstract" in self.digest(arxiv_id)
        if settled or self._asked("described", arxiv_id):
            return self.known(arxiv_id)
        found = await self.alphaxiv.paper(arxiv_id)
        if found is not None:
            self._remember([found[0]])
            chinese = await self.alphaxiv.chinese(found[1])
            digest = self.digest(arxiv_id) | (chinese or {})
            self.cache.put("digest", arxiv_id, digest)
        if self.alphaxiv.reachable:
            self.cache.put("described", arxiv_id, found is not None)
        return self.known(arxiv_id)

    def _asked(self, kind: str, arxiv_id: str) -> bool:
        """近两天问过，或当前离线，就不必再问。"""
        return (
            env_flag(ENV_OFFLINE, default=False)
            or self.cache.get(kind, arxiv_id, _ABSENT) is not None
        )

    # ---- 只读缓存，不联网 ----

    def cited_by(self, arxiv_id: str) -> list[str]:
        """某篇引用的 arXiv 编号；还没取过参考文献时为空。"""
        saved = self.cache.get("references", arxiv_id) or []
        return [aid for aid, _ in saved if aid]

    def known(self, arxiv_id: str) -> PaperCard | None:
        """缓存里的名片，附上中文题目；不联网。"""
        saved = self.cache.get("card", arxiv_id)
        if saved is None:
            return None
        card = PaperCard.model_validate(saved)
        card.title_zh = self.digest(arxiv_id).get("title", "")
        return card

    def lacks(self, arxiv_id: str) -> bool:
        """名片还缺摘要或作者，值得去查；近两天查过、arXiv 上没有的不算。"""
        card = self.known(arxiv_id)
        if card is not None and card.abstract and card.authors:
            return False
        return self.cache.get("unlisted", arxiv_id, _ABSENT) is None

    def digest(self, arxiv_id: str) -> dict[str, str]:
        """中文题目 ``title``、摘要 ``abstract`` 与要点 ``summary``，缺的键不出现。"""
        return self.cache.get("digest", arxiv_id) or {}

    def translated(self, card: PaperCard) -> PaperCard:
        """换上中文的要点与摘要；还没有中文的保留原文。"""
        told = self.digest(card.arxiv_id)
        abstract = told.get("abstract", "")
        summary = told.get("summary") or abstract or card.summary
        return card.model_copy(
            update={"summary": summary, "abstract": abstract or card.abstract}
        )

    def annotate(self, arxiv_id: str, **texts: str) -> None:
        """记下助手写的中文题目或要点；站方已有的内容优先。"""
        written = {name: text for name, text in texts.items() if text}
        self.cache.put("digest", arxiv_id, written | self.digest(arxiv_id))

    def _remember(self, cards: Iterable[PaperCard]) -> None:
        """并入缓存：新值覆盖旧值，新来源没有的字段保留旧值。"""
        for card in cards:
            fresh = card.model_dump(
                mode="json", exclude=_VOLATILE, exclude_defaults=True
            )
            saved = self.cache.get("card", id_of(card)) or {}
            dates = [d for c in (saved, fresh) if (d := c.get("published"))]
            # 站方的日期可能只到月份，保留更精确的那个。
            fresh["published"] = max(dates, key=len, default="")
            merged = saved | {k: v for k, v in fresh.items() if v}
            if merged != saved:
                self.cache.put("card", id_of(card), merged)

    async def close(self) -> None:
        """关闭连接与缓存文件。"""
        await self.alphaxiv.close()
        self.cache.close()


def _card(paper: PaperMeta) -> PaperCard:
    return PaperCard(
        key=f"arxiv:{paper.arxiv_id}",
        arxiv_id=paper.arxiv_id,
        title=paper.title,
        authors=list(paper.authors),
        published=paper.published[:10] or published_of(paper.arxiv_id),
        abstract=paper.abstract,
        image=thumbnail(paper.arxiv_id),
    )


def _pinned(name: str) -> str:
    """规范编号，写明了版本的带上 ``vN``；不是编号时返回空串。"""
    try:
        base, version = req_base_ver(name)
    except ValueError:
        return ""
    return f"{base}v{version}" if version else base


def _record(paper: PaperMeta) -> ArxivPaper:
    # 「9 页正文，共 23 页」这样写了不止一个数的，不猜是哪一个
    counts = _PAGES.findall(paper.comment)
    return ArxivPaper(
        **_card(paper).model_dump(include=_SHARED),
        version=paper.resolved_version,
        category=paper.primary_category,
        pages=int(counts[0]) if len(counts) == 1 else None,
    )


def plain(phrase: str) -> str:
    """去掉检索式里有含义的符号，只留词。"""
    return " ".join(re.findall(r"[\w.+-]*\w", phrase)[:_MOST_WORDS])


def _clause(phrase: str) -> str:
    """一个短语的检索式：三个词以内按原样匹配，更长的要求各词都出现。

    带中文的短语不是通用检索词，多半是用户自己的话，一律不发。
    """
    words = plain(phrase)
    if not words or not words.isascii():
        return ""
    if words.count(" ") <= 2:  # noqa: PLR2004 -- 三个词以内
        return f'abs:"{words}" OR ti:"{words}"'
    return "(" + " AND ".join(f"abs:{word}" for word in words.split()) + ")"


def _any_of(phrases: Sequence[str]) -> str:
    """命中任一短语、又属于计算机与 AI 相关分类的检索式；没有可查的短语时为空。"""
    clauses = [clause for p in phrases[:_MAX_PHRASES] if (clause := _clause(p))]
    return f"({' OR '.join(clauses)}) AND {FIELDS}" if clauses else ""


def _age(since: float) -> float:
    """检索结果最多可以有多旧，以秒计。"""
    return time.time() - since if since else _FRESH


def _within(month: str) -> str:
    year, number = int(month[:4]), int(month[5:7])
    after = f"{year + number // 12}{number % 12 + 1:02}"
    return f"submittedDate:[{year}{number:02}010000 TO {after}010000]"


_active = Sources()


def install(sources: Sources) -> None:
    """让 ``search_arxiv`` 与 ``lookup`` 使用这份来源。"""
    global _active  # noqa: PLW0603 -- 进程内只有一份数据目录
    _active = sources


async def search_arxiv(query: str, *, limit: int = 20) -> list[PaperCard]:
    """按通用检索词查 arXiv，最新的在前；只含计算机与 AI 相关分类。

    ``query`` 可用逗号或分号并列几个短语，命中任一即可。
    """
    return await _active.search(re.split(r"[,;，；|\n]+", query), limit=limit)


async def lookup(keys: Iterable[str]) -> dict[str, PaperCard]:
    """按 ``arxiv:<编号>`` 批量取名片，查不到的键不出现在结果里。"""
    return await _active.lookup(keys)


__all__ = ["FIELDS", "Sources", "install", "lookup", "plain", "search_arxiv"]
