"""提问的后台调度：排队、逐块落盘、停止、接着写、删除与恢复。

一次只回答一问，其余排队。内容每写成一块就存盘，所以停止、失败或重启都不丢已有的块；
重启后没答完的一律视为已停止，不会残留「进行中」。只能在事件循环线程使用。
"""

from __future__ import annotations

import asyncio
import logging
import secrets
import time
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from texlate.server.explore.ask import Answering, AskError, mentioned
from texlate.server.explore.cards import dressed, library_cards
from texlate.server.explore.excerpt import clip
from texlate.server.explore.originals import Originals
from texlate.server.explore.outside import is_outside, unified
from texlate.server.explore.shelf import Desk
from texlate.server.explore.storage import ExploreStore
from texlate.server.explore.suggest import suggestions
from texlate.server.explore.threads import FOLDER, KEPT, Record
from texlate.server.http import _api_error
from texlate.server.local_agents import AgentError
from texlate.server.schemas.explore import AskList, AskThread

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.sources import Sources
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.explore import AskRequest, AskSummary, PaperCard

logger = logging.getLogger(__name__)

_TITLE: Final = 16
_UNFINISHED: Final = {
    "zh": "没有答完，请重试",
    "en": "The answer was not finished. Please retry",
}


@dataclass(frozen=True, slots=True)
class _Entry:
    """一段对话的概要，常驻内存；完整内容用到时才从盘上读。"""

    summary: AskSummary
    questions: tuple[str, ...]
    #: 各问一起读过的几篇
    read: tuple[frozenset[str], ...]
    deleted: bool

    @classmethod
    def of(cls, record: Record) -> _Entry:
        asked = tuple(turn.question for turn in record.talk.turns)
        plans = [work.plan for work in record.work if work.plan]
        read = tuple(frozenset(pick.paper for pick in plan.papers) for plan in plans)
        return cls(record.summary, asked, read, record.deleted_at is not None)


