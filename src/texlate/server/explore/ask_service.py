"""提问的后台调度：排队、逐块落盘、停止、接着写、删除与恢复。

一次只回答一问，其余排队。内容每写成一块就存盘，所以停止、失败或重启都不丢已有的块；
重启后没答完的一律视为已停止，不会残留「进行中」。磁盘写不进去时，新的一问不开始，正在
答的停下并说明原因。哪一段的存档读不出来，就只有那一段打不开，存档原样留着。只能在事件
循环线程使用。
"""

from __future__ import annotations

import asyncio
import errno
import logging
import secrets
import time
from contextlib import suppress
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Final

from texlate.core.fs import UnreadableError
from texlate.server.explore.ask import Answering, AskError, mentioned
from texlate.server.explore.candidates import recall_one
from texlate.server.explore.cards import dressed
from texlate.server.explore.excerpt import clip
from texlate.server.explore.originals import Originals
from texlate.server.explore.outside import is_outside, unified
from texlate.server.explore.shelf import Desk
from texlate.server.explore.storage import ExploreStore
from texlate.server.explore.suggest import suggestions, suggestions_about
from texlate.server.explore.threads import FOLDER, KEPT, Record
from texlate.server.http import _api_error, _ApiError
from texlate.server.local_agents import AgentError
from texlate.server.schemas.explore import AskIdeas, AskList, AskSummary, AskThread

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Sequence

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.sources import Sources
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.explore import AskRequest, PaperCard

logger = logging.getLogger(__name__)

