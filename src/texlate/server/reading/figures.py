r"""论文插图目录：每张图的编号、题注、子图文件与在正文中的位置。

一个 ``figure`` 环境通常就是一张图；里面用 ``minipage`` 并排放了几条题注时，按题注
拆成几张。图片路径来自不可信的源码，解析后必须仍在 ``base/`` 目录内。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Final

from texlate.latex.chars import ws_skip
from texlate.latex.tables import strip_fname_quotes
from texlate.server.reading.brackets import match_brace, match_bracket
from texlate.server.reading.commands import DRAWING_ENVS
from texlate.server.reading.environments import CODE, PSEUDOCODE, TABULARS, kind_of
from texlate.server.reading.limits import check
from texlate.server.reading.macros import Macro, expand, read_arguments
from texlate.server.reading.outline import (
    LISTING_ENVS,
    SUBFIGURE_ENVS,
    TABLE_ENVS,
    Caption,
    Env,
    Outline,
)

if TYPE_CHECKING:
    from collections.abc import Container, Iterable, Mapping

    from texlate.server.reading.environments import EnvSpec
    from texlate.server.reading.source import PaperSource

#: 能直接显示或能转成 PNG 的格式；没写扩展名时按此顺序查找，与 pdfLaTeX 一致。
IMAGE_SUFFIXES: Final = (".pdf", ".png", ".jpg", ".jpeg", ".eps", ".ps", ".svg")

_GRAPHIC: Final = re.compile(
    r"\\(?P<cmd>includegraphics|adjustincludegraphics|adjincludegraphics|includesvg"
    r"|includepdf|epsfig|psfig|epsfbox|epsffile)\*?(?![A-Za-z@])"
)
#: 由 TeX 直接画出、没有图片文件的内容。
_DRAWING: Final = re.compile(
    rf"\\begin\s*\{{(?:{'|'.join(sorted(DRAWING_ENVS))})\}}|\\tikz(?![A-Za-z@])"
)
#: 题注说明的内容：图片、绘图、表格、伪代码或代码。
_CONTENT: Final = re.compile(
    rf"{_GRAPHIC.pattern.replace('?P<cmd>', '?:')}|{_DRAWING.pattern}"
    rf"|\\begin\s*\{{(?:{'|'.join(sorted(TABULARS | PSEUDOCODE | CODE))})"
)
_PATHS: Final = re.compile(r"\\graphicspath\s*(?=\{)")
#: 图片选项里的小数。写错的（``1.2.3``）和长得不像话的不算数，照没有写这一项办。
_DECIMAL: Final = r"(?:\d{1,9}(?:\.\d*)?|\.\d+)"
_LENGTH: Final = re.compile(rf"(-?{_DECIMAL})\s*(bp|pt|cm|mm|in)?")
_BP: Final = {
    "bp": 1.0,
    "pt": 72 / 72.27,
    "cm": 72 / 2.54,
    "mm": 7.2 / 2.54,
    "in": 72.0,
}
#: 没有子题注、图片又比这多时，图片之间的排法和标注都在 TeX 里，拆开就看不懂了。
_PLAIN_IMAGES: Final = 3
#: 比这窄的是跟着文字走的图标。
_ICON_WIDTH: Final = 0.06
#: 画在别处内容上面的标记，例如给表格的几格描边。
_OVERLAY: Final = re.compile(r"remember\s+picture|\boverlay\b")
#: 正文里独占一段的图至少占这么宽，旁边的文字少于这么多词，才算论文插图。
_ALONE_WIDTH: Final = 0.4
#: 一个 ``em`` 约占行宽的这么多。
_EM: Final = 0.025
_ALONE_WORDS: Final = 4
_DOCUMENT_ENVS: Final = frozenset({"document", "center", "flushleft", "flushright"})
#: 装着成段正文的环境。
_PROSE_KINDS: Final = frozenset({"list", "box", "quote", "abstract", "proof"})
_PROSE_ENVS: Final = frozenset({"multicols", "appendices"})
#: 段落到空行或下一个列表项为止。
_BREAK: Final = re.compile(r"\n[ \t]*\n|\\item(?![A-Za-z@])")


@dataclass(frozen=True, slots=True)
class Graphic:
    """一张图片文件及其裁剪方式；``trim`` 依次为左、下、右、上，单位 bp。"""

    path: Path
    at: int
    page: int = 1
    trim: tuple[float, float, float, float] | None = None
    #: 相对行宽的显示宽度，未知时为 0。
    width: float = 0


@dataclass(slots=True)
class SourceFigure:
    """源码中的一张图。``start``、``end`` 是所在环境的线性区间。"""

    start: int
    end: int
    number: str = ""
    kind: str = "figure"
    caption: Caption | None = None
    graphics: list[Graphic] = field(default_factory=list)
    panels: list[Caption] = field(default_factory=list)
    #: 含有只能由 TeX 排出来的内容（TikZ、代码框、纯文字），图片文件不完整或没有。
    drawn: bool = False


def adopt_boxes(view: str, outline: Outline, custom: Mapping[str, EnvSpec]) -> None:
    r"""``\captionof`` 写在浮动体之外时，把装着它和图表的那个环境认作浮动体。

    取的是同时装着两者的最小环境。里面是成段正文的不算：分栏、列表或整个附录里手工
    排一张图，图只占其中一段。
    """
    for caption in outline.captions:
        outer = list(caption.env.ancestors())[:-1]
        own = caption.kind == "sub" or caption.env.base in LISTING_ENVS
        if own or any(env.is_float for env in outer):
            continue
        for env in outer:
            if _holds_prose(env, outline, custom):
                break
            if env.base not in TABULARS and _CONTENT.search(
                view, env.inner, env.inner_end
            ):
                env.caption = caption.kind
                break


def _holds_prose(env: Env, outline: Outline, custom: Mapping[str, EnvSpec]) -> bool:
    return (
        bool(env.theorem)
        or env.base in _PROSE_ENVS
        or kind_of(env.name, custom) in _PROSE_KINDS
        or any(env.start <= heading.at < env.end for heading in outline.headings)
    )


def find_figures(
    source: PaperSource, outline: Outline, macros: Mapping[str, Macro]
) -> list[SourceFigure]:
    """按源码顺序列出全部插图；既无题注也找不到图片的浮动体不列出。"""
    finder = _Finder(source, macros)
    figures: list[SourceFigure] = []
    covered = list(_floats(outline))
    for env in covered:
        figures.extend(finder.split(env, outline.captions))
    figures.extend(finder.loose(outline, covered))
    figures = [f for f in figures if f.graphics or f.drawn]
    figures.sort(key=lambda f: f.start)
    return figures


def find_drawn(
    source: PaperSource, outline: Outline, macros: Mapping[str, Macro]
) -> list[SourceFigure]:
    """表格与算法里排不成文字的那些：放着图片，或者在表格之外另有绘图。"""
    finder = _Finder(source, macros)
    out: list[SourceFigure] = []
    for env in _outermost(outline.root, {"table", "algorithm"}):
        mains = [
            c
            for c in outline.captions
            if env.start <= c.at < env.end and c.kind != "sub"
        ]
        spans = (
            caption_spans(source.view, env, mains)
            if len(mains) > 1
            else [(caption, (env.start, env.end)) for caption in mains]
        )
        out += [
            SourceFigure(*span, caption.number, caption.kind, caption, drawn=True)
            for caption, span in spans
            if caption.kind != "figure" and finder.beyond_text(env, *span)
        ]
    return out


def _outermost(env: Env, kinds: Container[str]) -> Iterable[Env]:
    """题注属于 ``kinds`` 的最外层环境。"""
    for child in env.children:
        if child.caption in kinds:
            yield child
        else:
            yield from _outermost(child, kinds)


def _floats(outline: Outline) -> Iterable[Env]:
    """最外层的浮动体，按源码顺序。"""
    stack = list(reversed(outline.root.children))
    while stack:
        env = stack.pop()
        if env.is_float:
            yield env
        else:
            stack.extend(reversed(env.children))


class _Finder:
    def __init__(self, source: PaperSource, macros: Mapping[str, Macro]) -> None:
        self.source = source
        self.view = source.view
        self.macros = {
            name: macro
            for name, macro in macros.items()
            # 带 @ 的是改写版式的内部命令，常常互相引用，不是作者的画图命令
            if macro.simple
            and "@" not in name
            and _GRAPHIC.search(expand(macro.body, macros))
        }
        self.folders = self._folders()

    # ---------------------------------------------------------- 分组

    def split(self, env: Env, captions: list[Caption]) -> list[SourceFigure]:
        """一个浮动体 → 里面的一张或几张图；表格与算法不算。"""
        inside = [c for c in captions if env.start <= c.at < env.end]
        panels = [c for c in inside if c.kind == "sub"]
        mains = [c for c in inside if c.kind != "sub"]
        graphics = self.graphics(env.start, env.end)
        if len(mains) <= 1:
            main = mains[0] if mains else None
            if (main.kind if main else env.caption) != "figure":
                return []
            figure = SourceFigure(env.start, env.end, caption=main, panels=panels)
            figure.number = main.number if main else ""
            self._fill(figure, graphics)
            return [figure]
        return self._by_caption(env, mains, panels, graphics)

    def _by_caption(
        self,
        env: Env,
        mains: list[Caption],
        panels: list[Caption],
        graphics: list[Graphic],
    ) -> list[SourceFigure]:
        """几条题注并排：各自成图。"""
        out: list[SourceFigure] = []
        for caption, (start, end) in caption_spans(self.view, env, mains):
            if caption.kind != "figure":
                continue
            figure = SourceFigure(start, end, caption.number, caption=caption)
            figure.panels = [p for p in panels if start <= p.at < end]
            self._fill(figure, [g for g in graphics if start <= g.at < end])
            out.append(figure)
        return out

    def _fill(self, figure: SourceFigure, graphics: list[Graphic]) -> None:
        """记下图片，并判断是否还有图片之外的内容。"""
        span = figure.start, figure.end
        figure.graphics = graphics or self._named_files(*span)
        captioned = figure.caption is not None and not figure.graphics
        crowded = len(figure.graphics) > _PLAIN_IMAGES and not figure.panels
        figure.drawn = captioned or crowded or bool(_DRAWING.search(self.view, *span))

    def beyond_text(self, env: Env, start: int, end: int) -> bool:
        """``env`` 的这一段里有没有图片（小图标不算）、描边一类的标记，或表格外的绘图。"""
        if any(graphic.width > _ICON_WIDTH for graphic in self.graphics(start, end)):
            return True
        tables = [e for e in env.walk() if "tabular" in e.name]
        return any(
            _OVERLAY.search(self.view, match.end(), match.end() + 60)
            or not any(table.start <= match.start() < table.end for table in tables)
            for match in _DRAWING.finditer(self.view, start, end)
        )

    def loose(self, outline: Outline, covered: list[Env]) -> list[SourceFigure]:
        r"""浮动体之外的图：带 ``\captionof{figure}`` 的，或独占一段的大图。"""
        out: list[SourceFigure] = []
        taken = [(e.start, e.end) for e in covered]
        for caption in outline.captions:
            if caption.kind != "figure" or _inside(caption.at, taken):
                continue
            start, end = self._surroundings(caption, taken)
            figure = SourceFigure(start, end, caption.number, caption=caption)
            self._fill(figure, self.graphics(start, end))
            taken.append((start, end))
            out.append(figure)
        for graphic in self.graphics(self.source.body, self.source.end):
            if _inside(graphic.at, taken) or not self._stands_alone(graphic, outline):
                continue
            start, end = self._paragraph(graphic.at)
            figure = SourceFigure(start, end, graphics=self.graphics(start, end))
            taken.append((start, end))
            out.append(figure)
        return out

    def _stands_alone(self, graphic: Graphic, outline: Outline) -> bool:
        """正文里的小图标、作者栏标志与表格单元里的图不算论文插图。"""
        env = outline.root
        while inner := next(
            (c for c in env.children if c.start <= graphic.at < c.end), None
        ):
            env = inner
        if any(e.base in TABLE_ENVS or "tabular" in e.name for e in env.ancestors()):
            return False
        if env.base not in _DOCUMENT_ENVS and env.name != "minipage":
            return False
        start, end = self._paragraph(graphic.at)
        rest = _GRAPHIC.sub(" ", self.view[start:end])
        words = re.sub(r"\\[A-Za-z@]+\*?|\[[^\]]*\]|\{[^{}]*\}|[^A-Za-z]", " ", rest)
        return graphic.width >= _ALONE_WIDTH and len(words.split()) < _ALONE_WORDS

    def _surroundings(
        self, caption: Caption, taken: list[tuple[int, int]]
    ) -> tuple[int, int]:
        """题注没有和图放进同一个环境时，它说明的是哪一段；``taken`` 已经归了别的图。

        从同一段里它前面的第一张图算起，到它为止；前面没有图就取后面的，都没有时取整
        段。写在导言区时取包着它的那对花括号。
        """
        at, env = caption.at, caption.env
        if at >= self.source.body:
            start, end = self._paragraph(at)
            start = max([start, env.inner, *(b for _, b in taken if b <= at)])
            drawn = (match.start() for match in _DRAWING.finditer(self.view, start, at))
            first = min([*(g.at for g in self.graphics(start, at)), *drawn], default=at)
            if first < at:
                boxes = (c.start for c in env.children if c.start <= first < c.end)
                return next(boxes, first), caption.end + 1
            end = min(end, env.inner_end)
            return at if self.graphics(at, end) else start, end
        depth = 0
        for start in range(at, -1, -1):
            depth += {"}": 1, "{": -1}.get(self.view[start], 0)
            if depth < 0:
                return start, match_brace(self.view, start) or self.source.body
        return at, self.source.body

    def _paragraph(self, at: int) -> tuple[int, int]:
        check()
        start = self.source.body
        for match in _BREAK.finditer(self.view, self.source.body, at):
            start = match.end()
        after = _BREAK.search(self.view, at, self.source.end)
        return start, after.start() if after else self.source.end

    # ---------------------------------------------------------- 图片文件

    def _folders(self) -> list[Path]:
        root = self.source.root
        main = (root / self.source.main).parent
        out = [main, root]
        for match in _PATHS.finditer(self.view):
            end = match_brace(self.view, match.end())
            inner = self.view[match.end() + 1 : (end or match.end() + 1) - 1]
            named = re.findall(r"\{([^{}]*)\}", inner)
            out.extend(main / folder.strip() for folder in named)
        return out

    def graphics(self, start: int, end: int) -> list[Graphic]:
        """区间内能找到文件的图片，按出现顺序；只写在定义里、还没用到的不算。"""
        check()
        defined = self.source.definitions(start, end)
        out = [
            found
            for match in _GRAPHIC.finditer(self.view, start, end)
            if not _inside(match.start(), defined)
            and (found := self._graphic(self.view, match, match.start()))
        ]
        if self.macros:
            names = "|".join(map(re.escape, self.macros))
            for call in re.finditer(rf"\\({names})(?![A-Za-z@])", self.view[start:end]):
                if not _inside(start + call.start(), defined):
                    out.extend(self._called(call[1], start + call.start()))
        out.sort(key=lambda g: g.at)
        return out

    def _named_files(self, start: int, end: int) -> list[Graphic]:
        """命令无法展开时，直接从它的参数里认出图片文件名。"""
        return [
            Graphic(path, start + match.start())
            for match in re.finditer(r"\{([^{}\\\n]+)\}", self.view[start:end])
            if (path := self.resolve(match[1]))
        ]

    def _called(self, name: str, at: int) -> list[Graphic]:
        """自定义命令一次调用里的全部图片。"""
        arguments = read_arguments(self.view, at + len(name) + 1, self.macros[name])
        if arguments is None:
            return []
        text = expand(self.view[at : arguments[1]], self.macros)
        return [
            found
            for match in _GRAPHIC.finditer(text)
            if (found := self._graphic(text, match, at))
        ]

    def _graphic(self, text: str, match: re.Match[str], at: int) -> Graphic | None:
        pos = ws_skip(text, match.end())
        options = ""
        while text[pos : pos + 1] == "[":
            end = match_bracket(text, pos)
            if end is None:
                return None
            options += "," + text[pos + 1 : end - 1]
            pos = ws_skip(text, end)
        end = match_brace(text, pos)
        if end is None:
            return None
        name = text[pos + 1 : end - 1].strip()
        if match["cmd"] in {"epsfig", "psfig"}:
            options, named = name, re.search(r"(?:file|figure)\s*=\s*([^,]+)", name)
            name = named[1].strip() if named else ""
        path = self.resolve(name)
        if path is None:
            return None
        page = re.search(r"\bpage\s*=\s*(\d{1,9})", options)
        return Graphic(
            path=path,
            at=at,
            page=int(page[1]) if page else 1,
            trim=_trim(options),
            width=relative_width(options),
        )

    def resolve(self, name: str) -> Path | None:
        """源码里写的图片名 → ``base/`` 内的真实文件；越界、缺失或格式不支持为 ``None``。"""
        name = strip_fname_quotes(name.strip()).strip()
        if not name or "\\" in name or "#" in name or "\x00" in name:
            return None
        root = self.source.root
        known = Path(name).suffix.lower() in IMAGE_SUFFIXES
        names = [name] if known else [name + s for s in IMAGE_SUFFIXES]
        for folder in self.folders:
            for candidate in names:
                try:
                    path = (folder / candidate).resolve()
                    if path.is_relative_to(root) and path.is_file():
                        return path
                except (OSError, RuntimeError, ValueError):
                    continue
        return None


def _inside(at: int, spans: Iterable[tuple[int, int]]) -> bool:
    return any(start <= at < end for start, end in spans)


def caption_spans(
    view: str, env: Env, mains: list[Caption]
) -> list[tuple[Caption, tuple[int, int]]]:
    """一个环境里放了几条题注时，每条说明的是哪一段。

    同一小页内的归它；其余内容按先后分给各条题注，写在题注上面或下面都一样，整个环境
    不留无主的部分。
    """
    boxes = [_caption_box(caption, mains, env) for caption in mains]
    edges = [
        (box.start, box.end) if box else (caption.at, caption.end + 1)
        for box, caption in zip(boxes, mains, strict=True)
    ]
    gaps = zip(
        [env.inner, *(end for _, end in edges)],
        [*(start for start, _ in edges), env.inner_end],
        strict=True,
    )
    bare = [_CONTENT.search(view, *gap) is None for gap in gaps]
    # 从第一处空档起，内容改在题注下面；末尾没有内容，说明题注都在下面
    turn = len(mains) if bare[-1] else [*bare, True].index(True)
    cuts = [edges[i - 1][1] if i < turn else edges[i][0] for i in range(1, len(mains))]
    shares = zip([env.inner, *cuts], [*cuts, env.inner_end], strict=True)
    return [
        (caption, (box.start, box.end) if box else share)
        for caption, box, share in zip(mains, boxes, shares, strict=True)
    ]


def _caption_box(caption: Caption, mains: list[Caption], outer: Env) -> Env | None:
    """只装着这一条题注的最外层小页；题注直接写在 ``outer`` 里时为 ``None``。"""
    box = None
    for env in caption.env.ancestors():
        if env is outer or env.name == "document":
            break
        if any(c is not caption and env.start <= c.at < env.end for c in mains):
            break
        if env.base not in SUBFIGURE_ENVS:
            box = env
    return box


def _trim(options: str) -> tuple[float, float, float, float] | None:
    match = re.search(r"\btrim\s*=\s*(?:\{([^{}]*)\}|([^,]*))", options)
    if match is None or not re.search(r"\bclip\b(?!\s*=\s*false)", options):
        return None
    lengths = _LENGTH.findall(match[1] or match[2] or "")
    try:
        left, bottom, right, top = (float(n) * _BP[u or "bp"] for n, u in lengths)
    except ValueError:  # 不是四个长度
        return None
    return left, bottom, right, top


def relative_width(options: str) -> float:
    """图片选项里写的宽度占行宽的比例；没有写时按半行算，按字号定大小的是图标。"""
    number = rf"\s*=\s*({_DECIMAL})\s*"
    if em := re.search(rf"\b(?:width|height){number}(?:em|ex)\b", options):
        return float(em[1]) * _EM
    match = re.search(
        rf"\bwidth\s*=\s*({_DECIMAL}|)\s*\\(?:linewidth|textwidth|columnwidth|hsize)",
        options,
    )
    if match:
        return float(match[1] or 1)
    if match := re.search(rf"\bwidth{number}(cm|in|pt|mm|bp)", options):
        return min(1.0, float(match[1]) * _BP[match[2]] / 397)
    scale = re.search(rf"\bscale{number}(?![\d.])", options)
    return min(1.0, float(scale[1])) if scale else 0.5
