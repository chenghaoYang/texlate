"""论文原图目录：从 LaTeX 源码找出插图，配上双语图注与正文位置。

源码里没有图片文件的图（TikZ 画的、文字拼的）从原文 PDF 裁出来，整张算一幅。目录只量
尺寸，图片在第一次被请求时才转换，并存进任务目录里可随时重建的缓存。
"""

from __future__ import annotations

import asyncio
import hashlib
import re
from collections import Counter, OrderedDict
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final

from texlate.server._common import published_input_root, task_file_path
from texlate.server.reading.crop import Cropper
from texlate.server.reading.inline import plain
from texlate.server.reading.limits import TooComplexError
from texlate.server.reading.pages import letters
from texlate.server.reading.paper import (
    Paper,
    open_paper,
    read_translations,
    spans_of,
)
from texlate.server.reading.render import DRAWING, Box, measure, output_size, render
from texlate.server.schemas.explore import FigureImage, PaperFigure

if TYPE_CHECKING:
    from pathlib import Path

    from texlate.server.reading.figures import Graphic, SourceFigure
    from texlate.server.routers.deps import AppDeps

_CACHED_PAPERS: Final = 32
#: 能直接放进地址的编号：3、A1、2.4、S3。
_NUMBER: Final = re.compile(r"[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*")
_slots = asyncio.Semaphore(3)
_measuring = ThreadPoolExecutor(max_workers=4, thread_name_prefix="figure")


@dataclass(frozen=True, slots=True)
class Panel:
    """一张可显示的子图。"""

    graphic: Graphic
    box: Box
    size: tuple[int, int]


@dataclass(frozen=True, slots=True)
class CatalogFigure:
    """目录里的一张图，或一个只能当图片显示的表格、算法。

    ``id`` 会写进长期保存的文章里，所以取自论文自己的编号；没有编号或编号重复时取图注
    （没有图注就取图片文件名）的哈希。目录里多出或少掉别的图，它都不变。表格与算法的
    ``id`` 前面带着种类，不会和图的编号相撞。
    """

    id: str
    figure: SourceFigure
    panels: tuple[Panel, ...]
    #: 整张从原文 PDF 裁下来，图里的文字都已经在图片上。
    whole: bool = False


_catalogs: OrderedDict[tuple[str, int], list[CatalogFigure]] = OrderedDict()


def build_catalog(paper: Paper, original: Path | None) -> list[CatalogFigure]:
    """给每张图编号并量出尺寸；没有一张能显示的图不进目录。

    ``original`` 是原文 PDF；没有它时，只列出有图片文件的图。
    """
    with paper.limit():
        every = [*paper.figures, *paper.drawn]
    panels = list(_measuring.map(_panels, every))
    short = [
        figure
        for figure, found in zip(every, panels, strict=True)
        if figure.caption and (figure.drawn or len(found) < len(figure.graphics))
    ]
    whole: dict[int, Panel] = {}
    if original and short:
        crop = Cropper(paper, original).crop_figure
        for figure, graphic in zip(short, _measuring.map(crop, short), strict=True):
            if graphic and (panel := _panel(graphic)):
                whole[id(figure)] = panel
    out: list[CatalogFigure] = []
    for name, figure, found in zip(_names(paper, every), every, panels, strict=True):
        if panel := whole.get(id(figure)):
            out.append(CatalogFigure(name, figure, (panel,), whole=True))
        elif found:
            out.append(CatalogFigure(name, figure, found))
    return out


def _names(paper: Paper, figures: list[SourceFigure]) -> list[str]:
    """给全部图取 id，包括这次没能取到图片的，免得它们以后出现时挤掉别人的。"""
    counts = Counter((figure.kind, figure.number) for figure in figures)
    names: list[str] = []
    for figure in figures:
        name = figure.number
        if counts[figure.kind, name] > 1 or not _NUMBER.fullmatch(name):
            name = _fingerprint(figure, paper.source.text)
        if figure.kind != "figure":
            name = f"{figure.kind}-{name}"
        repeat = names.count(name)
        names.append(f"{name}-{repeat + 1}" if repeat else name)
    return names


def _fingerprint(figure: SourceFigure, text: str) -> str:
    """只用源码里的字母和数字，不受命令解析规则变化的影响。"""
    if figure.caption:
        words = letters(text[figure.caption.start : figure.caption.end])
    else:
        words = " ".join(graphic.path.name for graphic in figure.graphics)
    return "x" + hashlib.sha256(words.encode()).hexdigest()[:10]


def _panels(figure: SourceFigure) -> tuple[Panel, ...]:
    return tuple(filter(None, map(_panel, figure.graphics)))


