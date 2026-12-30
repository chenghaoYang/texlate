"""一篇已发布论文的源码与译块：按正文顺序对齐，供原图目录和重排阅读共用。"""

from __future__ import annotations

import json
from bisect import bisect_left, bisect_right
from dataclasses import dataclass, field
from functools import lru_cache
from typing import TYPE_CHECKING, Any, Final

from texlate.core.fs import read_saved
from texlate.server._common import published_input_root
from texlate.server.reading.environments import EnvSpec, read_environments
from texlate.server.reading.figures import (
    SourceFigure,
    adopt_boxes,
    find_drawn,
    find_figures,
)
from texlate.server.reading.fragments import is_citation, understands
from texlate.server.reading.inline import InlineReader
from texlate.server.reading.limits import time_limit
from texlate.server.reading.macros import Macro, read_macros
from texlate.server.reading.outline import Outline, read_outline
from texlate.server.reading.references import cites_in_text
from texlate.server.reading.source import PaperSource, load_source

if TYPE_CHECKING:
    from collections.abc import Iterable
    from contextlib import AbstractContextManager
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
    environments: dict[str, EnvSpec]
    chunks: list[PlacedChunk]
    #: 译块序号 → 位置。
    placed: dict[int, PlacedChunk] = field(init=False)
    reader: InlineReader = field(init=False)
    _figures: list[SourceFigure] | None = field(init=False, default=None)
    _drawn: list[SourceFigure] | None = field(init=False, default=None)

    def __post_init__(self) -> None:
        """建立按序号的索引，以及共用命令、环境和标签表的行内解析器。"""
        self.placed = {chunk.seq: chunk for chunk in self.chunks}
        self.reader = InlineReader(
            self.macros,
            self.outline.labels,
            self.environments,
            cites_in_text(self.source),
        )

    def limit(self) -> AbstractContextManager[None]:
        """接着读这篇论文时的时限，见 ``limits``。"""
        return time_limit((self.source.root, self.source.main))

    @property
    def figures(self) -> list[SourceFigure]:
        """插图。找图比读文字慢得多，用到时才找。"""
        if self._figures is None:
            self._figures = find_figures(self.source, self.outline, self.macros)
        return self._figures

    @property
    def drawn(self) -> list[SourceFigure]:
        """含有图片或绘图、排不成文字的表格与算法。"""
        if self._drawn is None:
            self._drawn = find_drawn(self.source, self.outline, self.macros)
        return self._drawn

    def chunks_in(self, start: int, end: int) -> list[PlacedChunk]:
        """起点落在区间内的译块。"""
        first = bisect_left(self.chunks, start, key=_chunk_start)
        last = bisect_left(self.chunks, end, key=_chunk_start)
        return self.chunks[first:last]

    def chunk_at(self, pos: int) -> PlacedChunk | None:
        """盖住 ``pos`` 的译块。"""
        index = bisect_right(self.chunks, pos, key=_chunk_start) - 1
        found = self.chunks[index] if index >= 0 else None
        return found if found and pos < found.end else None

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
    environments = read_environments(f"{source.packages}\n{source.view}")
    outline = read_outline(source, environments)
    adopt_boxes(source.view, outline, environments)
    chunks = [
        PlacedChunk(seq, kind, *_without_blank_lines(source, *at))
        for seq, file, start, end, kind in spans
        if (at := source.span(file, start, end))
    ]
    chunks.sort(key=_chunk_start)
    counted = {f"the{name}" for name in outline.counts}
    return Paper(
        source=source,
        outline=outline,
        macros={n: m for n, m in own_macros(source).items() if n not in counted},
        environments=environments,
        chunks=chunks,
    )


def _without_blank_lines(source: PaperSource, start: int, end: int) -> tuple[int, int]:
    """译块的区间，不含末尾的空行。

    段落里有要展开的自定义命令时，译块会把后面的空行也带上，照原样用，前后两段就分不开。
    """
    text = source.shown[start:end]
    kept = len(text.rstrip())
    return start, start + kept if text.count("\n", kept) > 1 else end


def own_macros(source: PaperSource) -> dict[str, Macro]:
    r"""论文自己的命令。

    宏包里只取能直接替换、又不与通用命令同名的，版式命令不算；把 ``\cite`` 改成
    ``\citep`` 这样的引文设置例外。
    """
    shared = {
        name: macro
        for name, macro in read_macros(source.packages).items()
        if macro.simple
        and "@" not in name + macro.body
        and (not understands(name) or _renames_citation(name, macro))
    }
    return shared | read_macros(source.view)


def _renames_citation(name: str, macro: Macro) -> bool:
    return is_citation(name) and is_citation(macro.body.strip().removeprefix("\\"))


def spans_of(rows: Iterable[dict[str, Any]]) -> _Spans:
    """译块行 → 可作缓存键的位置元组。"""
    return tuple(
        (r["seq"], r["src_file"], r["byte_start"], r["byte_end"], r["kind"])
        for r in rows
    )


def reading_order(
    base: Path, main: str, rows: Iterable[dict[str, Any]]
) -> dict[int, int]:
    """译块序号 → 它在正文里的位置；没有 LaTeX 源码时为空，未被主文件引用的译块不在其中。"""
    with time_limit((base.resolve(), main)):
        source = load_source(base, main)
    if source is None:
        return {}
    return {
        seq: at[0]
        for seq, file, start, end, _ in spans_of(rows)
        if (at := source.span(file, start, end))
    }


def has_source(folder: Path, row: dict[str, Any]) -> bool:
    """有没有 LaTeX 源码，也就是能不能重排。"""
    return bool(row.get("main_tex")) and _source_dir(folder, row).is_dir()


def _source_dir(folder: Path, row: dict[str, Any]) -> Path:
    return published_input_root(folder, row) / "base"


def open_paper(folder: Path, row: dict[str, Any], spans: _Spans) -> Paper | None:
    """解析任务目录里的源码；没有 LaTeX 源码的论文返回 ``None``，读不完时抛 ``TooComplexError``。

    ``base/`` 随重新取译整体换目录，译块位置也随之改变，两者一起作缓存键即可。
    """
    if not has_source(folder, row):
        return None
    base, main = _source_dir(folder, row).resolve(), str(row["main_tex"])
    with time_limit((base, main)):
        return _parse(base, main, spans)


def read_translations(path: Path | None) -> dict[int, dict[str, Any]]:
    """读取发布产物 ``dual.json`` 里的双语译块 ``{seq: 行}``；缺失或损坏时为空。

    一时读不出来抛 ``UnreadableError``，免得把没有译文的样子当真存下来。
    """
    text = read_saved(path, "译文") if path else None
    if text is None:
        return {}
    try:
        chunks = json.loads(text).get("chunks", [])
    except (ValueError, AttributeError):
        return {}
    return {c["seq"]: c for c in chunks if isinstance(c, dict) and "seq" in c}
