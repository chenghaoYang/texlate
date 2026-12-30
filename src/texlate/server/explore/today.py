"""今日刊什么时候排：打开今日时在本机排好一期，联网查到新论文后换上新的书架。

用户打开了每天撰写的，接着请助手写，写好了再换上。作业只在内存里，重启后自然结束。各期怎么排、
怎么存见 ``issues``，助手撰写的作业见 ``writing``。
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Final, Literal

from texlate.core.config import ENV_OFFLINE, env_flag
from texlate.server.explore.arrivals import latest
from texlate.server.explore.candidates import (
    enrich,
    gather,
    lacking,
    searches,
    trace,
)
from texlate.server.explore.edition import presented
from texlate.server.explore.issues import Issues
from texlate.server.explore.profile import themes_of
from texlate.server.explore.shelves import shortlist
from texlate.server.explore.writing import Writing
from texlate.server.schemas.explore import Job, TodayState

if TYPE_CHECKING:
    from collections.abc import Callable, Coroutine, Sequence

    from texlate.server.explore.candidates import Pool, Report, Stage
    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.edition import Issue
    from texlate.server.explore.sources import Sources
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.explore import PaperCard

logger = logging.getLogger(__name__)

#: 打开今日时最多等这么久，还没排完就先给手头有的，排完由轮询取走
_PATIENCE: Final = 2.5
#: 联网没查全的，过这么久再试
_BACK_OFF: Final = 10 * 60.0

_TEXT: Final = {
    "zh": {
        "compose": "正在从你的论文库里找今天的话题",
        "arxiv": "正在查arXiv上的新论文",
        "alphaxiv": "正在看同行在读什么",
        "references": "正在核对你的论文引用了谁",
        "details": "正在补全入围论文的资料",
        "shelves": "正在换上新的书架",
        "failed": "编排时出了错。",
    },
    "en": {
        "compose": "Looking for today’s topics in your library",
        "arxiv": "Checking new papers on arXiv",
        "alphaxiv": "Seeing what others are reading",
        "references": "Matching what your papers cite",
        "details": "Filling in details for the shortlist",
        "shelves": "Putting the new papers on the shelves",
        "failed": "Something went wrong while putting it together.",
    },
}


@dataclass(slots=True)
class _Work:
    """一件后台做的事，和它做到了哪一步。"""

    stage: Stage | Literal["compose", "shelves"]
    progress: float = 0
    task: asyncio.Task[None] | None = None

    def reach(self, stage: Stage | Literal["compose", "shelves"], to: float) -> None:
        """做到了哪一步；补过一轮资料再补一轮时，进度也只进不退。"""
        self.stage, self.progress = stage, max(self.progress, to)


class TodayService:
    """只能在事件循环线程里使用。"""

    def __init__(self, deps: AppDeps, sources: Sources) -> None:
        """只记下依赖；第一次读取时才开始编排。"""
        self._deps, self._sources = deps, sources
        self._corpus: Corpus | None = None
        self._composing, self._collecting = _Work("compose"), _Work("arxiv")
        self._laying = asyncio.Lock()
        self._issues = Issues(deps, sources)
        self._writing = Writing(deps, self._issues, self._laying)
        #: 用户点了请助手写，或者重写；等手头的事做完就开始
        self._asked: Literal["", "write", "rewrite"] = ""
        self._error = ""
        #: 上次联网没有查全的时刻
        self._missed = 0.0

    # ---------- 读取与重排 ----------

    async def read(self, tenant: str, day: str = "") -> TodayState:
        """某一天的一期，缺省为最近一期。

        今天的还没有排，或论文库、反馈变了，先在后台排好；排得久就先给手头有的。
        """
        self._look(tenant)
        await self._settled()
        if self._corpus:
            newest = next(iter(self._issues.dates()), "")
            await self._issues.follow(self._corpus, day or newest)
        return self._state(day)

    async def rebuild(self, tenant: str) -> TodayState:
        """换一批故事重新排今天的一期；助手写的也换成本机编排的。"""
        # 是用户自己要的：上次没连上网的，不必等歇够了才再试。
        self._missed = 0.0
        if self._composing.task:
            await asyncio.wait({self._composing.task})
        await self._writing.stop()
        steps = self._compose(tenant, self._composing, renew=True)
        self._start(self._composing, steps)
        await self._settled()
        return self._state("")

    async def write(self, tenant: str, *, again: bool) -> TodayState:
        """请选定的助手写今天的一期；``again`` 为真时，它已经写好的也换一批题目重写。"""
        self._asked = "rewrite" if again else "write"
        return await self.read(tenant)

    def shown(self, key: str) -> PaperCard | None:
        """最近一期里它的名片，带着排那一期时写的理由。"""
        issue = self._issues.read(next(iter(self._issues.dates()), ""))
        return issue.papers.get(key) if issue else None

    async def close(self) -> None:
        """停下后台的事；已经存好的不受影响。"""
        tasks = [w.task for w in (self._composing, self._collecting) if w.task]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await self._writing.stop()

    async def _settled(self) -> None:
        if self._composing.task:
            await asyncio.wait({self._composing.task}, timeout=_PATIENCE)

    def _state(self, day: str) -> TodayState:
        dates = self._issues.dates()
        issue = self._issues.read(day or next(iter(dates), ""))
        if issue and self._corpus:
            issue = presented(issue, self._corpus)
        if issue and not (issue.stories or issue.shelves):
            issue = None
        saved = self._deps.settings_store.load()
        daily = bool(saved["explore_daily"])
        return TodayState(
            edition=issue,
            dates=dates,
            consent=daily,
            agent=saved["explore_agent"],
            job=self._job(dates, daily=daily),
        )

    def _job(self, dates: Sequence[str], *, daily: bool) -> Job:
        """正在做的事；助手撰写和联网收集不会同时做。

        每次读取都会顺带看看有没有变化，不能让它盖过已经收集到一半的进度。
        """
        lang = self._corpus.lang if self._corpus else "zh"
        words = _TEXT[lang]
        writing = self._writing.job(next(iter(dates), ""), lang) if daily else None
        if writing and writing.status == "running":
            return writing
        works = [work for work in (self._collecting, self._composing) if work.task]
        if works:
            work = max(works, key=lambda each: each.progress)
            stage, progress = words[work.stage], round(work.progress, 2)
            return Job(status="running", stage=stage, progress=progress)
        if self._error:
            return Job(status="error", error=words[self._error])
        return writing or Job()

    # ---------- 后台作业 ----------

    def _look(self, tenant: str) -> None:
        """看看有没有变化，该排的排好。"""
        if self._composing.task is None:
            self._start(self._composing, self._compose(tenant, self._composing))

    def _start(
        self,
        work: _Work,
        steps: Coroutine[None, None, None],
        then: Callable[[], None] = lambda: None,
    ) -> None:
        async def run() -> None:
            try:
                await steps
            except Exception as exc:  # noqa: BLE001 -- 后台出错也要让已有的一期照常可看
                # 异常文本可能夹带论文内容，日志只记录类型。
                logger.warning("今日刊的后台作业出错: %s", type(exc).__name__)
                if work is self._composing:
                    self._error = "failed"
                else:
                    self._missed = time.time()
            else:
                # 材料没变、这次什么也没写，也算排成了。
                if work is self._composing:
                    self._error = ""
            finally:
                work.task, work.progress = None, 0
            then()

        work.task = asyncio.create_task(run())

    async def _compose(self, tenant: str, work: _Work, *, renew: bool = False) -> None:
        """排今天的一期；材料没变时什么也不做。排好后看看要不要联网、要不要请助手写。"""
        stage = "compose" if work is self._composing else "shelves"
        async with self._laying:
            corpus = self._corpus = await self._deps.corpus.load(tenant)
            issue = await self._issues.update(
                corpus, lambda to: work.reach(stage, to), renew=renew
            )
        if issue is None:
            self._asked = ""
            return
        idle = not (self._collecting.task or self._writing.running)
        if idle and self._due(corpus, issue):
            steps = self._collect(tenant)
            self._start(self._collecting, steps, lambda: self._look(tenant))
        await self._attend(tenant, corpus, issue, renewed=renew)

    async def _attend(
        self, tenant: str, corpus: Corpus, issue: Issue, *, renewed: bool
    ) -> None:
        """打开了每天撰写的，该写时请助手写；关掉以后就停下。

        联网收集还没做完时先等着，做完会再来一次。``renewed`` 是用户刚刚要了本机编排的一期。
        """
        saved = self._deps.settings_store.load()
        agent, asked = saved["explore_agent"], self._asked
        if not saved["explore_daily"]:
            self._asked = ""
            await self._writing.stop()
            return
        if renewed and issue.stories:
            self._writing.close(issue.date, agent)
        if self._collecting.task:
            return
        self._asked = ""
        wanted = asked == "rewrite" or (asked == "write" and issue.agent != agent)
        if not self._writing.running and (
            wanted or self._writing.due(corpus, issue, agent)
        ):
            self._writing.start(tenant, agent, again=asked == "rewrite")

    # ---------- 联网 ----------

    def _due(self, corpus: Corpus, issue: Issue) -> bool:
        """值得再联网收集一轮；上次没查全的先歇一阵。"""
        if env_flag(ENV_OFFLINE, default=False):
            return False
        since = _announced(corpus.now)
        return corpus.now - self._missed > _BACK_OFF and lacking(
            corpus, issue.queries, self._sources, self._issues.pool(), since
        )

    async def _collect(self, tenant: str) -> None:
        """联网收集新论文，收好后换上新的书架；一样也没连上就照旧用上次的。"""
        corpus, old = await self._deps.corpus.load(tenant), self._issues.pool()

        report = self._collecting.reach
        themes = await asyncio.to_thread(themes_of, corpus)
        since = _announced(corpus.now)
        pool = await gather(corpus, themes, self._sources, old, report, since=since)
        if pool.at == old.at and not self._sources.alphaxiv.reachable:
            self._missed = time.time()
            return
        await self._publish(tenant, corpus, pool, report)
        if lacking(corpus, searches(themes), self._sources, pool, since):
            self._missed = time.time()
        if await trace(corpus, self._sources, report):
            await self._publish(tenant, corpus, pool, report)

    async def _publish(
        self, tenant: str, corpus: Corpus, pool: Pool, report: Report
    ) -> None:
        """给多半会上架的论文补全资料，记下这一轮收集到的，换上新的书架。"""
        desk = await self._issues.desk(corpus, pool)
        await enrich(await asyncio.to_thread(shortlist, desk), self._sources, report)
        async with self._laying:
            pool.filled = time.time()
            self._issues.stock(pool)
        await self._compose(tenant, self._collecting)


def _announced(now: float) -> float:
    return latest(datetime.fromtimestamp(now).astimezone()).timestamp()


__all__ = ["TodayService"]
