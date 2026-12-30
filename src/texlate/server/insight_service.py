"""精读与追问的后台调度：排队、逐块落盘、停止与续写。

内容每写成一块就写入任务目录的 ``insight.json``，因此离开页面、停止、失败或重启都
不丢已有内容；重启后没跑完的一律视为已停止，不会残留「进行中」。存储访问以及
「校验 + 写盘」都在事件循环线程内同步完成，中途不让出控制权，避免把结果写到换过
原文的论文上，或重建已删除任务的目录。
"""

from __future__ import annotations

import asyncio
import logging
import time
from contextlib import contextmanager, suppress
from dataclasses import dataclass, field
from functools import partial
from operator import itemgetter
from statistics import median
from typing import TYPE_CHECKING, Any, Final, Literal

from texlate.arxiv.fetch import normalize_arxiv_id
from texlate.core.fs import atomic_json
from texlate.server.common import task_file_path
from texlate.server.evidence import ExtractError, Pages, read_pages
from texlate.server.explore.corpus import published_of
from texlate.server.explore.figures import paper_figures
from texlate.server.http import _api_error, _ApiError
from texlate.server.insight_prompt import Material, neighbours
from texlate.server.insight_writer import InsightError, Scribe
from texlate.server.local_agents import AgentError
from texlate.server.paper_insight import (
    FILE_NAME,
    VERSION,
    Edition,
    InsightFile,
    holds,
    load_insight,
    repage,
    set_aside,
    stamp,
    takeaway,
)
from texlate.server.schemas.blocks import PapersBlock
from texlate.server.schemas.explore import AskTurn, PaperCard
from texlate.server.schemas.insight import (
    InsightBrief,
    InsightIndex,
    InsightKept,
    InsightPace,
    InsightReading,
    InsightState,
)
from texlate.server.store import ACTIVE_STATUSES

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable, Iterator

    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.common import AgentName
    from texlate.server.schemas.insight import InsightSource

logger = logging.getLogger(__name__)

_SOURCE = "en_pdf"
#: 批量精读同时跑几篇；追问另算，不必等在整批之后
_MAX_READINGS = 3
_MAX_ANSWERS = 2
#: 按最近几篇的用时估计要等多久
_RECENT = 5
#: 在这台电脑上还没用过这个助手时先按这个估：开发时写十到三十页的论文实测的中位数。
#: 没测过的助手不估
_USUAL: Final[dict[AgentName, InsightPace]] = {
    "claude": InsightPace(first=40, whole=60),
    "agy": InsightPace(first=78, whole=100),
}
_LIVE = ("queued", "running")
_DISK = "写不进磁盘，请先腾出一些空间"
_UNREAD = "这篇的精读一时没能从磁盘读出来，请稍后再试"
_LEFT = "写到一半时应用退出了"

_Kind = Literal["reading", "answer"]


class _Gone(Exception):  # noqa: N818 -- 控制流信号，不是错误
    """任务已删除或换了原文，结果无处可写。"""


@dataclass(slots=True)
class _Paper:
    """有作业在跑的一篇论文；此时以内存里的存档为准。"""

    file: InsightFile
    jobs: dict[_Kind, asyncio.Task[None]] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class _Glance:
    """列表里要用到的那几样：一行概况，以及写完这篇用了多久。"""

    brief: InsightBrief | None = None
    agent: str = ""
    finished_at: float = 0
    pace: InsightPace | None = None


