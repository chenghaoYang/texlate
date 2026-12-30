"""今日刊测试用具：一台装着小论文库的电脑，时间、论文库和网络都由测试拨动。"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any

from explore_library import library, outside, paper, reading, reference

from texlate.server.evidence import Pages
from texlate.server.explore import issues, today
from texlate.server.explore.alphaxiv import AlphaXiv
from texlate.server.explore.candidates import Pool
from texlate.server.explore.editor import dossier
from texlate.server.explore.originals import Originals
from texlate.server.explore.papers import PaperService
from texlate.server.explore.sources import Sources

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable
    from pathlib import Path

    import pytest

    from texlate.server.explore.candidates import Report
    from texlate.server.explore.corpus import Corpus, LibraryPaper
    from texlate.server.schemas.explore import Edition, PaperFigure, TodayState

#: 周三上午十点：当天的新论文已经公布
NOW = datetime(2026, 12, 30, 10).astimezone()
_DOUBT = "增益可能主要来自更密的标签，未必来自选择器。"


def papers() -> list[LibraryPaper]:
    """三篇讲投机解码的，头两篇有五条相同的参考文献。"""
    refs = tuple(
        reference(
            f"DraftRoot{i}: Speculative Decoding", f"2504.1000{i}", mentions=9 - i
        )
        for i in range(5)
    )
    return [
        paper("a", "TreeDraft: Trees", "spec", refs=refs, reading=reading()),
        paper("b", "LineDraft: Lines", "spec", refs=refs, reading=reading()),
        paper("c", "NodeDraft: Nodes", "spec", reading=reading(_DOUBT), age=30),
    ]


class Desktop:
    """一台装着小论文库的电脑：时间、论文库和网络都由测试拨动。"""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.corpus = library(*papers(), groups={})
        self.now = NOW
        self.saved: dict[str, Any] = {"explore_daily": False, "explore_agent": "claude"}
        self.sources = Sources()
        self.loads: Callable[[], Awaitable[None]] | None = None
        self.start()

    def start(self) -> None:
        """打开应用；再调用一次就是重新启动。"""
        deps = SimpleNamespace(
            root=self.root,
            corpus=SimpleNamespace(load=self._load),
            settings_store=SimpleNamespace(load=lambda: self.saved),
        )
        self.today = today.TodayService(deps, self.sources)  # ty: ignore[invalid-argument-type] -- 只用到这几样
        self.papers = PaperService(deps, self.sources, self.today.shown)  # ty: ignore[invalid-argument-type] -- 同上

    def clock(self) -> float:
        """服务看到的时间：跟着 ``now`` 走，每看一次过去一毫秒。"""
        self.now += timedelta(milliseconds=1)
        return self.now.timestamp()

    async def _load(self, _tenant: str) -> Corpus:
        if self.loads:
            await self.loads()
        self.corpus.now = self.now.timestamp()
        return self.corpus

    async def read(self, day: str = "") -> TodayState:
        return await self.today.read("local", day)

    async def edition(self) -> Edition:
        state = await self.read()
        assert state.edition is not None
        return state.edition

    async def settled(self) -> TodayState:
        """等后台的事都做完再读。"""
        while (state := await self.read()).job.status == "running":  # noqa: ASYNC110 -- 界面也是这样轮询的
            await asyncio.sleep(0.01)
        return state


class Net:
    """假的收集过程：停在 ``gate`` 上，直到测试放行。"""

    def __init__(self, desktop: Desktop, monkeypatch: pytest.MonkeyPatch) -> None:
        self.gate, self.begun = asyncio.Event(), asyncio.Event()
        self.rounds = 0
        self.connected = True
        self.cards = [
            outside(f"2612.0000{i}", f"NewDraft{i}: Trees", "spec") for i in range(4)
        ]
        self.desktop = desktop
        monkeypatch.delenv("TEXLATE_OFFLINE")
        monkeypatch.setattr(today, "gather", self._gather)
        monkeypatch.setattr(today, "enrich", self._enrich)
        monkeypatch.setattr(today, "trace", self._trace)
        monkeypatch.setattr(today, "lacking", self._lacking)
        reachable = property(lambda _: self.connected)
        monkeypatch.setattr(AlphaXiv, "reachable", reachable)

    @staticmethod
    def _lacking(
        _corpus: Corpus, _groups: object, _sources: object, pool: Pool, since: float
    ) -> bool:
        return pool.filled < since

    async def _gather(
        self,
        corpus: Corpus,
        _themes: object,
        _sources: object,
        old: Pool,
        report: Report,
        **_since: float,
    ) -> Pool:
        self.rounds += 1
        report("arxiv", 0.1)
        self.begun.set()
        await self.gate.wait()
        if not self.connected:
            return old.model_copy()
        self.desktop.sources._remember(self.cards)  # noqa: SLF001 -- 假装联网查到
        return Pool(at=corpus.now, fresh=[card.arxiv_id for card in self.cards])

    async def _enrich(self, *_args: object) -> None: ...

    async def _trace(self, *_args: object) -> bool:
        return False


def switched_on(root: Path, monkeypatch: pytest.MonkeyPatch) -> Desktop:
    """开着的电脑：没有联网，每篇论文的原文都是同一页，没有表格，时间由它自己走。用完要关掉。"""

    async def pages(*_args: object) -> Pages:
        return Pages({3: "TreeDraft is 2x faster than plain decoding."})

    async def no_tables(*_args: object) -> list[object]:
        return []

    async def no_picture(*_args: object) -> None: ...

    async def no_figures(*_args: object) -> list[PaperFigure]:
        return []

    monkeypatch.setenv("TEXLATE_OFFLINE", "1")
    monkeypatch.setattr(Originals, "pages", pages)
    monkeypatch.setattr(Originals, "tables", no_tables)
    monkeypatch.setattr(issues, "picture_of", no_picture)
    monkeypatch.setattr(dossier, "paper_figures", no_figures)
    machine = Desktop(root)
    for module in (issues, today):
        monkeypatch.setattr(module, "time", SimpleNamespace(time=machine.clock))
    return machine
