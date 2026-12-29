"""研究星图接口。

图由本机画，几百篇也只要一两秒：打开星图时发现论文库变了，就在旧图上接着画，画不完先给
旧图。作业只在内存里，重启后自然结束；画图失败时旧图照常可看。
"""

from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING, Final

from fastapi import Request  # noqa: TC002

from texlate.server._common import confine_task_path
from texlate.server.explore.atlas import Material, Saved, draw
from texlate.server.explore.citing import citing_sentences
from texlate.server.explore.storage import ExploreStore
from texlate.server.http import _api_error
from texlate.server.routers.explore import require_local
from texlate.server.schemas.explore import AtlasAction, AtlasState, Edition, Job

if TYPE_CHECKING:
    from collections.abc import Mapping

    from fastapi import FastAPI

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.relations import Sentences
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.explore import PaperCard

logger = logging.getLogger(__name__)

#: 打开星图时最多等新图这么久，还没画完就先给旧图，画完由轮询取走
_PATIENCE: Final = 1.5
_DOCUMENT: Final = "atlas"

_TEXT: Final = {
    "zh": {
        "drawing": "正在按现在的论文库重画",
        "failed": "星图没有画成，请再试一次",
    },
    "en": {
        "drawing": "Redrawing the map for your library as it is now",
        "failed": "The map could not be drawn. Please try again",
    },
}


class _AtlasService:
    """画图的后台作业与结果，只在事件循环线程里使用。"""

    def __init__(self, deps: AppDeps) -> None:
        self._deps = deps
        self._store = ExploreStore(deps.root)
        self._saved: Saved | None = None
        self._drawing: asyncio.Task[None] | None = None
        self._failed = False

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
        if self._drawing:
            await asyncio.wait({self._drawing})
        material = await self._material(tenant)
        if material.corpus.papers:
            await self._redraw(material, tidy=True)
        return self._snapshot(material.corpus.lang)

    async def close(self) -> None:
        """等正在画的一张收尾：工作线程停不下来，但一两秒内就会结束。"""
        if self._drawing:
            await asyncio.gather(self._drawing, return_exceptions=True)

    def _current(self) -> Saved | None:
        if self._saved is None:
            self._saved = self._store.read(Saved, _DOCUMENT)
        return self._saved

    def _snapshot(self, lang: str) -> AtlasState:
        saved, words = self._current(), _TEXT[lang]
        job = Job()
        if self._drawing:
            job = Job(status="running", stage=words["drawing"])
        elif self._failed:
            job = Job(status="error", error=words["failed"])
        return AtlasState(atlas=saved.atlas if saved else None, job=job)

    async def _redraw(self, material: Material, *, tidy: bool = False) -> None:
        """开始画，等到画完或耐心用尽；已有一张在画时等它，不另开始。"""
        if self._drawing is None:
            self._drawing = asyncio.create_task(self._draw(material, tidy=tidy))
        await asyncio.wait({self._drawing}, timeout=_PATIENCE)

    async def _draw(self, material: Material, *, tidy: bool) -> None:
        try:
            self._saved = await asyncio.to_thread(
                draw, material, self._current(), tidy=tidy
            )
            self._store.write(_DOCUMENT, self._saved)
            self._failed = False
        except Exception as exc:  # noqa: BLE001 -- 画不出来也要让旧图照常可看
            logger.warning("星图没有画成 error=%s", type(exc).__name__)
            self._failed = True
        finally:
            self._drawing = None

    async def _material(self, tenant: str) -> Material:
        corpus = await self._deps.corpus.load(tenant)
        return Material(corpus, self._sentences(corpus), self._recommended())

    def _sentences(self, corpus: Corpus) -> Sentences:
        """各篇译本里引用别人时说的话。"""

        def said(key: str) -> Mapping[str, str]:
            row = corpus.papers[key].row
            dual = confine_task_path(self._deps.task_dir(row["id"]), row["path"] or "")
            rev = int(row["published_rev"])
            return citing_sentences(dual, rev, corpus.lang) if dual else {}

        return said

    def _recommended(self) -> list[PaperCard]:
        """最近一期今日刊里的库外论文；没有就不放候选。"""
        names = self._store.names("editions")
        edition = self._store.read(Edition, names[-1]) if names else None
        cards = edition.papers if edition else {}
        return [card for key, card in cards.items() if key.startswith("arxiv:")]


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册星图读取与更新。"""
    service = _AtlasService(deps)
    app.state.atlas_service = service

    @app.get("/api/explore/atlas")
    async def explore_atlas(request: Request) -> AtlasState:
        """读取星图；论文库有变化时顺带更新。"""
        return await service.state(require_local(deps, request))

    @app.post("/api/explore/atlas")
    async def explore_atlas_edit(request: Request, body: AtlasAction) -> AtlasState:
        """重算布局，或让本机助手命名星群。"""
        tenant = require_local(deps, request)
        if body.action == "refresh":
            return await service.refresh(tenant)
        raise _api_error(503, "助手标注尚未就绪", "not_ready")


async def aclose(app: FastAPI) -> None:
    """停止后台作业；须在 ``store.close()`` 之前调用。"""
    service: _AtlasService | None = getattr(app.state, "atlas_service", None)
    if service is not None:
        await service.close()
