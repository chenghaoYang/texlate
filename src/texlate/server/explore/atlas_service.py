"""星图的后台作业：论文库变了就在旧图上接着画，请助手写标注。

画一张图几百篇也只要一两秒，请求等它画完，画不完先给旧图。标注要一两分钟，是另一个作业，
其间照样看图、照样重画。作业只在内存里，重启后自然结束；没做成时旧图和旧标注都还在。只能
在事件循环线程使用。
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import replace
from typing import TYPE_CHECKING, Final

from texlate.server.explore.annotating import Progress, annotate
from texlate.server.explore.atlas import Material, Notes, Saved, draw
from texlate.server.explore.atlas_brief import gather
from texlate.server.explore.citing import citing_sentences
from texlate.server.explore.islands import islands_of
from texlate.server.explore.originals import Originals
from texlate.server.explore.storage import ExploreStore
from texlate.server.local_agents import AgentError
from texlate.server.schemas.explore import AtlasState, Edition, Job

if TYPE_CHECKING:
    from collections.abc import Mapping

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.islands import Island
    from texlate.server.explore.relations import Sentences
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.explore import Atlas, PaperCard

logger = logging.getLogger(__name__)

#: 打开星图时最多等新图这么久，还没画完就先给旧图，画完由轮询取走
_PATIENCE: Final = 1.5
_MAP: Final = "atlas"
_NOTES: Final = "atlas-notes"

_TEXT: Final = {
    "zh": {
        "drawing": "正在按现在的论文库重画",
        "undrawn": "星图没有画成，请再试一次",
        "unwritten": "标注没有写成，星图还是原来的样子。可以再试一次",
    },
    "en": {
        "drawing": "Redrawing the map for your library as it is now",
        "undrawn": "The map could not be drawn. Please try again",
        "unwritten": "The notes could not be written. The map is as it was;"
        " please try again",
    },
}


class AtlasService:
    """当前的星图和标注，与正在进行的作业。"""

    def __init__(self, deps: AppDeps) -> None:
        """存储此时尚未打开，只记录装配依赖。"""
        self._deps = deps
        self._store = ExploreStore(deps.root)
        self._saved: Saved | None = None
        self._notes: Notes | None = None
        self._drawing: asyncio.Task[None] | None = None
        self._writing: asyncio.Task[None] | None = None
        self._progress: Progress | None = None
        #: 最近一次作业没做成的原因
        self._error = ""

    async def state(self, tenant: str) -> AtlasState:
        """当前的星图；论文库变了就先接着画。一篇论文都没有时没有星图。"""
        material = await self._material(tenant)
        if not material.corpus.papers:
            return AtlasState(atlas=None, job=Job())
        saved = self._current()
        if saved is None or saved.signature != material.signature:
            await self._redraw(material)
        return self._snapshot(material.corpus.lang)

    async def refresh(self, tenant: str) -> AtlasState:
        """整体重摆一次；同一个论文库连着整理两次，第二次不再动。"""
        await self._drawn()
        material = await self._material(tenant)
        if material.corpus.papers:
            await self._redraw(material, tidy=True)
        return self._snapshot(material.corpus.lang)

    async def annotate(self, tenant: str) -> AtlasState:
        """请助手写一遍标注；已经在写时不另开始。"""
        material = await self._material(tenant)
        lang = material.corpus.lang
        if material.corpus.papers and self._writing is None:
            self._error, self._progress = "", Progress(lang)
            self._writing = asyncio.create_task(
                self._annotate(tenant, material, self._progress)
            )
        return self._snapshot(lang)

    async def close(self) -> None:
        """停下标注，等正在画的一张收尾：画图的线程停不下来，但一两秒内就会结束。"""
        if self._writing:
            self._writing.cancel()
            await asyncio.wait({self._writing})
        await self._drawn()

    def _current(self) -> Saved | None:
        if self._saved is None:
            self._saved = self._store.read(Saved, _MAP)
        return self._saved

    def _snapshot(self, lang: str) -> AtlasState:
        saved, words = self._current(), _TEXT[lang]
        job = Job()
        if self._writing and self._progress:
            job = Job(status="running", stage=self._progress.stage)
        elif self._drawing:
            job = Job(status="running", stage=words["drawing"])
        elif self._error:
            job = Job(status="error", error=self._error)
        return AtlasState(atlas=saved.atlas if saved else None, job=job)

    # ---------- 画图 ----------

    async def _redraw(self, material: Material, *, tidy: bool = False) -> None:
        """开始画，等到画完或耐心用尽；已有一张在画时等它，不另开始。"""
        if self._drawing is None:
            self._error = ""
            self._drawing = asyncio.create_task(self._draw(material, tidy=tidy))
        await asyncio.wait({self._drawing}, timeout=_PATIENCE)

    async def _drawn(self) -> None:
        """等正在画的一张画完。"""
        if self._drawing:
            await asyncio.wait({self._drawing})

    async def _draw(self, material: Material, *, tidy: bool) -> None:
        try:
            self._saved = await asyncio.to_thread(
                draw, material, self._current(), tidy=tidy
            )
            self._store.write(_MAP, self._saved)
        except Exception as exc:  # noqa: BLE001 -- 画不出来也要让旧图照常可看
            logger.warning("星图没有画成 error=%s", type(exc).__name__)
            self._error = _TEXT[material.corpus.lang]["undrawn"]
        finally:
            self._drawing = None

    # ---------- 标注 ----------

    async def _annotate(
        self, tenant: str, material: Material, progress: Progress
    ) -> None:
        corpus = material.corpus
        agent = self._deps.settings_store.load()["explore_agent"]
        try:
            atlas, islands = await asyncio.to_thread(_plain, material, self._current())
            originals = Originals(self._deps)
            chart = await gather(corpus, atlas, islands, originals)
            notes = await annotate(chart, agent, progress)
            self._store.write(_NOTES, notes)
            self._notes = notes
            await self._drawn()
            await self._redraw(await self._material(tenant))
            await self._drawn()
        except AgentError as exc:
            self._error = str(exc)
        except Exception as exc:  # noqa: BLE001 -- 写不成也要让旧图照常可看
            # 异常文本可能夹带原文，日志只记录类型。
            logger.warning("星图标注没有写成 error=%s", type(exc).__name__)
            self._error = _TEXT[corpus.lang]["unwritten"]
        finally:
            self._writing = None

    def _noted(self, lang: str) -> Notes:
        """存下的标注；是用另一种语言写的，就当没有。"""
        if self._notes is None:
            self._notes = self._store.read(Notes, _NOTES) or Notes()
        return self._notes if self._notes.lang == lang else Notes()

    # ---------- 材料 ----------

    async def _material(self, tenant: str) -> Material:
        corpus = await self._deps.corpus.load(tenant)
        return Material(
            corpus,
            self._sentences(corpus),
            self._recommended(),
            self._noted(corpus.lang),
        )

    def _sentences(self, corpus: Corpus) -> Sentences:
        """各篇译本里引用别人时说的话。"""

        def said(key: str) -> Mapping[str, str]:
            translation = corpus.papers[key].translation
            return citing_sentences(translation, corpus.lang) if translation else {}

        return said

    def _recommended(self) -> list[PaperCard]:
        """最近一期今日刊里的库外论文；没有就不放候选。"""
        names = self._store.names("editions")
        edition = self._store.read(Edition, names[-1]) if names else None
        cards = edition.papers if edition else {}
        return [card for key, card in cards.items() if key.startswith("arxiv:")]


def _plain(material: Material, old: Saved | None) -> tuple[Atlas, list[Island]]:
    """只有程序自己画的那部分，不带上一次的标注；助手照着它写。"""
    saved = draw(replace(material, notes=Notes()), old)
    return saved.atlas, islands_of(material.corpus, saved.layout.islands)


__all__ = ["AtlasService"]
