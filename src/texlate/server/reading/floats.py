r"""浮动体：图、表、算法与代码清单，连同题注、子图和旁边的说明文字。

浮动体里常常混着几样东西：两张并排的表、图下面的一段注、用 ``minipage`` 拼在一起的
图和表。这里先按题注拆开，每一份再交回正文的读法，图片与表格各自成块。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Final

from texlate.latex.chars import match_brace, ws_skip
from texlate.server.reading.algorithms import read_algorithm2e, read_algorithmic
from texlate.server.reading.environments import TABULARS, read_arguments, spec_of
from texlate.server.reading.figures import (
    caption_spans,
    content_box,
    relative_width,
)
from texlate.server.reading.outline import (
    LISTING_ENVS,
    SUBFIGURE_ENVS,
    Caption,
    Env,
)
from texlate.server.reading.tables import read_table

if TYPE_CHECKING:
    from collections.abc import Callable, Mapping

    from texlate.server.reading.environments import Span
    from texlate.server.reading.figures import SourceFigure
    from texlate.server.reading.paper import Paper
    from texlate.server.reading.texts import TextReader

type Block = dict[str, Any]
type _Flow = Callable[[Env, int, int], list[Block]]

#: 一行图的宽度之和可以略超过整行，源码里的宽度常常刚好凑满。
_FULL_LINE: Final = 1.05
_NEW_LINE: Final = re.compile(r"\n[ \t]*\n|\\\\|\\par(?![A-Za-z@])|\\newline")


@dataclass(frozen=True, slots=True)
class Picture:
    """一张能显示的图片；``at`` 是它在源码里的位置，``share`` 是占行宽的比例。"""

    src: str
    width: int
    height: int
    at: int = 0
    share: float = 0


@dataclass(frozen=True, slots=True)
class FigurePictures:
    """一张图的全部图片；``whole`` 表示整张图连同图里的文字都在这一张图片里。"""

    pictures: tuple[Picture, ...]
    whole: bool = False


#: 源码图的起点 → 它的图片。
type Pictures = Mapping[int, FigurePictures]


@dataclass(slots=True)
class _Group:
    """共用一条子题注的几张图片。"""

    pictures: list[Picture] = field(default_factory=list)
    caption: Caption | None = None


class FloatReader:
    """读取浮动体。"""

    def __init__(
        self, paper: Paper, texts: TextReader, pictures: Pictures, flow: _Flow
    ) -> None:
        """``flow`` 用来读取浮动体里图片之外的内容。"""
        self.paper = paper
        self.view = paper.source.view
        self.texts = texts
        self.pictures = pictures
        self.flow = flow
        self.captions = paper.outline.captions
        #: 内容已经包含在图片里的区间。
        self.pictured: list[Span] = []
        texts.hidden += [(c.at, c.end + 1) for c in self.captions]

    def owns(self, env: Env) -> bool:
        """这个环境是不是浮动体。"""
        return env.caption not in {"", "sub"}

    # ---------------------------------------------------------- 整个浮动体

    def read(self, env: Env) -> list[Block]:
        """一个浮动体环境；里面有几条题注就拆成几份。"""
        mains = [
            c for c in self.captions if env.start <= c.at < env.end and c.kind != "sub"
        ]
        signature = spec_of(env.name, self.paper.environments).signature
        _, start = read_arguments(self.view, env.inner, signature)
        if len(mains) <= 1:
            main = mains[0] if mains else None
            return self._part(env, (start, env.inner_end), main, env.start)
        out: list[Block] = []
        for caption, (first, end) in caption_spans(self.view, env, mains):
            out += self._part(env, (max(first, start), end), caption, first)
        return out

    def _part(
        self, env: Env, span: Span, caption: Caption | None, at: int
    ) -> list[Block]:
        """一条题注和它说明的内容。"""
        blocks = self._figure(env, span, caption)
        if not blocks:
            blocks = self._content(env, *span)
        return self._captioned(blocks, caption, at, env.caption)

    def _figure(self, env: Env, span: Span, caption: Caption | None) -> list[Block]:
        """有图片的浮动体：图片在前，图片之外的文字在后。"""
        figure = next(
            (
                f
                for f in (*self.paper.figures, *self.paper.drawn)
                if (f.caption is caption if caption else span[0] <= f.start < span[1])
                or (caption is None and f.start == env.start)
            ),
            None,
        )
        found = self.pictures.get(figure.start) if figure else None
        if figure is None or found is None:
            return []
        block = self._images(figure, found)
        if found.whole:
            self.pictured.append((figure.start, figure.end))
            return [block]
        return [block, *self._content(env, *span)]

    def _content(self, env: Env, start: int, end: int) -> list[Block]:
        """浮动体里除题注之外的全部内容。"""
        owner = env
        while inner := next(
            (
                c
                for c in owner.children
                if c.start <= start
                and end <= c.end
                and (c.start, c.end) != (start, end)
            ),
            None,
        ):
            owner = inner
        if self._is_algorithm2e(env, start, end):
            lines = read_algorithm2e(self.view, self.texts, start, end)
            return [{"type": "algorithm", "at": start, "lines": lines}] if lines else []
        return self.flow(owner, start, end)

    def _captioned(
        self, blocks: list[Block], caption: Caption | None, at: int, kind: str
    ) -> list[Block]:
        """套上题注；既没有题注也没有内容时什么都不留。"""
        text = self.texts.pair(caption.start, caption.end) if caption else None
        if not blocks and text is None:
            return []
        block: Block = {
            "type": "float",
            "at": at,
            "kind": caption.kind if caption else kind,
            "number": caption.number if caption else "",
            "blocks": blocks,
        }
        if text:
            block["caption"] = text
        return [block]

    def captioned(self, env: Env, blocks: list[Block]) -> list[Block]:
        """题注写在环境选项里的代码清单；没有题注时原样返回。"""
        caption = next((c for c in self.captions if c.env is env), None)
        if caption is None:
            return blocks
        return self._captioned(blocks, caption, env.start, caption.kind)

    # ---------------------------------------------------------- 浮动体之外

    def loose(
        self, start: int, end: int
    ) -> list[tuple[int, int, Callable[[Env], list[Block]]]]:
        """直接写在正文里的图：起止位置，以及读取它的方法。"""
        out: list[tuple[int, int, Callable[[Env], list[Block]]]] = []
        for figure in self.paper.figures:
            if not start <= figure.start < end or self._inside_float(figure.start):
                continue
            if figure.start in self.pictures:
                out.append(
                    (
                        figure.start,
                        figure.end,
                        lambda env, f=figure: self._loose_figure(env, f),
                    )
                )
        for caption in self.captions:
            if (
                not start <= caption.at < end
                or caption.kind in {"figure", "sub"}
                or caption.env.base in LISTING_ENVS
                or self._inside_float(caption.at)
            ):
                continue
            box = content_box(self.view, caption)
            span = (box.start, box.end) if box else (caption.at, caption.end + 1)
            if span[0] >= start:
                out.append((*span, lambda _, c=caption, b=box: self._loose(c, b)))
        return out

    def _loose(self, caption: Caption, box: Env | None) -> list[Block]:
        """写在浮动体之外的表格；找不到它说明的内容时只排题注。"""
        blocks = self.flow(box, box.inner, box.inner_end) if box else []
        return self._captioned(blocks, caption, caption.at, caption.kind)

    def _loose_figure(self, env: Env, figure: SourceFigure) -> list[Block]:
        found = self.pictures[figure.start]
        blocks = [self._images(figure, found)]
        if found.whole:
            self.pictured.append((figure.start, figure.end))
        else:
            inner = next((c for c in env.children if c.start == figure.start), None)
            if inner:
                blocks += self.flow(inner, inner.inner, inner.inner_end)
        return self._captioned(blocks, figure.caption, figure.start, "figure")

    def _inside_float(self, at: int) -> bool:
        env = self.paper.outline.root
        while inner := next((c for c in env.children if c.start <= at < c.end), None):
            if self.owns(inner):
                return True
            env = inner
        return False

    # ---------------------------------------------------------- 图片

    def _images(self, figure: SourceFigure, found: FigurePictures) -> Block:
        """图片按子题注分组，再按源码里的宽度排成行。"""
        groups = self._groups(figure, found)
        rows: list[list[dict[str, Any]]] = []
        filled = 0.0
        last = figure.start
        for group in groups:
            share = sum(p.share for p in group.pictures) or 1
            at = group.pictures[0].at if group.pictures else last
            broken = _NEW_LINE.search(self.view, last, at) if rows else None
            if not rows or broken or filled + share > _FULL_LINE:
                rows.append([])
                filled = 0
            filled += share
            last = group.pictures[-1].at if group.pictures else last
            rows[-1].append(self._panel(group))
        return {"type": "images", "at": figure.start, "rows": rows}

    def _panel(self, group: _Group) -> dict[str, Any]:
        panel: dict[str, Any] = {
            "images": [
                {"src": p.src, "width": p.width, "height": p.height}
                for p in group.pictures
            ]
        }
        if group.caption:
            panel["label"] = group.caption.number
            if text := self.texts.pair(group.caption.start, group.caption.end):
                panel["caption"] = text
        return panel

    def _groups(self, figure: SourceFigure, found: FigurePictures) -> list[_Group]:
        """按子题注分组；子题注单独排成一行时，依次配给没有题注的图片。"""
        if found.whole:
            return [_Group(list(found.pictures))]
        groups = self._captioned_groups(figure, found)
        taken = [group.caption for group in groups]
        spare = [c for c in figure.panels if not any(c is t for t in taken)]
        bare = [group for group in groups if group.caption is None]
        for group, caption in zip(bare, spare, strict=False):
            group.caption = caption
        return groups + [_Group([], caption) for caption in spare[len(bare) :]]

    def _captioned_groups(
        self, figure: SourceFigure, found: FigurePictures
    ) -> list[_Group]:
        spans = [(caption, *self._panel_span(caption)) for caption in figure.panels]
        groups: list[_Group] = []
        for picture in found.pictures:
            caption = next((c for c, a, b in spans if a <= picture.at < b), None)
            sized = Picture(
                picture.src,
                picture.width,
                picture.height,
                picture.at,
                picture.share * self._column_share(picture.at),
            )
            if groups and caption and groups[-1].caption is caption:
                groups[-1].pictures.append(sized)
            else:
                groups.append(_Group([sized], caption))
        return groups

    def _panel_span(self, caption: Caption) -> Span:
        r"""一条子题注说明的区间：它所在的子图环境，或 ``\subfloat`` 后面的花括号。"""
        at = ws_skip(self.view, caption.end + 1)
        if self.view[at : at + 1] == "{" and (end := match_brace(self.view, at)):
            return at, end
        return caption.env.start, caption.env.end

    def _column_share(self, at: int) -> float:
        """外面的子图环境或小页占行宽的比例。"""
        share = 1.0
        env = self.paper.outline.root
        while inner := next((c for c in env.children if c.start <= at < c.end), None):
            env = inner
            if env.base in SUBFIGURE_ENVS or env.base == "minipage":
                spans, _ = read_arguments(
                    self.view, env.inner, spec_of(env.name).signature
                )
                if spans[-1]:
                    share *= relative_width(f"width={self.view[slice(*spans[-1])]}")
        return share

    # ---------------------------------------------------------- 表格与算法

    def tabular(self, env: Env) -> list[Block]:
        """一个表格；它所在的子表题注一并带上。"""
        table = read_table(env, self.view, self.texts, self.paper.environments)
        if table is None:
            return []
        caption = next((c for c in self.captions if self._titles(c, env)), None)
        if caption:
            table["label"] = caption.number
            if text := self.texts.pair(caption.start, caption.end):
                table["caption"] = text
        return [table]

    def _titles(self, caption: Caption, env: Env) -> bool:
        """``caption`` 是不是这个表格的子表题注。"""
        if caption.kind != "sub":
            return False
        start, end = self._panel_span(caption)
        return start <= env.start < end and not any(
            other is not env
            and other.base in TABULARS
            and start <= other.start < env.start
            for other in (env.parent.walk() if env.parent else ())
        )

    def pseudocode(self, env: Env) -> list[Block]:
        """``algorithmic`` 环境。"""
        spans, start = read_arguments(self.view, env.inner, "o")
        lines = read_algorithmic(
            self.view, self.texts, (start, env.inner_end), numbered=spans[0] is not None
        )
        return [{"type": "algorithm", "at": env.start, "lines": lines}] if lines else []

    def _is_algorithm2e(self, env: Env, start: int, end: int) -> bool:
        """算法环境里直接写着伪代码，没有再套 ``algorithmic`` 或表格。"""
        if env.caption != "algorithm" or env.children:
            return False
        return (
            re.search(r"\\;|\\Kw[A-Z]|\\(?:For|If|While)\w*\s*\{", self.view[start:end])
            is not None
        )
