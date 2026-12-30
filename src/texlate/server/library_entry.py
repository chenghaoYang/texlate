"""论文库每篇的条目：双语目录、页数与章节位置、参考文献。

解析一篇约需四十毫秒，几百篇就要等十几秒。条目存成译稿旁的 ``library.json``，重启后直接
读取；重新发布、改了题名、对位缓存后来才生成，或解析代码变了，才重新解析。
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import logging
import math
import time
from functools import partial
from pathlib import Path
from typing import TYPE_CHECKING, Any, Final

from pydantic import BaseModel, ValidationError

from texlate.core.fs import UnreadableError, atomic_write
from texlate.server.common import confine_task_path, src_tar_path
from texlate.server.explore.references import (
    Reference,
    count_mentions,
    read_references,
)
from texlate.server.library_index import build_paper
from texlate.server.library_place import Outline, read_outline
from texlate.server.schemas.library import LibraryPaper

if TYPE_CHECKING:
    from collections.abc import Iterable

    from texlate.server.routers.deps import AppDeps

log = logging.getLogger(__name__)

#: 存在译稿旁边的文件名
FILE_NAME: Final = "library.json"


def _fingerprint() -> str:
    """解析代码的指纹。代码改过，照旧代码存下的条目就不再使用，不必记得手动升版本。"""
    here = Path(__file__).parent
    files = [
        here / "reader" / "bibexport.py",
        here / "library_index.py",
        here / "library_place.py",
        here / "explore" / "references.py",
        here / "schemas" / "library.py",
        *sorted((here / "reading").glob("*.py")),
    ]
    digest = hashlib.sha256(b"".join(path.read_bytes() for path in files))
    return digest.hexdigest()[:16]


_RULES: Final = _fingerprint()


class Entry(BaseModel):
    """一篇论文里不随用户操作变化的内容，以及解析时依据的代码、修订与题名。"""

    rules: str
    rev: int
    title: str
    #: 解析时已有对位缓存；没有就给不出章节位置
    located: bool
    paper: LibraryPaper
    outline: Outline
    references: tuple[Reference, ...]


def _made_from(row: dict[str, Any]) -> tuple[str, int, str]:
    """现在解析这篇会依据的代码、修订与题名。"""
    title = str(row["title"] or row["source_name"] or "")
    return _RULES, row["published_rev"], title


def _located(dual: Path | None) -> bool:
    return dual is not None and dual.with_name("seqpos.json").is_file()


class EntryLoader:
    """各处共用的条目读取器，只能在事件循环线程使用。"""

    def __init__(self, deps: AppDeps) -> None:
        """记录装配依赖；首次 ``load`` 时才读取数据。"""
        self._deps = deps
        self._held: dict[str, Entry] = {}
        self._lock = asyncio.Lock()

    async def load(
        self, rows: Iterable[dict[str, Any]], *, within: float = math.inf
    ) -> dict[str, Entry]:
        """已发布的各任务的条目：存着的一次读完，其余逐篇解析。还没发布的没有条目。

        ``within`` 是最多用来解析的秒数，到时先返回已有的，剩下的由下一次调用接着解析。
        """
        wanted = {row["id"]: row for row in rows if row["published_rev"]}
        async with self._lock:
            found = await asyncio.to_thread(self._stored, wanted)
            self._held |= found
        until = time.monotonic() + within
        for tid, row in wanted.items():
            if tid in found:
                continue
            if time.monotonic() >= until:
                break
            # 每次只占用一篇的时间：几处同时要的时候共用进度，谁都不用等别人全部读完
            async with self._lock:
                found |= await asyncio.to_thread(self._stored, {tid: row})
                if tid not in found:
                    chunks = self._deps.store.library.headings(tid)
                    source = src_tar_path(self._deps, tid)
                    found[tid] = await asyncio.to_thread(
                        self._parse, row, chunks, source
                    )
                self._held[tid] = found[tid]
        return found

    def _dual(self, row: dict[str, Any]) -> Path | None:
        path = row.get("path")
        return confine_task_path(self._deps.task_dir(row["id"]), path) if path else None

    def _stored(self, rows: dict[str, dict[str, Any]]) -> dict[str, Entry]:
        """内存或磁盘里仍然有效的条目。"""
        out = {}
        for tid, row in rows.items():
            entry = self._held.get(tid)
            # 带着章节位置的条目不会再变，不必每次都去看磁盘
            if entry is None or not entry.located:
                dual = self._dual(row)
                entry = entry or _read(dual)
                if entry and not entry.located and _located(dual):
                    continue
            if entry and (entry.rules, entry.rev, entry.title) == _made_from(row):
                out[tid] = entry
        return out

    def _parse(
        self, row: dict[str, Any], chunks: list[dict[str, Any]], source: Path | None
    ) -> Entry:
        """解析一篇并存到译稿旁边，写不进去只是下次再解析。

        出错的那篇只给题名，也不存盘：别的论文照常，它等下次启动或重新发布后再试。文件
        一时读不出来的不用等，下一次 ``load`` 就重新解析。
        """
        dual = self._dual(row)
        rules, rev, title = _made_from(row)
        made = partial(Entry, rev=rev, title=title, located=_located(dual))
        blank = partial(
            made, paper=LibraryPaper(), outline=Outline({}, {}), references=()
        )
        try:
            paper = build_paper(self._deps.task_dir(row["id"]), row, chunks)
            entry = made(
                rules=rules,
                paper=paper,
                outline=read_outline(dual, paper.sections),
                references=read_references(source, count_mentions(dual)),
            )
        except UnreadableError as error:
            log.warning("%s task=%s", error, row["id"])
            return blank(rules="")
        except Exception:
            log.exception("论文读不出来，论文库里先只有题名 task=%s", row["id"])
            return blank(rules=rules)
        # 上传的 PDF 什么也没读到，多半是工具还没装或一时太慢，等下次启动再试
        unread = row["kind"] == "upload_pdf" and not (paper.abstract or paper.sections)
        if dual is not None and not unread:
            with contextlib.suppress(OSError):
                atomic_write(dual.with_name(FILE_NAME), entry.model_dump_json())
        return entry


def _read(dual: Path | None) -> Entry | None:
    """译稿旁存着的条目；没有、写坏或字段对不上时为 ``None``。"""
    if dual is None:
        return None
    try:
        return Entry.model_validate_json(dual.with_name(FILE_NAME).read_bytes())
    except (OSError, ValidationError):
        return None