class AskService:
    """全部对话与正在进行的回答。"""

    def __init__(self, deps: AppDeps, arxiv: Callable[[], Sources]) -> None:
        """存储此时尚未打开，只记录装配依赖；``arxiv`` 用到时才取。"""
        self._deps = deps
        self._arxiv = arxiv
        self._originals = Originals(deps)
        self._store = ExploreStore(deps.root)
        self._index: dict[str, _Entry] = {}
        self._opened = False
        #: 有回答在跑或排队的对话，此时以内存里的存档为准
        self._live: dict[str, Record] = {}
        self._queue: list[str] = []
        self._job: tuple[str, asyncio.Task[None]] | None = None

    # ---------- 读取 ----------

    async def threads(self, tenant: str) -> AskList:
        """未删除的对话，最近的在前，附上提问建议。"""
        return await self._list(await self._open(tenant))

    async def thread(self, tenant: str, thread_id: str) -> AskThread:
        """一段对话的当前内容。"""
        corpus = await self._open(tenant)
        return _view(self._record(thread_id), corpus)

    # ---------- 操作 ----------

    async def ask(self, tenant: str, body: AskRequest) -> AskThread:
        """发起提问或追问，排队等候回答；每一问各自限定论文，不限定就看全库。

        限定的可以是库外的 arXiv 论文，只读它的摘要；已经删掉的记进 ``missing``。
        """
        corpus = await self._open(tenant)
        chosen = unified(body.scope, corpus)
        scope = [key for key in chosen if key in corpus.papers or is_outside(key)]
        if chosen and not scope:
            raise _api_error(400, "选的论文已经不在库里", "invalid_request")
        if body.thread_id:
            record = self._record(body.thread_id)
        else:
            record = Record(
                talk=AskThread(
                    id=secrets.token_hex(6),
                    title=clip(body.question, _TITLE),
                    scope=[],
                    turns=[],
                    papers={},
                    updated_at=0,
                )
            )
        record.talk.papers |= self._cards(scope, corpus)
        missing = [key for key in chosen if key not in scope]
        record.add(body.question, scope=scope, web=body.web, missing=missing)
        self._enqueue(tenant, record)
        return _view(record, corpus)

    async def resume(self, tenant: str, thread_id: str) -> AskThread:
        """接着写停下或失败的最后一轮，已经写好的块保留。"""
        corpus = await self._open(tenant)
        record = self._record(thread_id)
        if not record.reopen():
            raise _api_error(409, "这一轮没有停下，不用接着写", "conflict")
        self._enqueue(tenant, record)
        return _view(record, corpus)

    async def stop(self, tenant: str, thread_id: str) -> AskThread:
        """停下这段对话里没答完的回答，已收到的内容保留。"""
        corpus = await self._open(tenant)
        record = self._record(thread_id)
        self._halt(record)
        return _view(record, corpus)

    async def delete(self, tenant: str, thread_id: str) -> AskList:
        """从列表里拿掉一段对话；一个月内可以恢复。"""
        corpus = await self._open(tenant)
        record = self._record(thread_id)
        self._halt(record)
        record.deleted_at = time.time()
        self._save(record)
        return await self._list(corpus)

    async def restore(self, tenant: str, thread_id: str) -> AskList:
        """恢复删掉的对话。"""
        corpus = await self._open(tenant)
        record = self._record(thread_id, deleted=True)
        record.deleted_at = None
        self._save(record)
        return await self._list(corpus)

    async def close(self) -> None:
        """停下正在进行的回答并等它收尾；已经写好的块都已落盘。"""
        job = self._job
        for record in list(self._live.values()):
            self._halt(record)
        if job:
            await asyncio.gather(job[1], return_exceptions=True)

    # ---------- 排队 ----------

    def _enqueue(self, tenant: str, record: Record) -> None:
        thread_id = record.talk.id
        self._live[thread_id] = record
        self._save(record)
        self._queue.append(thread_id)
        self._next(tenant)

    def _next(self, tenant: str) -> None:
        """没有回答在进行时，开始排在最前的一问。"""
        if self._job or not self._queue:
            return
        thread_id = self._queue.pop(0)
        task = asyncio.create_task(self._run(tenant, self._live[thread_id]))
        self._job = (thread_id, task)

        def done(_: asyncio.Task[None]) -> None:
            self._job = None
            if thread_id not in self._queue:
                self._live.pop(thread_id, None)
            self._next(tenant)

        task.add_done_callback(done)

    async def _run(self, tenant: str, record: Record) -> None:
        """回答这段对话里最早排队的一问，并记下结局；被停止时由 ``_halt`` 收尾。"""

        def keep() -> None:
            record.touch()
            self._save(record)

        agent = self._deps.settings_store.load()["explore_agent"]
        turn, error, lang = record.begin(agent), "", "zh"
        keep()
        try:
            corpus = await self._deps.corpus.load(tenant)
            lang = corpus.lang
            await Answering(
                Desk(self._deps, self._originals, self._arxiv()),
                corpus,
                record,
                turn,
                agent=agent,
                saved=keep,
            ).run()
        except (AgentError, AskError) as exc:
            error = str(exc)
        except Exception as exc:  # noqa: BLE001 -- 一问失败不能让后面排队的都停下
            # 异常文本可能夹带原文，日志只记录类型。
            logger.warning("提问没有答完 error=%s", _cause(exc))
            error = _UNFINISHED[lang]
        if turn.status == "running":
            record.finish(turn, "error" if error else "done", error)
            keep()

    def _halt(self, record: Record) -> None:
        """停下这段对话里排队的和正在跑的。"""
        thread_id = record.talk.id
        self._queue = [other for other in self._queue if other != thread_id]
        if self._job and self._job[0] == thread_id:
            self._job[1].cancel()
        else:
            self._live.pop(thread_id, None)
        if record.halt():
            record.touch()
            self._save(record)

    # ---------- 存档 ----------

    async def _open(self, tenant: str) -> Corpus:
        """首次使用时读一遍全部存档；返回当前的论文库。"""
        if not self._opened:
            found = await asyncio.to_thread(self._load)
            if not self._opened:
                self._index, self._opened = found, True
        return await self._deps.corpus.load(tenant)

    def _load(self) -> dict[str, _Entry]:
        """上次没答完的记为已停止，删掉太久的清理掉。"""
        index: dict[str, _Entry] = {}
        for name in self._store.names(FOLDER):
            record = self._store.read(Record, name)
            if record is None or not record.talk.turns:
                continue
            if record.deleted_at and record.deleted_at < time.time() - KEPT:
                self._store.delete(name)
                continue
            # 程序没来得及收尾就退出了，最后一次存盘就是停下的时候。
            if record.halt(at=record.talk.updated_at):
                self._store.write(name, record)
            index[record.talk.id] = _Entry.of(record)
        return index

    def _record(self, thread_id: str, *, deleted: bool = False) -> Record:
        """取一段对话；没有，或删没删除与所要的不符时报 404。"""
        entry = self._index.get(thread_id)
        if entry and entry.deleted == deleted:
            record = self._live.get(thread_id) or self._store.read(
                Record, f"{FOLDER}/{thread_id}"
            )
            if record is not None:
                return record
        raise _api_error(404, f"没有找到对话{thread_id}", "not_found")

    def _save(self, record: Record) -> None:
        self._store.write(f"{FOLDER}/{record.talk.id}", record)
        self._index[record.talk.id] = _Entry.of(record)

    def _cards(self, keys: Iterable[str], corpus: Corpus) -> dict[str, PaperCard]:
        """几篇论文的名片；库外的只用已经存下的，没有就等取到摘要时再补。"""
        known = self._arxiv().known
        cards = {
            key: corpus.papers[key].card
            if key in corpus.papers
            else known(key.removeprefix("arxiv:"))
            for key in keys
        }
        return {key: card for key, card in cards.items() if card}

    async def _list(self, corpus: Corpus) -> AskList:
        shown = [entry for entry in self._index.values() if not entry.deleted]
        shown.sort(key=lambda entry: entry.summary.updated_at, reverse=True)
        asked = {question for entry in shown for question in entry.questions}
        covered = {papers for entry in shown for papers in entry.read}
        # 上百篇的库要算零点一秒，放在工作线程里，不耽误别的请求。
        found = await asyncio.to_thread(suggestions, corpus, asked, covered)
        return AskList(
            threads=[entry.summary for entry in shown],
            suggestions=found,
            papers=library_cards(
                corpus, {key for each in found for key in each.papers}
            ),
        )


