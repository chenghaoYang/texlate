"""本机数据目录：用户自己的术语表、占了多少空间，以及论文的文件在哪里。只在本机模式开放。"""

from __future__ import annotations

import asyncio
import time
from typing import TYPE_CHECKING, Final

import yaml
from fastapi import APIRouter, Depends, Request

from texlate.llm.terms.glossary import USER_GLOSSARY_NAME, load_yaml, save_yaml
from texlate.server.common import task_file_path
from texlate.server.finder import show_in_finder
from texlate.server.http import _api_error
from texlate.server.schemas.common import OkResponse
from texlate.server.schemas.local_data import (
    GlossaryTable,
    GlossaryTerm,
    StorageResponse,
)
from texlate.server.settings import server_mode
from texlate.server.storage import measure

if TYPE_CHECKING:
    from pathlib import Path

    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps


#: 在访达里选中哪一个：先看译文，没有译成时是原来的文件。
_SHOWN: Final = ("zh_pdf", "zh_docx", "zh_epub", "zh_html", "src_tar")


def _local_only() -> None:
    if server_mode() != "local":
        raise _api_error(403, "这些数据由部署方管理，这里不能查看或修改", "forbidden")


def _read_terms(path: Path) -> dict[str, str]:
    """文件可能是手写的。读不懂时报错，不当作空表，以免随后的保存把它盖掉。"""
    if not path.is_file():
        return {}
    try:
        return load_yaml(path)
    except (OSError, ValueError, TypeError, yaml.YAMLError) as e:
        mark = getattr(e, "problem_mark", None)
        where = f"第 {mark.line + 1} 行附近" if mark else "其中的内容"
        raise _api_error(
            409, f"{path.name} {where}读不懂，请先在文件里改好", "invalid_request"
        ) from e


def _table(terms: dict[str, str]) -> GlossaryTable:
    return GlossaryTable(
        terms=[
            GlossaryTerm(source=en, target="" if zh == en else zh)
            for en, zh in terms.items()
        ]
    )


def register(app: FastAPI, deps: AppDeps) -> None:
    """挂载术语表与存储端点。"""
    router = APIRouter(
        prefix="/api", tags=["local-data"], dependencies=[Depends(_local_only)]
    )
    glossary = deps.root / USER_GLOSSARY_NAME

    async def usage() -> StorageResponse:
        trashed = frozenset(deps.store.tasks.expired_trash(time.time()))
        downloads = deps.runner.source_cache().root
        return await asyncio.to_thread(measure, deps.root, downloads, trashed)

    @router.get("/glossary")
    async def glossary_get() -> GlossaryTable:
        """读取用户自己的术语表；它优先于随包词表和自动抽取的术语。"""
        return _table(_read_terms(glossary))

    @router.put("/glossary")
    async def glossary_put(payload: GlossaryTable) -> GlossaryTable:
        """整表替换，新开始的翻译按它来译；已经译好的论文不变。"""
        _read_terms(glossary)
        terms = {term.source: term.target or term.source for term in payload.terms}
        await asyncio.to_thread(save_yaml, glossary, terms)
        return _table(terms)

    @router.get("/storage")
    async def storage_get() -> StorageResponse:
        """各类内容占的空间。"""
        return await usage()

    @router.delete("/storage/downloads")
    async def storage_clear_downloads() -> StorageResponse:
        """清掉下载的 arXiv 源文件，以后需要时重新下载；正在翻译时不清。"""
        if deps.runner.inflight_task_ids():
            raise _api_error(409, "有论文正在翻译，等它结束再清理", "invalid_request")
        cache = deps.runner.source_cache()
        # 检查与改名之间不让出事件循环，刚开始的任务要么在检查前，要么看到空缓存。
        doomed = cache.set_aside()
        await asyncio.to_thread(cache.cleanup, doomed)
        return await usage()

    @router.post("/task/{task_id}/reveal")
    async def reveal(request: Request, task_id: str) -> OkResponse:
        """在访达里选中这篇的译文，没有译成时选中原来的文件；只有 Mac 上能用。"""
        deps.get_task(request, task_id)
        files = (task_file_path(deps, task_id, kind) for kind in _SHOWN)
        if (path := next(filter(None, files), None)) is None:
            raise _api_error(404, "这篇在电脑上没有文件", "not_found")
        if not await show_in_finder(path):
            raise _api_error(503, "没能打开访达", "internal")
        return OkResponse()

    app.include_router(router)
