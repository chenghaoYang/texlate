"""库内论文的原文：按页取出文字供检索与核对引文，最近用过的留在内存里；也读其中的表格。"""

from __future__ import annotations

import asyncio
from collections import OrderedDict
from contextlib import suppress
from typing import TYPE_CHECKING, Final

from texlate.server._common import task_file_path
from texlate.server.evidence import ExtractError, Pages, read_pages
from texlate.server.explore.tables import read_tables
from texlate.server.reading.limits import TooComplexError

if TYPE_CHECKING:
    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.tables import Table
    from texlate.server.routers.deps import AppDeps

#: 一篇约几百 KB；一次全库综述要用到二三十篇
_KEPT: Final = 40
#: 同时提取几篇的文字，每篇要起两个进程
_AT_ONCE: Final = 4


class Originals:
    """只在事件循环线程使用；同一篇重新发布后自动重读。"""

    def __init__(self, deps: AppDeps) -> None:
        """记下装配依赖，用到哪篇才读哪篇。"""
        self._deps = deps
        self._pages: OrderedDict[tuple[str, int], Pages] = OrderedDict()
        self._slots = asyncio.Semaphore(_AT_ONCE)

    async def pages(self, paper: LibraryPaper) -> Pages | None:
        """一篇的分页原文；没有原文 PDF 或提取不出文字时为 ``None``。"""
        task_id = str(paper.row["id"])
        key = (task_id, int(paper.row["published_rev"]))
        if key not in self._pages:
            pdf = task_file_path(self._deps, task_id, "en_pdf")
            if pdf is None:
                return None
            try:
                async with self._slots:
                    found, _ = await read_pages(pdf)
            except ExtractError:
                return None
            self._pages[key] = Pages(found)
            while len(self._pages) > _KEPT:
                self._pages.popitem(last=False)
        self._pages.move_to_end(key)
        return self._pages[key]

    async def tables(self, paper: LibraryPaper) -> list[Table]:
        """一篇正文里的表格；没有源码，或者一时读不出来时为空。"""
        task_id = str(paper.row["id"])
        chunks = self._deps.store.chunks.all_chunks(task_id)
        folder = self._deps.task_dir(task_id)
        dual = task_file_path(self._deps, task_id, "dual_json")
        with suppress(TooComplexError, OSError):
            return await asyncio.to_thread(read_tables, folder, paper.row, chunks, dual)
        return []


__all__ = ["Originals"]
