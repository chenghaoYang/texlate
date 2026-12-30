"""请助手写今天这一期的作业：一天写一次，写到哪一步、没写成的原因都记着。

本机编排的一期先给用户看，写好了才换上；没写成就留着本机的，说清原因，不换别家助手，也不自动
重试。经过存在 ``explore/writing.json``，重新打开应用以后据此不再重写。
"""

from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING, Final

from pydantic import BaseModel

from texlate.server.explore.editor.chief import edit
from texlate.server.explore.editor.dossier import Archive
from texlate.server.explore.originals import Originals
from texlate.server.explore.storage import ExploreStore
from texlate.server.local_agents import LABELS, AgentError
from texlate.server.schemas.explore import Job

if TYPE_CHECKING:
    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.edition import Issue
    from texlate.server.explore.issues import Issues
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.common import AgentName

logger = logging.getLogger(__name__)

_LOG: Final = "writing"
#: 一天里自动开头这么多次；写到一半总被打断的，等用户自己点
_STARTS: Final = 2
#: 论文库里至少有这么多篇，才够写一期
_ENOUGH: Final = 4
#: 定题和写稿各占多少进度
_CHOSEN, _WRITTEN = 0.15, 0.95

_TEXT: Final = {
    "zh": {
        "choosing": "{name}正在挑今天的题目",
        "writing": "{name}正在写{total}则，已写好{done}则",
        "few": "论文库里的论文还太少，写不出一期。先添加几篇，再让它写",
        "stale": "写的时候论文库或界面语言换过了，写好的没有用上",
        "failed": "撰写时出了错",
    },
    "en": {
        "choosing": "{name} is choosing today’s topics",
        "writing": "{name} is writing {total} stories, {done} done",
        "few": "There are too few papers in your library for an issue. Add a few more"
        " first",
        "stale": "Your library or the interface language changed in the meantime, so"
        " what was written could not be used",
        "failed": "Something went wrong while it was being written",
    },
}


class Attempt(BaseModel):
    """最近一次请助手写的经过。"""

    date: str = ""
    agent: str = ""
    #: 开了几次头：写到一半关掉应用的，下次打开从头再写
    starts: int = 0
    #: 写成了、没写成，或者用户要看本机编排的：今天不再自动写
    closed: bool = False
    #: 没写成的原因
    error: str = ""


class Writing:
    """只能在事件循环线程里使用。"""

    def __init__(self, deps: AppDeps, issues: Issues, laying: asyncio.Lock) -> None:
        """``laying`` 是编排各期共用的锁，换上写好的一期时要拿着它。"""
        self._deps, self._issues, self._laying = deps, issues, laying
        self._store = ExploreStore(deps.root)
        self._task: asyncio.Task[None] | None = None
        self._agent: AgentName = "claude"
        #: 写好了几则、一共几则；还没定题时一共为 0
        self._count = (0, 0)

    @property
    def running(self) -> bool:
        """正在写。"""
        return self._task is not None

    def due(self, corpus: Corpus, issue: Issue, agent: AgentName) -> bool:
        """今天该不该自动写：论文够多，还没写过，也没有写坏过；换了助手的可以再写。"""
        last = self._last(issue.date)
        tried = last.agent == agent and (last.closed or last.starts >= _STARTS)
        return len(corpus.papers) >= _ENOUGH and not (issue.agent or tried)

    def start(self, tenant: str, agent: AgentName, *, again: bool = False) -> None:
        """在后台写；``again`` 为真时换一批题目重写。"""
        self._agent, self._count = agent, (0, 0)
        self._task = asyncio.create_task(self._run(tenant, again=again))

    async def stop(self) -> None:
        """停下来，已经写好的几则也不要；没有在写时什么也不做。"""
        if task := self._task:
            task.cancel()
            await asyncio.wait({task})

    def close(self, day: str, agent: AgentName) -> None:
        """用户要看本机编排的：这一天不再自动写。"""
        self._note(Attempt(date=day, agent=agent, closed=True))

    def job(self, day: str, lang: str) -> Job | None:
        """写到哪一步，或者 ``day`` 那天为什么没写成；都没有时为空。"""
        words, (done, total) = _TEXT[lang], self._count
        if self._task:
            stage = words["writing" if total else "choosing"]
            told = stage.format(name=LABELS[self._agent], total=total, done=done)
            share = done / total if total else 0
            progress = _CHOSEN + (_WRITTEN - _CHOSEN) * share if total else _CHOSEN / 2
            return Job(status="running", stage=told, progress=round(progress, 2))
        error = self._last(day).error
        return Job(status="error", error=error) if error else None

    # ---------- 后台 ----------

    async def _run(self, tenant: str, *, again: bool) -> None:
        """写一期，记下写成了没有。中途关掉应用的只留下开过头，下次打开再写。"""
        note = Attempt(agent=self._agent, closed=True)
        lang = "zh"
        try:
            corpus = await self._deps.corpus.load(tenant)
            lang, note.date = corpus.lang, str(corpus.today)
            last = self._last(note.date)
            note.starts = last.starts + 1 if last.agent == note.agent else 1
            self._note(note.model_copy(update={"closed": False}))
            note.error = await self._write(tenant, corpus, again=again)
        except AgentError as exc:
            note.error = str(exc)
        except Exception as exc:  # noqa: BLE001 -- 写坏了也要留着本机编排的一期
            # 异常文本可能夹带论文内容，日志只记录类型。
            logger.warning("助手撰写今日刊时出错: %s", type(exc).__name__)
            note.error = _TEXT[lang]["failed"]
        finally:
            self._task = None
        self._note(note)

    async def _write(self, tenant: str, corpus: Corpus, *, again: bool) -> str:
        """写好并换上，返回没有换上的原因。"""
        words = _TEXT[corpus.lang]
        if len(corpus.papers) < _ENOUGH:
            return words["few"]
        desk, task = await self._issues.assign(corpus, again=again)
        archive = Archive(self._deps, Originals(self._deps), desk)
        copy = await edit(archive, task, self._agent, self._reached)
        async with self._laying:
            now = await self._deps.corpus.load(tenant)
            used = await self._issues.adopt(now, copy, task.moment.day)
        return "" if used else words["stale"]

    def _reached(self, done: int, total: int) -> None:
        self._count = (done, total)

    def _last(self, day: str) -> Attempt:
        """这一天写过没有；上次写的是别的日子时，当作还没写过。"""
        last = self._store.read(Attempt, _LOG)
        return last if last and last.date == day else Attempt()

    def _note(self, attempt: Attempt) -> None:
        self._store.write(_LOG, attempt)


__all__ = ["Writing"]