def _panel(graphic: Graphic) -> Panel | None:
    box = measure(graphic)
    return Panel(graphic, box, output_size(graphic, box)) if box else None


async def load_catalog(
    deps: AppDeps, row: dict[str, Any]
) -> tuple[Paper | None, list[CatalogFigure]]:
    """读取一篇论文的源码与原图目录，按发布修订复用；源码读不完时抛 ``TooComplexError``。"""
    task_id, rev = str(row["id"]), int(row.get("published_rev") or 0)
    if not rev:
        return None, []
    spans = spans_of(deps.store.chunks.all_chunks(task_id))
    paper = await asyncio.to_thread(open_paper, deps.task_dir(task_id), row, spans)
    if paper is None:
        return None, []
    key = (task_id, rev)
    if key not in _catalogs:
        original = task_file_path(deps, task_id, "en_pdf")
        _catalogs[key] = await asyncio.to_thread(build_catalog, paper, original)
        while len(_catalogs) > _CACHED_PAPERS:
            _catalogs.popitem(last=False)
    _catalogs.move_to_end(key)
    return paper, _catalogs[key]


async def paper_figures(deps: AppDeps, task_id: str) -> list[PaperFigure]:
    """按正文顺序列出一篇论文的原图；没有源码、源码读不完或无法转换的图不列出。"""
    row = deps.store.get(task_id)
    if row is None:
        return []
    with suppress(TooComplexError):
        paper, catalog = await load_catalog(deps, row)
        if paper is not None and catalog:
            dual = task_file_path(deps, task_id, "dual_json")
            return await asyncio.to_thread(_described, paper, catalog, row, dual)
    return []


def _described(
    paper: Paper, catalog: list[CatalogFigure], row: dict[str, Any], dual: Path | None
) -> list[PaperFigure]:
    """目录里的插图，配上双语图注。"""
    translated = read_translations(dual)
    task_id, rev = str(row["id"]), int(row["published_rev"])
    with paper.limit():
        return [
            _describe(entry, paper, translated, task_id, rev)
            for entry in catalog
            if entry.figure.kind == "figure"
        ]


def _describe(
    entry: CatalogFigure,
    paper: Paper,
    translated: dict[int, dict[str, Any]],
    task_id: str,
    rev: int,
) -> PaperFigure:
    figure = entry.figure
    caption = caption_zh = ""
    seq = None
    if figure.caption:
        start, end = figure.caption.start, figure.caption.end
        caption = plain(paper.reader.read(paper.source.text[start:end]))
        chunk = next(iter(paper.chunks_in(start, end)), None)
        if chunk:
            seq = chunk.seq
            row = translated.get(seq, {})
            zh = str(row.get("zh") or "")
            caption_zh = plain(paper.reader.read(zh, row.get("ph"), "zh"))
    return PaperFigure(
        id=entry.id,
        label=figure.number,
        caption=caption,
        caption_zh=caption_zh,
        seq=seq,
        after_seq=paper.body_before(figure.start),
        images=[
            FigureImage(
                url=image_url(task_id, entry.id, index, rev), width=width, height=height
            )
            for index, (width, height) in enumerate(p.size for p in entry.panels)
        ],
    )


def image_url(task_id: str, figure_id: str, index: int, rev: int) -> str:
    """图片地址；带上修订号与画法的版本，浏览器可以一直缓存。"""
    return f"/api/task/{task_id}/figures/{figure_id}/{index}?rev={rev}&v={DRAWING}"


async def figure_image(
    deps: AppDeps, row: dict[str, Any], figure_id: str, index: int
) -> Path | None:
    """取一张子图的图片文件，首次访问时转换；图不存在或转换失败时返回 ``None``。"""
    _, catalog = await load_catalog(deps, row)
    entry = next((e for e in catalog if e.id == figure_id), None)
    if entry is None or not 0 <= index < len(entry.panels):
        return None
    panel = entry.panels[index]
    folder = published_input_root(deps.task_dir(str(row["id"])), row) / "figures"
    target = folder / _cache_name(panel)
    ready = next(
        (p for s in (".png", ".jpg") if (p := target.with_suffix(s)).is_file()), None
    )
    if ready:
        return ready
    async with _slots:
        return await asyncio.to_thread(render, panel.graphic, panel.box, target)


def _cache_name(panel: Panel) -> str:
    """缓存文件名随画法、源文件内容、页码、裁剪和输出尺寸变化。"""
    stat = panel.graphic.path.stat()
    key = (DRAWING, panel.graphic.path.name, stat.st_size, stat.st_mtime_ns)
    key += (panel.graphic.page, panel.graphic.trim, panel.size)
    return hashlib.sha256(repr(key).encode()).hexdigest()[:24] + ".png"
