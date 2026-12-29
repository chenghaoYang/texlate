"""一篇已发布论文的源码与译块：按正文顺序对齐，供原图目录和重排阅读共用。"""

from __future__ import annotations

import json
from bisect import bisect_left
from dataclasses import dataclass, field
from functools import lru_cache
from typing import TYPE_CHECKING, Any, Final

from texlate.server._common import published_input_root
from texlate.server.reading.figures import SourceFigure, find_figures
from texlate.server.reading.inline import InlineReader
from texlate.server.reading.macros import Macro, read_macros
from texlate.server.reading.outline import Outline, read_outline
from texlate.server.reading.source import PaperSource, load_source

if TYPE_CHECKING:
    from collections.abc import Iterable
    from pathlib import Path

#: 这些译块组成正文；图注与表格文字随浮动体走，不参与定位。
_BODY_KINDS: Final = frozenset({"para", "section_title", "abstract"})


@dataclass(frozen=True, slots=True)
class PlacedChunk:
    """译块在线性源码中的位置。"""

    seq: int
    kind: str
    start: int
    end: int


@dataclass(slots=True)
class Paper:
    """解析好的源码。``chunks`` 按正文顺序排列，未被主文件引用的译块不在其中。"""

    source: PaperSource
    outline: Outline
    macros: dict[str, Macro]
    figures: list[SourceFigure]
    chunks: list[PlacedChunk]
    reader: InlineReader = field(init=False)

    def __post_init__(self) -> None:
        """建立共用命令表和标签表的行内解析器。"""
        self.reader = InlineReader(self.macros, self.outline.labels)

    def chunks_in(self, start: int, end: int) -> list[PlacedChunk]:
        """起点落在区间内的译块。"""
        first = bisect_left(self.chunks, start, key=_chunk_start)
        last = bisect_left(self.chunks, end, key=_chunk_start)
        return self.chunks[first:last]

    def body_before(self, pos: int) -> int | None:
        """``pos`` 之前最近一个正文译块的序号。"""
        index = bisect_left(self.chunks, pos, key=_chunk_start)
        return next(
            (
                c.seq
                for c in reversed(self.chunks[:index])
                if c.kind in _BODY_KINDS and c.start >= self.source.body
            ),
            None,
        )


def _chunk_start(chunk: PlacedChunk) -> int:
    return chunk.start


type _Spans = tuple[tuple[int, str, int, int, str], ...]


@lru_cache(maxsize=12)
def _parse(base: Path, main: str, spans: _Spans) -> Paper | None:
    source = load_source(base, main)
    if source is None:
        return None
    outline = read_outline(source)
    macros = read_macros(source.view)
    chunks = []
    for seq, file, start, end, kind in spans:
        at = source.locate(file, start)
        if at is not None:
            chunks.append(PlacedChunk(seq, kind, at, at + end - start))
    chunks.sort(key=_chunk_start)
    figures = find_figures(source, outline, macros)
    return Paper(source, outline, macros, figures, chunks)


def spans_of(rows: Iterable[dict[str, Any]]) -> _Spans:
    """译块行 → 可作缓存键的位置元组。"""
    return tuple(
        (r["seq"], r["src_file"], r["byte_start"], r["byte_end"], r["kind"])
        for r in rows
    )


def open_paper(folder: Path, row: dict[str, Any], spans: _Spans) -> Paper | None:
    """解析任务目录里的源码；没有 LaTeX 源码的论文返回 ``None``。

    ``base/`` 随重新取译整体换目录，译块位置也随之改变，两者一起作缓存键即可。
    """
    base = published_input_root(folder, row) / "base"
    main = str(row.get("main_tex") or "")
    return _parse(base, main, spans) if main and base.is_dir() else None


def read_translations(path: Path | None) -> dict[int, dict[str, Any]]:
    """读取发布产物 ``dual.json`` 里的双语译块 ``{seq: 行}``；缺失或损坏时为空。"""
    if path is None:
        return {}
    try:
        chunks = json.loads(path.read_text(encoding="utf-8")).get("chunks", [])
    except (OSError, ValueError, AttributeError):
        return {}
    return {c["seq"]: c for c in chunks if isinstance(c, dict) and "seq" in c}
