r"""校样：论文还在翻译时，按正文先后切成一页页，给出原文和已经译好的文字。

重排文档要等译本发布才有双语译块，翻译途中直接取库里的。占位符不入库，按任务自己的
设置重新解析一遍源码得到。这里的页只为翻看而切，与 PDF 的分页无关；它们只取决于原文，
翻译进行中不会变。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from functools import lru_cache
from typing import TYPE_CHECKING, Any, Final, NamedTuple

from texlate.core.models import PH_RX
from texlate.pipeline.config import front_matter_of
from texlate.pipeline.tex.artifacts import ph_frag_map_for_scans
from texlate.pipeline.tex.base import parse_base
from texlate.server.common import published_input_root
from texlate.server.reading.environments import CODE, PSEUDOCODE, TABULARS
from texlate.server.reading.front import read_front
from texlate.server.reading.inline import InlineReader, plain
from texlate.server.reading.limits import TooComplexError
from texlate.server.reading.paper import open_paper, spans_of
from texlate.server.store import row_json

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator, Mapping
    from pathlib import Path

    from texlate.server.reading.environments import Span
    from texlate.server.reading.paper import Paper, PlacedChunk

#: 一页容纳的英文字符数，按 web/src/home/home.css 里那一页的字号与行距算。
_ROOM: Final = 1700
#: 题目、标题与图表除文字外还占的高度，折算成字符。
_SPACE: Final = {"title": 500, "heading": 150, "figure": 520, "table": 520}
#: 剩下的地方放不下一段、但已经用掉这么多时才换页，免得留下大片空白。
_FULL: Final = 0.6
#: 没有源码可查时，各种译块按什么显示。
_KINDS: Final = {
    "para": "para",
    "abstract": "abstract",
    "section_title": "heading",
    "caption": "figure",
}
_ITEM: Final = re.compile(r"\\item\s*(?:\[[^\]]*\])?\s*$")
_NOTE: Final = re.compile(r"\\(?:footnote(?:text)?|thanks)\s*(?:\[[^\]]*\])?\s*\{\s*$")
#: 看译块前面这么多字符，判断它是不是列表的一项或脚注。
_BEFORE: Final = 80


class _Part(NamedTuple):
    """要显示的一项。"""

    kind: str
    number: str
    row: dict[str, Any]

    @property
    def size(self) -> int:
        """占一页里多少地方。"""
        return len(self.row["src_text"]) + _SPACE.get(self.kind, 0)


@dataclass(slots=True)
class _Page:
    """一页：其中全部译块，以及要显示的几项。"""

    rows: list[dict[str, Any]] = field(default_factory=list)
    parts: list[_Part] = field(default_factory=list)

    @property
    def used(self) -> int:
        """已经用掉的地方。"""
        return sum(part.size for part in self.parts)

    @property
    def share(self) -> float:
        """译好的比例，按原文长度计。"""
        whole = sum(len(row["src_text"]) for row in self.rows)
        done = sum(len(row["src_text"]) for row in self.rows if _settled(row))
        return round(done / whole, 3) if whole else 1.0


def read_proof(
    folder: Path,
    row: dict[str, Any],
    chunks: list[dict[str, Any]],
    page: int | None = None,
) -> dict[str, Any]:
    """一页校样，形状见 ``schemas/translate.py``；``page`` 为空时给出正译到的那一页。

    ``chunks`` 是库里的译块行。没有译块的论文没有校样，``pages`` 为空。
    """
    try:
        paper = open_paper(folder, row, spans_of(chunks))
    except TooComplexError:  # 照没有源码的论文办，译块按库里的先后显示
        paper = None
    marks = _marks(folder, row) if paper else {}
    reader = paper.reader if paper else InlineReader()
    pages = _paginate(_in_order(paper, chunks))
    shares = [each.share for each in pages]
    at = _current(shares) if page is None else max(0, min(page, len(pages) - 1))

    def text(chunk: dict[str, Any], *, zh: bool) -> list[Any]:
        tex = (chunk["translation"] if zh else "") or chunk["src_text"]
        known = marks.get(chunk["chunk_id"]) or _elided(tex)
        return reader.read(tex, known, "zh" if zh else "en")

    def said(chunk: dict[str, Any]) -> str:
        return plain(text(chunk, zh=_settled(chunk)))

    titles = [p.row for each in pages for p in each.parts if p.kind == "title"]
    return {
        "title": "".join(said(chunk) for chunk in titles if _settled(chunk)),
        "sections": [
            {"page": index, "title": said(part.row)}
            for index, part in _sections(paper, pages)
        ],
        "pages": shares,
        "page": at,
        "fill": round(pages[at].used / _ROOM, 2) if pages else 0,
        "parts": [
            {
                "kind": kind,
                "number": number,
                "text": {
                    "seq": chunk["seq"],
                    "en": text(chunk, zh=False),
                    "zh": text(chunk, zh=True) if _settled(chunk) else None,
                },
            }
            for kind, number, chunk in (pages[at].parts if pages else [])
        ],
    }


def _settled(chunk: Mapping[str, Any]) -> bool:
    """已有结果，包括最终保留原文的。"""
    return chunk["status"] != "pending"


def _current(shares: list[float]) -> int:
    """正文按先后翻译，所以是还没译完的第一页；全部译完时回到开头。

    不能找「译了一部分」的：代码之类不用译的段落一开始就算完成，它们散在附录里。
    """
    return next((i for i, share in enumerate(shares) if share < 1), 0)


def _sections(paper: Paper | None, pages: list[_Page]) -> Iterator[tuple[int, _Part]]:
    """各章标题和它所在的页；只取最高一级，读不出级别时每个标题都算。"""
    spans: list[Span] = []
    if paper:
        top = paper.outline.top_level
        headings = paper.outline.headings
        spans = [(each.start, each.end) for each in headings if each.level <= top]
    for index, page in enumerate(pages):
        for part in page.parts:
            if part.kind == "heading" and (
                paper is None or _within(paper.placed[part.row["seq"]].start, spans)
            ):
                yield index, part


def _within(at: int, spans: Iterable[Span]) -> bool:
    return any(start <= at < end for start, end in spans)


# ---------------------------------------------------------------- 译块是什么


class _Layout:
    """译块在版面上是什么：题目、摘要、标题、段落、条目或图表的题注。"""

    def __init__(self, paper: Paper) -> None:
        self.source, self.outline = paper.source, paper.outline
        front = read_front(paper)
        abstract = front.abstract
        self.title = [front.title] if front.title else []
        self.abstract = [(abstract.inner, abstract.inner_end)] if abstract else []
        #: 图表、代码与算法里除了题注都不是正文；作者栏另有排法。
        self.aside = [*front.hidden, *self._boxes()]

    def _boxes(self) -> Iterator[Span]:
        """图表、代码与算法的范围。"""
        root = self.outline.root
        yield from (
            (caption.env.start, caption.env.end)
            for caption in self.outline.captions
            if caption.env is not root
        )
        envs = list(root.children)
        while envs:
            env = envs.pop()
            if env.base in TABULARS | CODE | PSEUDOCODE:
                yield env.start, env.end
            else:
                envs += env.children

    def read(self, chunk: PlacedChunk) -> tuple[str, str]:
        """``(种类, 编号)``；种类为空的只计进度，不显示。"""
        at = chunk.start
        if _within(at, self.title):
            return "title", ""
        if chunk.kind == "caption":
            return self._caption(at)
        if chunk.kind == "abstract" or _within(at, self.abstract):
            return "abstract", ""
        if at < self.source.body or _within(at, self.aside):
            return "", ""
        if chunk.kind == "section_title":
            headings = self.outline.headings
            number = (h.number for h in headings if h.start <= at < h.end)
            return "heading", next(number, "")
        return self._running(at), ""

    def _running(self, at: int) -> str:
        """正文里的一段：条目、普通段落，或不显示的脚注。"""
        before = self.source.view[max(0, at - _BEFORE) : at]
        if _NOTE.search(before):
            return ""
        return "item" if _ITEM.search(before) else "para"

    def _caption(self, at: int) -> tuple[str, str]:
        """子图的题注随整张图走，不单独显示。"""
        found = next((c for c in self.outline.captions if c.start <= at < c.end), None)
        if found is None or found.kind == "sub":
            return "", ""
        return "figure" if found.kind == "figure" else "table", found.number


def _in_order(paper: Paper | None, chunks: list[dict[str, Any]]) -> Iterator[_Part]:
    """按正文先后给出全部译块。"""
    if paper is None:
        yield from (_Part(_KINDS.get(row["kind"], ""), "", row) for row in chunks)
        return
    layout = _Layout(paper)
    rows = {row["seq"]: row for row in chunks}
    for placed in paper.chunks:
        yield _Part(*layout.read(placed), rows[placed.seq])


# ---------------------------------------------------------------- 分页


def _paginate(parts: Iterable[_Part]) -> list[_Page]:
    """凑够一页就换页；标题不留在页尾。"""
    pages = [_Page()]
    for part in parts:
        page = pages[-1]
        full = page.used > _ROOM * _FULL and page.used + part.size > _ROOM
        if part.kind and full:
            pages.append(_Page())
            while page.parts and page.parts[-1].kind == "heading":
                heading = page.parts.pop()
                page.rows.remove(heading.row)
                pages[-1].rows.insert(0, heading.row)
                pages[-1].parts.insert(0, heading)
            page = pages[-1]
        page.rows.append(part.row)
        if part.kind:
            page.parts.append(part)
    return [page for page in pages if page.parts]


# ---------------------------------------------------------------- 占位符


def _marks(folder: Path, row: dict[str, Any]) -> dict[str, dict[str, str]]:
    base = published_input_root(folder, row) / "base"
    wanted = front_matter_of(row_json(row, "options_json"))
    return _fragments(base, str(row["main_tex"]), wanted)


@lru_cache(maxsize=4)
def _fragments(
    base: Path, main: str, front_matter: frozenset[str]
) -> dict[str, dict[str, str]]:
    """译块编号 → 占位符对应的源码；与翻译时同样的设置才会得到同样的编号。"""
    return ph_frag_map_for_scans(
        parse_base(base, main, front_matter=front_matter).scans
    )


def _elided(tex: str) -> dict[str, str]:
    """查不到源码的公式显示成省略号，句子不至于缺一块。"""
    return {key: r"$\cdots$" for key in PH_RX.findall(tex) if "MATH" in key}