class InsightService:
    """只能在事件循环线程使用。"""

    def __init__(self, deps: AppDeps) -> None:
        """存储此时尚未打开，只记录装配依赖。"""
        self._deps = deps
        self._slots: dict[_Kind, asyncio.Semaphore] = {
            "reading": asyncio.Semaphore(_MAX_READINGS),
            "answer": asyncio.Semaphore(_MAX_ANSWERS),
        }
        self._live: dict[str, _Paper] = {}
        self._glances: dict[str, tuple[Edition, int, _Glance]] = {}
        self._tasks: set[asyncio.Task[None]] = set()

    # ---------- 读取 ----------

    async def follow(self, row: dict[str, Any]) -> None:
        """译本重排过以后，先把存档里的页码改对，再拿去用；正在写的等写完再改。"""
        pdf = task_file_path(self._deps, row["id"], _SOURCE)
        if pdf is None or not self._behind(row):
            return
        with suppress(ExtractError, _Gone, InsightError):
            pages = Pages((await read_pages(pdf))[0])
            # 读原文的工夫里可能又有了变化，以现在的存档为准。
            if self._behind(row):
                file = self._open(row)
                repage(file, pages, row["published_rev"])
                self._save(row["id"], file)

    def state(self, row: dict[str, Any]) -> InsightState:
        """当前原文的精读、追问与进度。"""
        file = self._open(row)
        done = file.reading
        unwritten = done is None or done.legacy or self._running(row["id"], "reading")
        return InsightState(
            reading=done,
            previous=_kept(file.previous),
            draft=file.draft,
            thread=file.thread,
            papers=self._cards(row, file),
            source=self._source(row, file),
            ahead=self._ahead(row["id"], file),
            pace=self._pace(self._glance_all(row["tenant"])) if unwritten else None,
        )

    def index(self, tenant: str) -> InsightIndex:
        """全部有精读或正在精读的论文。"""
        glances = self._glance_all(tenant)
        return InsightIndex(
            papers={key: seen.brief for key, seen in glances.items() if seen.brief},
            pace=self._pace(glances),
            abreast=_MAX_READINGS,
        )

    # ---------- 操作 ----------

    def analyze(self, row: dict[str, Any], *, fresh: bool = False) -> None:
        """接着写没写完的，重写到一半的也算；已经写完的不动。``fresh`` 时从头重写。"""
        file = self._open(row)
        half = file.draft and file.draft.sections
        if self._running(row["id"], "reading") or (
            file.reading and not (fresh or half)
        ):
            return
        self._require_source(row, file)
        if file.draft is None or (fresh and file.reading):
            file.draft = InsightReading(status="queued")
        file.draft.status, file.draft.error = "queued", ""
        file.draft.started_at = time.time()
        self._start(row, file, "reading", partial(self._read, row, file, fresh=fresh))

    def restore(self, row: dict[str, Any], finished_at: float | None) -> None:
        """换成 ``finished_at`` 那时写成的一份，现在这份留着；已经是它时什么都不做。"""
        file = self._open(row)
        now, kept = file.reading, file.previous
        if now and now.finished_at == finished_at:
            return
        if kept is None or kept.finished_at != finished_at:
            raise _api_error(404, "那一份精读已经不在了", "not_found")
        swapped = {"reading": kept, "previous": now}
        try:
            self._save(row["id"], file.model_copy(update=swapped))
        except InsightError as exc:
            raise _api_error(507, _DISK, "storage_full") from exc
        file.reading, file.previous = kept, now

    def ask(self, row: dict[str, Any], question: str) -> None:
        """追问；重问刚才失败或停下的同一个问题时，写在那一轮里。"""
        if not question:
            raise _api_error(400, "请输入追问内容", "invalid_request")
        if self._running(row["id"], "answer"):
            raise _api_error(409, "上一个问题还在回答", "conflict")
        file = self._open(row)
        self._require_source(row, file)
        last = file.thread[-1] if file.thread else None
        if last and last.status in {"error", "stopped"} and last.question == question:
            last.status, last.error, last.started_at = "queued", "", time.time()
        else:
            file.thread.append(
                AskTurn(
                    question=question,
                    status="queued",
                    steps=[],
                    blocks=[],
                    followups=[],
                    started_at=time.time(),
                )
            )
        self._start(row, file, "answer", partial(self._answer, row, file))

    def stop(self, row: dict[str, Any], kind: _Kind) -> None:
        """停止精读或回答，已收到的内容保留；重写停下或没写成又不想要了，都退回上一份。"""
        file, paper = self._open(row), self._live.get(row["id"])
        job = paper.jobs.pop(kind, None) if paper else None
        if job:
            job.cancel()
        elif kind == "answer" or not (file.reading and file.draft):
            return
        _halt(file, kind)
        with suppress(_Gone, InsightError):
            self._save(row["id"], file)
        self._release(row["id"])

    async def close(self) -> None:
        """取消并等待全部作业；已落盘的内容不受影响。"""
        tasks = list(self._tasks)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self._live.clear()

    # ---------- 作业 ----------

    def _start(
        self,
        row: dict[str, Any],
        file: InsightFile,
        kind: _Kind,
        work: Callable[[], Awaitable[None]],
    ) -> None:
        """先存下这一次再开始；存不下就当没有开始过，免得写完才发现放不进去。"""
        task_id = row["id"]
        if task_id not in self._live:
            with _readable():
                set_aside(self._deps.edition(row))
        try:
            self._save(task_id, file)
        except InsightError as exc:
            _halt(file, kind)
            raise _api_error(507, _DISK, "storage_full") from exc
        paper = self._live.setdefault(task_id, _Paper(file))
        task = asyncio.create_task(self._run(task_id, paper, kind, work))
        paper.jobs[kind] = task
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _run(
        self,
        task_id: str,
        paper: _Paper,
        kind: _Kind,
        work: Callable[[], Awaitable[None]],
    ) -> None:
        """排队执行一项作业并记下结局；被停止时由 ``stop`` 收尾。"""
        try:
            async with self._slots[kind]:
                await work()
            self._finish(task_id, paper.file, kind)
        except (InsightError, AgentError, ExtractError) as exc:
            self._finish(task_id, paper.file, kind, str(exc))
        except _Gone:
            logger.info("精读结果已无处可写 task=%s", task_id)
        except Exception as exc:  # noqa: BLE001 -- 一篇出错不该带停其他篇
            # 异常文本可能夹带原文或凭据，日志只记录类型。
            logger.warning("精读失败 task=%s: %s", task_id, type(exc).__name__)
            self._finish(task_id, paper.file, kind, "没有完成，请稍后重试")
        finally:
            # 停下后可能已经重新开始，只撤下自己这一项。
            if paper.jobs.get(kind) is asyncio.current_task():
                del paper.jobs[kind]
                self._release(task_id)

    def _finish(
        self, task_id: str, file: InsightFile, kind: _Kind, error: str = ""
    ) -> None:
        """记下一项作业的结局；存不进去时，磁盘上的那份以后按停在半路处理。"""
        _settle(file, kind, error)
        with suppress(_Gone, InsightError):
            self._save(task_id, file)

    async def _read(
        self, row: dict[str, Any], file: InsightFile, *, fresh: bool
    ) -> None:
        draft, saved = file.draft, partial(self._save, row["id"], file)
        if draft is None:
            return
        draft.agent = agent = self._agent()
        draft.status, draft.stage = "running", "text"
        draft.started_at = time.time()
        saved()
        material, total = await self._gather(row, file)
        draft.pages, draft.abstract_only = total, material.abstract_only
        draft.unread = [n for n in range(1, total + 1) if n not in material.pages]
        await Scribe(material, agent, saved).read(draft, old=file.reading, fresh=fresh)

    async def _answer(self, row: dict[str, Any], file: InsightFile) -> None:
        turn, saved = file.thread[-1], partial(self._save, row["id"], file)
        turn.agent = agent = self._agent()
        turn.status = "running"
        saved()
        material, _ = await self._gather(row, file)
        await Scribe(material, agent, saved).answer(file)

    async def _gather(
        self, row: dict[str, Any], file: InsightFile
    ) -> tuple[Material, int]:
        """提取原文并挑出库里相近的论文，名片记进存档供界面显示。"""
        task_id, key = row["id"], f"task:{row['id']}"
        pdf = task_file_path(self._deps, task_id, _SOURCE)
        if pdf is None:
            reason = "找不到原文 PDF，重新翻译这篇后再试"
            raise InsightError(reason)
        (pages, total), corpus, figures = await asyncio.gather(
            read_pages(pdf),
            self._deps.corpus.load(row["tenant"]),
            paper_figures(self._deps, task_id),
        )
        related = neighbours(corpus, key)
        file.papers |= {
            k: corpus.papers[k].card for k in (key, *related) if k in corpus.papers
        }
        title = row["title"] or row["source_name"] or task_id
        abstract_only = "摘要笔记" in title or "仅摘要" in title
        return Material(key, title, pages, abstract_only, figures, related), total

    # ---------- 存档 ----------

    def _behind(self, row: dict[str, Any]) -> bool:
        """存档里的页码是不是还按以前的一版；正在写的不算。"""
        file = self._open(row)
        stale = file.version <= VERSION and file.rev != row["published_rev"]
        return stale and row["id"] not in self._live

    def _open(self, row: dict[str, Any]) -> InsightFile:
        """取一篇的存档；原文换掉以后，旧作业的结果已无处可写，一并取消。"""
        task_id, edition = row["id"], self._deps.edition(row)
        paper = self._live.get(task_id)
        if paper and holds(paper.file, edition):
            return paper.file
        if paper:
            for job in paper.jobs.values():
                job.cancel()
            del self._live[task_id]
        with _readable():
            file = load_insight(edition)
        if file is None:
            return InsightFile(rev=edition.rev, original=edition.original)
        if file.version == VERSION and not file.original and edition.original:
            file.original = edition.original
            with suppress(OSError):
                stamp(edition)
        if file.draft and file.draft.status in _LIVE:
            if file.reading and file.draft.sections:
                _settle(file, "reading", _LEFT)
            else:
                _halt(file, "reading")
        if file.thread and file.thread[-1].status in _LIVE:
            _halt(file, "answer")
        return file

    def _save(self, task_id: str, file: InsightFile) -> None:
        """仅在任务仍在且原文未换时落盘；须保持同步，校验与写入之间不得 await。"""
        row = self._deps.store.get(task_id)
        edition = self._deps.edition(row) if row else None
        # atomic_json 会按需创建父目录，目录已被删除时必须放弃写入。
        if not (edition and edition.folder.is_dir() and holds(file, edition)):
            raise _Gone
        used = {f"task:{task_id}", *_mentioned(file)}
        cards = {key: card for key, card in file.papers.items() if key in used}
        data = file.model_copy(update={"papers": cards}).model_dump(mode="json")
        try:
            atomic_json(edition.folder / FILE_NAME, data)
        except OSError as exc:
            raise InsightError(_DISK) from exc

    def _release(self, task_id: str) -> None:
        paper = self._live.get(task_id)
        if paper and not paper.jobs:
            del self._live[task_id]

    # ---------- 视图 ----------

    def _glance_all(self, tenant: str) -> dict[str, _Glance]:
        rows = self._deps.store.library.editions(tenant)
        return {row["id"]: self._glance(row) for row in rows if row["published_rev"]}

    def _glance(self, row: dict[str, Any]) -> _Glance:
        """没有作业时只在文件变化后重读；读不出来的这次先空着，不连累整个列表。"""
        task_id = row["id"]
        if task_id in self._live:
            return _glance(self._open(row))
        edition = self._deps.edition(row)
        try:
            changed = (edition.folder / FILE_NAME).stat().st_mtime_ns
            cached = self._glances.get(task_id)
            if cached is None or cached[:2] != (edition, changed):
                cached = (edition, changed, _glance(self._open(row)))
                self._glances[task_id] = cached
        except (OSError, _ApiError):
            return _Glance()
        return cached[2]

    def _pace(self, glances: dict[str, _Glance]) -> InsightPace | None:
        """各种助手快慢差得远，只看所选的这一种。"""
        agent = self._agent()
        own = [
            (seen.finished_at, seen.pace)
            for seen in glances.values()
            if seen.pace and seen.agent == agent
        ]
        recent = sorted(own, key=itemgetter(0), reverse=True)[:_RECENT]
        if not recent:
            return _USUAL.get(agent)
        return InsightPace(
            first=median(pace.first for _, pace in recent),
            whole=median(pace.whole for _, pace in recent),
        )

    def _cards(self, row: dict[str, Any], file: InsightFile) -> dict[str, PaperCard]:
        """当前论文与正文提到的论文；已经删掉的不列。"""
        aid = normalize_arxiv_id(row["arxiv_id"])[0] if row["arxiv_id"] else ""
        own = PaperCard(
            key=f"task:{row['id']}",
            arxiv_id=aid,
            task_id=row["id"],
            title=row["title"] or row["source_name"] or row["id"],
            published=published_of(aid),
        )
        cards = {}
        for key in (own.key, *_mentioned(file)):
            card = file.papers.get(key, own if key == own.key else None)
            entry = self._deps.store.get(card.task_id) if card else None
            if card and entry:
                image = f"/api/task/{entry['id']}/cover?rev={entry['published_rev']}"
                cards[key] = card.model_copy(update={"image": image})
        return cards

    def _ahead(self, task_id: str, file: InsightFile) -> int:
        """排队时前面还有几篇。"""
        if not (file.draft and file.draft.status == "queued"):
            return 0
        readings = [key for key, paper in self._live.items() if "reading" in paper.jobs]
        return readings.index(task_id) if task_id in readings else 0

    def _running(self, task_id: str, kind: _Kind) -> bool:
        paper = self._live.get(task_id)
        return paper is not None and kind in paper.jobs

    def _agent(self) -> AgentName:
        return self._deps.settings_store.load()["explore_agent"]

    def _source(self, row: dict[str, Any], file: InsightFile) -> InsightSource:
        if file.version > VERSION:
            return "newer"
        if not row["published_rev"]:
            return "pending" if row["status"] in ACTIVE_STATUSES else "failed"
        found = task_file_path(self._deps, row["id"], _SOURCE)
        return "ready" if found else "missing"

    def _require_source(self, row: dict[str, Any], file: InsightFile) -> None:
        source = self._source(row, file)
        if source == "newer":
            reason = "这篇的精读由更新版本的 TeXlate 写成，更新后才能继续"
            raise _api_error(409, reason, "conflict")
        if source != "ready":
            raise _api_error(409, "原文 PDF 尚未就绪，暂时无法精读", "conflict")