_TITLE: Final = 16
_UNFINISHED: Final = {
    "zh": "没有答完，请重试",
    "en": "The answer was not finished. Please retry",
}
_FULL: Final = {
    "zh": "写不进磁盘，请先腾出一些空间",
    "en": "Could not write to the disk. Please free some space first",
}
#: 存档读不出来的几种常见原因
_UNREAD: Final = {
    errno.EACCES: "没有读取它的权限",
    errno.EPERM: "没有读取它的权限",
    errno.EMFILE: "打开的文件太多，请过一会儿再试",
    errno.ENFILE: "打开的文件太多，请过一会儿再试",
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

    @classmethod
    def unreadable(cls, thread_id: str, at: float) -> _Entry:
        """存档读不出来的一段：只知道有它，和它最后一次存盘的时间。"""
        row = AskSummary(
            id=thread_id, title="", turns=0, status="unreadable", updated_at=at
        )
        return cls(row, (), (), deleted=False)

    @property
    def lost(self) -> bool:
        return self.summary.status == "unreadable"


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
        #: 有回答在跑、在排队，或者最后没能存进盘的对话，此时以内存里的存档为准
        self._live: dict[str, Record] = {}
        self._queue: list[str] = []
        self._job: tuple[str, asyncio.Task[bool]] | None = None

    # ---------- 读取 ----------

    async def threads(self, tenant: str) -> AskList:
        """未删除的对话，最近的在前，附上提问建议。"""
        return await self._list(await self._open(tenant))

    async def thread(self, tenant: str, thread_id: str) -> AskThread:
        """一段对话的当前内容。"""
        corpus = await self._open(tenant)
        return _view(self._record(thread_id), corpus)

    async def ideas(self, tenant: str, scope: Sequence[str]) -> AskIdeas:
        """围着选中的几篇能问什么，认不出的跳过；没有选就是全库的那份。"""
        corpus = await self._open(tenant)
        if not scope:
            return await self._ideas(corpus)
        chosen = self._cards(unified(scope, corpus), corpus)
        return await self._ideas(corpus, [*chosen.values()])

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
        cards = self._cards(scope, corpus)
        missing = [key for key in chosen if key not in scope]

        def add(to: Record) -> None:
            to.talk.papers |= cards
            to.add(body.question, scope=scope, web=body.web, missing=missing)

        self._enqueue(tenant, record, add)
        return _view(record, corpus)

    async def resume(self, tenant: str, thread_id: str) -> AskThread:
        """接着写停下或失败的最后一轮，已经写好的块保留。"""
        corpus = await self._open(tenant)
        record = self._record(thread_id)
        if not record.broken_off:
            raise _api_error(409, "这一轮没有停下，不用接着写", "conflict")
        self._enqueue(tenant, record, Record.reopen)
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
        record, now = self._record(thread_id), time.time()
        self._halt(record)
        self._change(record, lambda it: setattr(it, "deleted_at", now))
        return await self._list(corpus)

    async def restore(self, tenant: str, thread_id: str) -> AskList:
        """恢复删掉的对话。"""
        corpus = await self._open(tenant)
        record = self._record(thread_id, deleted=True)
        self._change(record, lambda it: setattr(it, "deleted_at", None))
        return await self._list(corpus)

    async def close(self) -> None:
        """停下正在进行的回答并等它收尾；已经写好的块都已落盘。"""
        job = self._job
        for record in list(self._live.values()):
            self._halt(record)
        if job:
            await asyncio.gather(job[1], return_exceptions=True)

    # ---------- 排队 ----------

    def _enqueue(
        self, tenant: str, record: Record, change: Callable[[Record], None]
    ) -> None:
        """``change`` 给这段对话添上或重开一问，存下以后排队。"""
        self._change(record, change)
        self._live[record.talk.id] = record
        self._queue.append(record.talk.id)
        self._next(tenant)

    def _next(self, tenant: str) -> None:
        """没有回答在进行时，开始排在最前的一问。"""
        if self._job or not self._queue:
            return
        thread_id = self._queue.pop(0)
        task = asyncio.create_task(self._run(tenant, self._live[thread_id]))
        self._job = (thread_id, task)

        def done(ended: asyncio.Task[bool]) -> None:
            self._job = None
            unsaved = not (ended.cancelled() or ended.exception()) and ended.result()
            if not unsaved and thread_id not in self._queue:
                self._live.pop(thread_id, None)
            self._next(tenant)

        task.add_done_callback(done)

    async def _run(self, tenant: str, record: Record) -> bool:
        """回答这段对话里最早排队的一问，并记下结局；被停止时由 ``_halt`` 收尾。

        结局没能存进盘时返回真，此时答到的内容和原因只在内存里。
        """

        def keep() -> None:
            record.touch()
            try:
                self._save(record)
            except OSError as exc:
                raise AskError(_FULL[lang]) from exc

        agent = self._deps.settings_store.load()["explore_agent"]
        turn, error, lang = record.begin(agent), "", "zh"
        try:
            keep()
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
        except Exception as exc:  # noqa: BLE001 -- 一问失败不能让后面排队的都停下
            cause = _cause(exc)
            error = _UNFINISHED[lang]
            if isinstance(cause, AgentError | AskError):
                error = str(cause)
            else:
                # 异常文本可能夹带原文，日志只记录类型。
                logger.warning("提问没有答完 error=%s", type(cause).__name__)
        if turn.status != "running":
            return False
        place = record.place(turn)
        record.finish(turn, "error" if error else "done", error)
        try:
            keep()
        except AskError as exc:
            ended = record.talk.turns[place]
            ended.status, ended.error = "error", str(exc)
            self._index[record.talk.id] = _Entry.of(record)
            return True
        return False

    def _halt(self, record: Record) -> None:
        """停下这段对话里排队的和正在跑的；都没有就不动。"""
        if not record.halt():
            return
        thread_id = record.talk.id
        self._queue = [other for other in self._queue if other != thread_id]
        if self._job and self._job[0] == thread_id:
            self._job[1].cancel()
        else:
            self._live.pop(thread_id, None)
        record.touch()
        # 存不进去也照样停下；盘上那份读出来时按停下处理。
        with suppress(OSError):
            self._save(record)

    # ---------- 存档 ----------

    async def _open(self, tenant: str) -> Corpus:
        """首次使用时读一遍全部存档，读不出来的以后每次再试；返回当前的论文库。"""
        lost = [key for key, entry in self._index.items() if entry.lost]
        if lost or not self._opened:
            found = await asyncio.to_thread(self._load, lost if self._opened else None)
            known = {key: it for key, it in self._index.items() if not it.lost}
            self._index, self._opened = found | known, True
        return await self._deps.corpus.load(tenant)

    def _load(self, wanted: Iterable[str] | None) -> dict[str, _Entry]:
        """读这几段的存档，不给就读全部；删掉太久的清理掉。"""
        if wanted is None:
            wanted = [name.split("/")[1] for name in self._store.names(FOLDER)]
        index: dict[str, _Entry] = {}
        for thread_id in wanted:
            name = f"{FOLDER}/{thread_id}"
            if (at := self._store.saved_at(name)) is None:
                continue
            try:
                record = self._read(thread_id)
            except _ApiError:
                index[thread_id] = _Entry.unreadable(thread_id, at)
                continue
            if record.deleted_at and record.deleted_at < time.time() - KEPT:
                self._store.delete(name)
            else:
                index[record.talk.id] = _Entry.of(record)
        return index

    def _record(self, thread_id: str, *, deleted: bool = False) -> Record:
        """取一段对话；没有，或删没删除与所要的不符时报 404。"""
        entry = self._index.get(thread_id)
        if entry and entry.deleted == deleted:
            if live := self._live.get(thread_id):
                return live
            if self._store.saved_at(f"{FOLDER}/{thread_id}") is not None:
                return self._read(thread_id)
        raise _api_error(404, f"没有找到对话{thread_id}", "not_found")

    def _read(self, thread_id: str) -> Record:
        """从盘上读一段对话，没答完的记为已停止；读不出来时说明原因，存档不动。"""
        name, why = f"{FOLDER}/{thread_id}", "内容不完整，或是更新的版本写下的"
        try:
            record = self._store.read(Record, name)
        except UnreadableError as exc:
            code = getattr(exc.__cause__, "errno", None)
            record, why = None, _UNREAD.get(code, "磁盘没有把它读出来")
        if record is None or not record.talk.turns:
            path = _shown(self._store.root / f"{name}.json")
            text = f"这段对话读不出来：{why}。存档没有动过，还在{path}"
            raise _api_error(500, text, "internal")
        record.halt(at=record.talk.updated_at)
        return record

    def _change(self, record: Record, change: Callable[[Record], None]) -> None:
        """改一段对话：先存下改好的一份，存得进去才算数，不会留下一半的改动。"""
        trial = record.model_copy(deep=True)
        change(trial)
        try:
            self._store.write(f"{FOLDER}/{trial.talk.id}", trial)
        except OSError as exc:
            raise _api_error(507, _FULL["zh"], "storage_full") from exc
        change(record)
        self._index[record.talk.id] = _Entry.of(record)

    def _save(self, record: Record) -> None:
        """存下这段对话；存不进盘时，列表里也已经是现在的样子。"""
        self._index[record.talk.id] = _Entry.of(record)
        self._store.write(f"{FOLDER}/{record.talk.id}", record)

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
        shown = [entry.summary for entry in self._index.values() if not entry.deleted]
        shown.sort(key=lambda summary: summary.updated_at, reverse=True)
        ideas = await self._ideas(corpus)
        return AskList(
            threads=shown, suggestions=ideas.suggestions, papers=ideas.papers
        )

    async def _ideas(
        self, corpus: Corpus, chosen: Sequence[PaperCard] | None = None
    ) -> AskIdeas:
        """能问什么，问过的不再出现；论文多时要比较一会儿，放在工作线程里。"""
        shown = [entry for entry in self._index.values() if not entry.deleted]
        asked = {question for entry in shown for question in entry.questions}
        covered = {papers for entry in shown for papers in entry.read}
        if chosen is None:
            found = await asyncio.to_thread(suggestions, corpus, asked, covered)
        else:
            alone = chosen[0] if len(chosen) == 1 else None
            material = (
                recall_one(corpus, alone, self._arxiv())
                if alone and is_outside(alone.key)
                else None
            )
            found = await asyncio.to_thread(
                suggestions_about, corpus, chosen, asked, covered, material
            )
        named = {key for idea in found for key in idea.papers}
        cards = {card.key: card for card in chosen or ()}
        cards |= self._cards(named - cards.keys(), corpus)
        return AskIdeas(
            suggestions=found,
            papers={key: dressed(corpus, cards[key]) for key in named},
        )


def _shown(path: Path) -> str:
    """给人看的路径，个人目录写作 ``~``。"""
    home = Path.home()
    return f"~/{path.relative_to(home)}" if path.is_relative_to(home) else str(path)


def _cause(exc: BaseException) -> BaseException:
    """几件事同时做时，取出里面真正的那个异常。"""
    while isinstance(exc, BaseExceptionGroup):
        exc = exc.exceptions[0]
    return exc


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