def _cause(exc: BaseException) -> str:
    """异常的类型；几件事同时做时，取出里面真正的那个。"""
    while isinstance(exc, BaseExceptionGroup):
        exc = exc.exceptions[0]
    return type(exc).__name__


def _view(record: Record, corpus: Corpus) -> AskThread:
    """发给界面的对话；名片按现在的论文库重取。"""
    talk = record.talk
    plans = [work.plan for work in record.work if work.plan]
    used = {pick.paper for plan in plans for pick in plan.papers}
    used |= {*talk.scope} | {key for turn in talk.turns for key in turn.missing}
    used |= mentioned([block for turn in talk.turns for block in turn.blocks])
    owned = corpus.owned()
    return talk.model_copy(
        update={
            "papers": {
                key: dressed(corpus, _current(card, corpus, owned))
                for key, card in talk.papers.items()
                if key in used
            }
        }
    )


def _current(card: PaperCard, corpus: Corpus, owned: dict[str, str]) -> PaperCard:
    """一张名片现在的样子：删掉的论文只留题目，库外的后来收进库就能打开。"""
    if card.key in corpus.papers:
        return corpus.papers[card.key].card
    if card.key in owned:
        task_id = corpus.papers[owned[card.key]].card.task_id
        return card.model_copy(update={"task_id": task_id})
    if card.task_id:
        return card.model_copy(update={"task_id": "", "image": ""})
    return card


__all__ = ["AskService"]