@contextmanager
def _readable() -> Iterator[None]:
    """存档一时读不出来时返回 503，不当成没有，否则下次写入就把它盖掉了。"""
    try:
        yield
    except OSError as exc:
        raise _api_error(503, _UNREAD, "not_ready") from exc


def _settle(file: InsightFile, kind: _Kind, error: str = "") -> None:
    """记下一项作业的结局；精读写完后取代上一份，失败时上一份保持原样。"""
    target = file.draft if kind == "reading" else file.thread[-1]
    if target is None:
        return
    target.status, target.error = ("error" if error else "done"), error
    target.finished_at = time.time()
    if kind == "reading" and file.draft:
        file.draft.stage, file.draft.writing = "", None
        if not error:
            file.previous = file.reading or file.previous
            file.reading, file.draft = file.draft, None


def _halt(file: InsightFile, kind: _Kind) -> None:
    """停在半路；还没写出内容，或上一份精读还在时，就当这一次没有开始过。"""
    if kind == "answer":
        file.thread[-1].status = "stopped"
    elif file.draft and file.draft.sections and file.reading is None:
        file.draft.status, file.draft.stage = "stopped", ""
        file.draft.writing = None
    else:
        file.draft = None


def _mentioned(file: InsightFile) -> list[str]:
    """精读与回答里推荐到的论文键。"""
    versions = (file.reading, file.previous, file.draft)
    readings = [reading for reading in versions if reading]
    blocks = [
        *(b for reading in readings for s in reading.sections for b in s.blocks),
        *(b for turn in file.thread for b in turn.blocks),
    ]
    picks = [item for b in blocks if isinstance(b, PapersBlock) for item in b.items]
    return list(dict.fromkeys(item.paper for item in picks))


def _kept(reading: InsightReading | None) -> InsightKept | None:
    if reading is None:
        return None
    return InsightKept(
        agent=reading.agent, finished_at=reading.finished_at, legacy=reading.legacy
    )


def _glance(file: InsightFile) -> _Glance:
    done = file.reading
    if done is None or done.first_at is None or done.finished_at is None:
        return _Glance(_brief(file))
    pace = InsightPace(
        first=done.first_at - done.started_at,
        whole=done.finished_at - done.started_at,
    )
    return _Glance(_brief(file), done.agent, done.finished_at, pace)


def _brief(file: InsightFile) -> InsightBrief | None:
    """重写时显示新的进度，否则显示已写完的那份；没写成的重写另外说明是谁、为什么。"""
    draft = file.draft
    shown = draft if draft and draft.status in _LIVE else file.reading or draft
    if shown is None:
        return None
    last = draft or shown
    return InsightBrief(
        status=shown.status,
        agent=last.agent,
        written=len(shown.sections),
        takeaway=takeaway(file.reading or shown),
        error=last.error,
        questions=len(file.thread),
        legacy=shown.legacy,
        finished_at=last.finished_at,
    )


__all__ = ["InsightService"]
