"""今日刊的编排与存放：每天第一次打开时在本机排一期，联网查到新论文后换上新的书架。

一天一份，存在 ``explore/editions/<日期>.json``。同一天里材料变了只补不换：读过的故事都还
在，编号也不变；论文换了原文，或用户自己要求重排时才换掉。作业只在内存里，重启后自然结束。
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections import Counter
from contextlib import suppress
from dataclasses import dataclass
from datetime import date, datetime
from hashlib import blake2b
from typing import TYPE_CHECKING, Final, Literal

from texlate.core.config import ENV_OFFLINE, env_flag
from texlate.server.explore.arrivals import announcement, latest
from texlate.server.explore.candidates import (
    Pool,
    enrich,
    gather,
    lacking,
    match_topics,
    recall,
    searches,
    trace,
)
from texlate.server.explore.compose import compose, running_order
from texlate.server.explore.edition import (
    Issue,
    Moment,
    Past,
    file,
    lay_out,
    presented,
    repage,
    reset,
    stands,
)
from texlate.server.explore.originals import Originals
from texlate.server.explore.profile import themes_of
from texlate.server.explore.rank import Judge
from texlate.server.explore.reasons import Explainer
from texlate.server.explore.shelves import shelves, shortlist
from texlate.server.explore.storage import ExploreStore
from texlate.server.explore.stories.desk import Desk
from texlate.server.explore.stories.picture import picture_of
from texlate.server.explore.stories.proof import read_originals
from texlate.server.schemas.explore import Job, TodayState

if TYPE_CHECKING:
    from collections.abc import Coroutine, Mapping

    from texlate.server.explore.candidates import Report, Stage
    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.edition import Filed
    from texlate.server.explore.sources import Sources
    from texlate.server.explore.stories.desk import Draft, Format
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.explore import PaperCard

logger = logging.getLogger(__name__)

_FOLDER: Final = "editions"
_POOL: Final = "pool"
#: 打开今日时最多等这么久，还没排完就先给手头有的，排完由轮询取走
_PATIENCE: Final = 2.5
#: 往期留这么多份
_KEPT: Final = 60
_DAY: Final = 86400
#: 讲过的事隔这么多天才再讲；封面隔得久一些
_REST, _COVER_REST = 14, 30
#: 书架上近这么多期出现过、还没点开的，往后放
_LATELY: Final = 7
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
        self._store = ExploreStore(deps.root)
        self._corpus: Corpus | None = None
        self._composing, self._collecting = _Work("compose"), _Work("arxiv")
        self._writing = asyncio.Lock()
        self._error = ""
        #: 上次联网没有查全的时刻
        self._missed = 0.0

    # ---------- 读取与重排 ----------

    async def read(self, tenant: str, day: str = "") -> TodayState:
        """某一天的一期，缺省为最近一期。

        今天的还没有排，或论文库、反馈变了，先在后台排好；排得久就先给手头有的。
        """
        if self._composing.task is None:
            self._start(self._composing, self._compose(tenant, self._composing))
        await self._settled()
        await self._follow(day or next(iter(self._dates()), ""))
        return self._state(day)

    async def rebuild(self, tenant: str) -> TodayState:
        """换一批故事重新排今天的一期。"""
        # 是用户自己要的：上次没连上网的，不必等歇够了才再试。
        self._missed = 0.0
        if self._composing.task:
            await asyncio.wait({self._composing.task})
        steps = self._compose(tenant, self._composing, renew=True)
        self._start(self._composing, steps)
        await self._settled()
        return self._state("")

    def shown(self, key: str) -> PaperCard | None:
        """最近一期里它的名片，带着排那一期时写的理由。"""
        issue = self._issue(next(iter(self._dates()), ""))
        return issue.papers.get(key) if issue else None

    async def close(self) -> None:
        """停下后台的事；已经存好的不受影响。"""
        tasks = [w.task for w in (self._composing, self._collecting) if w.task]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    async def _settled(self) -> None:
        if self._composing.task:
            await asyncio.wait({self._composing.task}, timeout=_PATIENCE)

    async def _follow(self, day: str) -> None:
        """这一期引到的论文重新排过版时，先把引文的页码改对。"""
        corpus, issue = self._corpus, self._issue(day)
        late = reset(issue, corpus) if issue and corpus else set[str]()
        if corpus is None or not late:
            return
        found = await read_originals(Originals(self._deps), corpus, late)
        # 这会儿读不出来的留着，下次打开再改。
        pages = {key: each for key, each in found.items() if each.pages}
        # 读原文的工夫里这一期可能又补了几则，以现在存着的为准。
        if pages and (issue := self._issue(day)):
            repage(issue, corpus, pages)
            self._store.write(f"{_FOLDER}/{day}", issue)

    def _dates(self) -> list[str]:
        """出过的各期，新的在前。"""
        names = self._store.names(_FOLDER)
        return [name.rpartition("/")[2] for name in reversed(names)]

    def _state(self, day: str) -> TodayState:
        dates = self._dates()
        issue = self._issue(day or next(iter(dates), ""))
        if issue and self._corpus:
            issue = presented(issue, self._corpus)
        if issue and not (issue.stories or issue.shelves):
            issue = None
        saved = self._deps.settings_store.load()
        return TodayState(
            edition=issue,
            dates=dates,
            consent=bool(saved["explore_daily"]),
            agent=saved["explore_agent"],
            job=self._job(),
        )

    def _job(self) -> Job:
        """正在做的事；两件都在做时说进展多的那件。

        每次读取都会顺带看看有没有变化，不能让它盖过已经收集到一半的进度。
        """
        words = _TEXT[self._corpus.lang if self._corpus else "zh"]
        works = [work for work in (self._composing, self._collecting) if work.task]
        if works:
            work = max(works, key=lambda each: each.progress)
            stage, progress = words[work.stage], round(work.progress, 2)
            return Job(status="running", stage=stage, progress=progress)
        if self._error:
            return Job(status="error", error=words[self._error])
        return Job()

    # ---------- 后台作业 ----------

    def _start(self, work: _Work, steps: Coroutine[None, None, None]) -> None:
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

        work.task = asyncio.create_task(run())

    async def _compose(self, tenant: str, work: _Work, *, renew: bool = False) -> None:
        """排今天的一期；材料没变时什么也不做。排好后看看要不要联网。"""
        async with self._writing:
            corpus = self._corpus = await self._deps.corpus.load(tenant)
            issue = await self._update(corpus, work, renew=renew)
        if issue and self._collecting.task is None and self._due(corpus, issue):
            self._start(self._collecting, self._collect(tenant))

    async def _update(
        self, corpus: Corpus, work: _Work, *, renew: bool
    ) -> Issue | None:
        """今天的一期；没有论文、也没有选过方向时无从排起。"""
        if not (corpus.papers or corpus.profile.wanted()):
            return None
        now = datetime.fromtimestamp(corpus.now).astimezone()
        today, pool = now.date(), self._pool()
        soon = announcement(today)
        due = soon.hour if soon and soon > now else None
        material = _material(corpus, pool)
        basis = _basis(corpus, material, due)
        old = self._issue(str(today))
        if old and old.basis == basis and not renew:
            return old
        stage = "compose" if work is self._composing else "shelves"
        work.reach(stage, 0.2)
        past = self._past(today)
        desk = await self._desk(corpus, pool, _seen(corpus, past))
        order = running_order(quiet=soon is None)
        if old and old.material == material and not renew:
            stories = old.stories
        else:
            told = _told(today, past)
            stories = await self._stories(desk, old, told, order, renew=renew)
        work.reach(stage, 0.8)
        moment = Moment(
            day=str(today),
            at=time.time(),
            quiet=soon is None,
            due=due,
            away=(today - date.fromisoformat(past[0].date)).days if past else 1,
        )
        issue = await asyncio.to_thread(
            _finish, desk, stories, moment, pool.at, old.papers if old else {}
        )
        issue.material, issue.basis = material, basis
        if old and _same(old, issue):
            # 只是书架变了，正在看的人不必换一期。
            issue.built_at = old.built_at
        self._store.write(_POOL, pool)
        self._store.write(f"{_FOLDER}/{today}", issue)
        for name in self._store.names(_FOLDER)[:-_KEPT]:
            self._store.delete(name)
        return issue

    async def _stories(
        self,
        desk: Desk,
        old: Issue | None,
        told: set[str],
        order: tuple[Format, ...],
        *,
        renew: bool,
    ) -> list[Filed]:
        """留下今天已经排好的，只补缺的版式；要求换一批时，换得出新的才换。"""
        kept: list[Filed] = []
        if old and old.lang == desk.lang:
            kept = [story for story in old.stories if stands(story, desk.corpus)]
        told |= {story.about for story in kept}
        have: list[Filed] = []
        if old and not renew:
            # 用户不想看的几则这会儿登不出来，也要有别的补上。
            left = old.model_copy(update={"stories": kept})
            have = presented(left, desk.corpus).stories
        missing = [kind for kind in order if kind not in {s.format for s in have}]
        leads = {key for story in have for key in story.leads}
        originals = Originals(self._deps)
        drafts = await compose(originals, desk, missing, told, leads)
        fresh = await asyncio.gather(*(self._file(desk, draft) for draft in drafts))
        if renew:
            made = {story.format for story in fresh}
            kept = [story for story in kept if story.format not in made]
        return sorted([*kept, *fresh], key=lambda story: order.index(story.format))

    async def _file(self, desk: Desk, draft: Draft) -> Filed:
        if draft.figure_of:
            picture = await picture_of(self._deps, desk.corpus, draft.figure_of)
            if picture:
                draft.blocks.insert(1, picture)
        return await asyncio.to_thread(file, desk, draft)

    # ---------- 材料 ----------

    async def _desk(
        self, corpus: Corpus, pool: Pool, shown: Mapping[str, int] | None = None
    ) -> Desk:
        """摊开材料；词表匹配与打分较慢，放在工作线程里。"""
        material = recall(corpus, pool, self._sources)

        def prepare() -> Desk:
            match_topics(pool, material)
            themes = themes_of(corpus)
            judge = Judge(corpus, themes, material, today=corpus.today, shown=shown)
            return Desk(corpus, themes, material, judge, Explainer(corpus, themes))

        return await asyncio.to_thread(prepare)

    def _pool(self) -> Pool:
        return self._store.read(Pool, _POOL) or Pool()

    def _issue(self, day: str) -> Issue | None:
        with suppress(ValueError):
            date.fromisoformat(day)
            return self._store.read(Issue, f"{_FOLDER}/{day}")
        return None

    def _past(self, today: date) -> list[Past]:
        """今天以前、还需要记着讲过什么的几期，新的在前。"""
        names = [n for n in self._store.names(_FOLDER) if n < f"{_FOLDER}/{today}"]
        found = (self._store.read(Past, name) for name in reversed(names))
        return [
            past
            for past in found
            if past and (today - date.fromisoformat(past.date)).days <= _COVER_REST
        ]

    # ---------- 联网 ----------

    def _due(self, corpus: Corpus, issue: Issue) -> bool:
        """值得再联网收集一轮；上次没查全的先歇一阵。"""
        if env_flag(ENV_OFFLINE, default=False):
            return False
        since = _announced(corpus.now)
        return corpus.now - self._missed > _BACK_OFF and lacking(
            corpus, issue.queries, self._sources, self._pool(), since
        )

    async def _collect(self, tenant: str) -> None:
        """联网收集新论文，收好后换上新的书架；一样也没连上就照旧用上次的。"""
        corpus, old = await self._deps.corpus.load(tenant), self._pool()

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
        desk = await self._desk(corpus, pool)
        await enrich(await asyncio.to_thread(shortlist, desk), self._sources, report)
        async with self._writing:
            pool.filled = time.time()
            self._store.write(_POOL, pool)
        await self._compose(tenant, self._collecting)


def _finish(
    desk: Desk,
    stories: list[Filed],
    moment: Moment,
    checked: float,
    saved: Mapping[str, PaperCard],
) -> Issue:
    taken = {key for story in stories for key in story.leads}
    rows = shelves(desk, taken, quiet=moment.quiet, checked=checked)
    issue = lay_out(desk, stories, rows, moment, saved)
    issue.queries = searches(desk.themes)
    return issue


def _same(old: Issue, new: Issue) -> bool:
    """故事一则没变，语言也没变。"""
    return old.lang == new.lang and old.stories == new.stories


def _announced(now: float) -> float:
    return latest(datetime.fromtimestamp(now).astimezone()).timestamp()


def _told(today: date, past: list[Past]) -> set[str]:
    """近来讲过的事。"""
    return {
        story.about
        for each in past
        for story in each.stories
        if (today - date.fromisoformat(each.date)).days
        <= (_COVER_REST if story.format == "cover" else _REST)
    }


def _seen(corpus: Corpus, past: list[Past]) -> Counter[str]:
    """近几期的书架上各篇出现过几次；点开过的不算。"""
    marks = corpus.taste.papers
    return Counter(
        key
        for each in past[:_LATELY]
        for shelf in each.shelves
        for key in shelf.papers
        if key not in marks or not marks[key].opened_at
    )


def _material(corpus: Corpus, pool: Pool) -> str:
    """故事所依据的材料：论文和精读、联网收集到的，去掉用户不想看的。"""
    papers = [
        (p.key, p.original, p.reading.finished_at if p.reading else 0)
        for p in corpus.papers.values()
    ]
    return _digest(corpus.lang, papers, pool.filled, sorted(corpus.taste.unwanted()))


def _basis(corpus: Corpus, material: str, due: int | None) -> str:
    """排一期所依据的一切；点开过哪篇候选不算，免得回来时书架已经换了样。"""
    papers = corpus.papers.values()
    last = max(papers, key=lambda p: (max(p.opened, p.added), p.key), default=None)
    marks = [
        (key, mark.taste, mark.hidden, bool(mark.saved_at))
        for key, mark in corpus.taste.papers.items()
    ]
    directions = {
        key: each.model_dump(exclude={"hue"})
        for key, each in corpus.profile.directions.items()
    }
    homes = [(paper.key, paper.group_id) for paper in papers]
    focus = last.key if last else ""
    return _digest(material, due, homes, corpus.groups, focus, marks, directions)


def _digest(*parts: object) -> str:
    text = json.dumps(parts, ensure_ascii=False)
    return blake2b(text.encode(), digest_size=12).hexdigest()


__all__ = ["TodayService"]
