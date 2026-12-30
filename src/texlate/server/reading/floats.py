r"""浮动体：图、表、算法与代码清单，连同题注、子图和旁边的说明文字。

浮动体里常常混着几样东西：两张并排的表、图下面的一段注、用 ``minipage`` 拼在一起的
图和表。这里先按题注拆开，每一份再交回正文的读法，图片与表格各自成块。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from functools import partial
from typing import TYPE_CHECKING, Any, Final

from texlate.latex.chars import ws_skip
from texlate.server.reading.algorithms import read_algorithm2e, read_algorithmic
from texlate.server.reading.brackets import match_brace
from texlate.server.reading.environments import TABULARS, read_arguments, spec_of
from texlate.server.reading.figures import caption_spans, relative_width
from texlate.server.reading.naming import label_name
from texlate.server.reading.outline import SUBFIGURE_ENVS, Caption, Env
from texlate.server.reading.tables import read_table

if TYPE_CHECKING:
    from collections.abc import Callable, Mapping

    from texlate.server.reading.environments import Span
    from texlate.server.reading.figures import SourceFigure
    from texlate.server.reading.paper import Paper
    from texlate.server.reading.texts import Text, TextReader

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
        #: 不必再排的区间：内容已经在图片里，或是长表续页重复的题注。
        self.done: list[Span] = list(paper.outline.repeated)
        texts.hidden += self.done
        # 选项里的题注本来就不在正文里；一段话从那条命令开始时，整段都会被当成题注略去。
        texts.hidden += [(c.at, c.end + 1) for c in self.captions if not c.in_options]

    # ---------------------------------------------------------- 整个浮动体

    def read(self, env: Env) -> list[Block]:
        """一个浮动体；里面有几条题注就拆成几份。

        套在别的浮动体里时，题注已经随外层排出，这里只剩内容；没有题注的长表就是一张
        普通的表格。
        """
        start = self._start(env)
        mains = [
            c for c in self.captions if env.start <= c.at < env.end and c.kind != "sub"
        ]
        if env.in_float or (env.base in TABULARS and not mains):
            return self._content(env, start, env.inner_end)
        if len(mains) <= 1:
            main = mains[0] if mains else None
            return self._part(env, (start, env.inner_end), main, env.start)
        out: list[Block] = []
        for caption, (first, end) in caption_spans(self.view, env, mains):
            out += self._part(env, (max(first, start), end), caption, first)
        return out

    def _start(self, env: Env) -> int:
        """环境参数之后、内容开始的位置；浮动体至少有一个位置参数。"""
        signature = spec_of(env.name, self.paper.environments).signature or "o"
        return read_arguments(self.view, env.inner, signature)[1]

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
            self.done.append((figure.start, figure.end))
            return [block]
        return [block, *self._content(env, *span)]

    def _content(self, env: Env, start: int, end: int) -> list[Block]:
        """浮动体里除题注之外的全部内容。"""
        if env.base in TABULARS and (start, end) == (self._start(env), env.inner_end):
            return self.tabular(env)
        owner = env
        while inner := next((c for c in owner.children if c.holds(start, end)), None):
            owner = inner
        if self._is_algorithm2e(env, start, end):
            lines = read_algorithm2e(self.view, self.texts, start, end)
            return [{"type": "algorithm", "at": start, "lines": lines}] if lines else []
        return self.flow(owner, start, end)

    def _captioned(
        self, blocks: list[Block], caption: Caption | None, at: int, kind: str
    ) -> list[Block]:
        """套上题注；既没有题注也没有内容时什么都不留。"""
        text = self._words(caption) if caption else None
        if not blocks and text is None:
            return []
        block: Block = {
            "type": "float",
            "at": at,
            "kind": caption.kind if caption else kind,
            "number": caption.number if caption else "",
            "blocks": blocks,
        }
        if caption and (label := caption.label):
            names = {lang: label_name(label, lang) for lang in ("en", "zh")}
            block |= {"name": names, "number": label.number}
        if text:
            block["caption"] = text
        return [block]

    def _words(self, caption: Caption) -> Text | None:
        span = caption.start, caption.end
        return self.texts.option(span) if caption.in_options else self.texts.pair(*span)

    def captioned(self, env: Env, blocks: list[Block]) -> list[Block]:
        """题注写在环境选项里的代码清单；没有题注、或已随外层排出时原样返回。"""
        caption = next((c for c in self.captions if c.env is env), None)
        if caption is None or env.in_float:
            return blocks
        return self._captioned(blocks, caption, env.start, caption.kind)

    # ---------------------------------------------------------- 浮动体之外

    def opening(self) -> list[Block]:
        r"""写在导言区里的首页大图，例如改写 ``\maketitle`` 时放进去的那张。"""
        figures = (f for f in self.paper.figures if f.start < self.paper.source.body)
        root = self.paper.outline.root
        return [block for f in figures for block in self._loose_figure(f, root)]

    def loose(
        self, start: int, end: int
    ) -> list[tuple[int, int, Callable[[Env], list[Block]]]]:
        """散在正文里的图与题注：起止位置，以及读取它的方法。"""
        out: list[tuple[int, int, Callable[[Env], list[Block]]]] = []
        for figure in self.paper.figures:
            at = figure.start
            if start <= at < end and at in self.pictures and not self._in_float(at):
                emit = partial(self._loose_figure, figure)
                out.append((at, figure.end, emit))
        for caption in self.captions:
            if (
                start <= caption.at < end
                and caption.kind not in {"figure", "sub"}
                and not caption.in_options
                and not self._in_float(caption.at)
            ):
                emit = partial(self._loose_caption, caption)
                out.append((caption.at, caption.end + 1, emit))
        return out

    def _loose_caption(self, caption: Caption, _env: Env) -> list[Block]:
        """没有和表格放在同一个环境里的题注，自己排一行。"""
        return self._captioned([], caption, caption.at, caption.kind)

    def _loose_figure(self, figure: SourceFigure, env: Env) -> list[Block]:
        found = self.pictures.get(figure.start)
        blocks = [self._images(figure, found)] if found else []
        if found and found.whole:
            self.done.append((figure.start, figure.end))
        else:
            inner = next((c for c in env.children if c.start == figure.start), None)
            if inner:
                blocks += self.flow(inner, self._start(inner), inner.inner_end)
        return self._captioned(blocks, figure.caption, figure.start, "figure")

    def _in_float(self, at: int) -> bool:
        env = self.paper.outline.root
        while inner := next((c for c in env.children if c.start <= at < c.end), None):
            if inner.is_float:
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
