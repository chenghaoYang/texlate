r"""从原文 PDF 里裁出由 TeX 直接排成的图、表和算法。

TikZ 画的图、文字拼成的图没有图片文件，成品只在原文 PDF 里。做法是先按题注文字找到
它在哪一页哪几行，再向上（题注在上方时向下）取到最近一行不属于它的文字为止，最后按
墨迹收紧。页面上的每行文字都拿去和源码对照，由此知道它是正文、别的浮动体还是图内文字。
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from texlate.server.reading.commands import DRAWING_ENVS
from texlate.server.reading.figures import Graphic
from texlate.server.reading.inline import plain
from texlate.server.reading.macros import expand
from texlate.server.reading.pages import Area, Line, Page, ink_in, letters, read_pages

if TYPE_CHECKING:
    from collections.abc import Iterable
    from pathlib import Path

    from texlate.server.reading.figures import SourceFigure
    from texlate.server.reading.outline import Caption
    from texlate.server.reading.paper import Paper

_NAMES: Final = {
    "figure": "Figure|Fig",
    "table": "Table|Tab",
    "algorithm": "Algorithm|Alg",
    "listing": "Listing",
}
_DRAWINGS: Final = re.compile(
    rf"\\begin\s*\{{({'|'.join(sorted(DRAWING_ENVS))})\}}.*?\\end\s*\{{\1\}}", re.DOTALL
)
_SECTION_NUMBER: Final = re.compile(r"^(?:[A-Z]|\d+|[IVX]+)(?:\.\d+)*\.?\s+")
_ANY_CAPTION: Final = re.compile(
    rf"(?:{'|'.join(_NAMES.values())})\.?\s*(?:[A-Z]?[.\d]*\d|[IVX]+)\b",
    re.IGNORECASE,
)
#: 题注至少对上这么多个字母才算找到；更短的题注要求整条对上大半。
_SURE: Final = 15
#: 用连续几个词去源码里找一行文字，词太少会把图例、坐标轴误认成正文。
_WINDOW: Final = 4
_MIN_PROBE: Final = 12
#: 表格里的一行可能只有几个数。
_UNSURE: Final = 2
_MIN_CELLS: Final = 3
_MIN_DIGITS: Final = 6
#: 图里的一小段文字，至少这么多字母才拿去和图的源码对照。
_MIN_WORD: Final = 3
#: 页眉在这么多页上重复出现。
_REPEATED: Final = 3
#: 长到这么多字母的行用来估计版心与栏数。
_LONG_LINE: Final = 30
_ENOUGH_LINES: Final = 8
_MARGIN: Final = 0.04
_FLOWING: Final = 0.6
_INDENT: Final = 24.0
_PADDING: Final = 3.0
#: 字形会略微超出 PDF 里登记的行高，紧邻文字的一侧让开这么多。
_CLEAR: Final = 2.0
#: 裁出来不到这么高或这么宽，说明没有找对地方。
_MIN_SIZE: Final = 14.0


@dataclass(frozen=True, slots=True)
class _Found:
    """题注在页面上的位置；``rows`` 是属于它的文字行。"""

    page: Page
    block: Area
    rows: frozenset[Line]


@dataclass(frozen=True, slots=True)
class _Text:
    """版心左右边界，以及每一栏的左缘；双栏时有两个。"""

    left: float
    right: float
    columns: tuple[float, ...]

    @property
    def double(self) -> bool:
        """是否双栏。"""
        return len(self.columns) > 1

    @property
    def column_width(self) -> float:
        """一栏的宽度。"""
        return self.columns[1] - self.left if self.double else self.right - self.left

    def flows(self, line: Line) -> bool:
        """这一行像不像正文：从栏的左缘（或段首缩进处）起，或占去大半栏。

        图里的文字也会和正文用词相同，要靠位置区分。
        """
        return line.width > _FLOWING * self.column_width or any(
            -_PADDING < line.left - left < _INDENT for left in self.columns
        )


class Cropper:
    """在一份原文 PDF 里按题注定位浮动体。"""

    def __init__(self, paper: Paper, pdf: Path) -> None:
        """读入整份 PDF 的文字行；一篇论文只建一次。"""
        self.pdf = pdf
        self.paper = paper
        self.pages = read_pages(pdf)
        view = paper.source.view
        #: 正文、题注与表格的文字；画图代码里的坐标和图例不算。
        self.prose = letters(_DRAWINGS.sub(" ", view))
        self.headings = {letters(view[h.start : h.end]) for h in paper.outline.headings}
        edges = (
            line.text
            for page in self.pages
            for line in page.lines
            if _at_edge(line, page)
        )
        self.running = {t for t, count in Counter(edges).items() if count >= _REPEATED}
        self.usual = _text_area([line for page in self.pages for line in page.lines])

    def crop_figure(self, figure: SourceFigure) -> Graphic | None:
        """整张图在 PDF 里的那一块；没有题注的图无从定位。"""
        if figure.caption is None:
            return None
        return self.crop(figure.caption, figure.start, figure.end)

    def crop(self, caption: Caption, start: int, end: int) -> Graphic | None:
        """源码 ``[start, end)`` 里带着 ``caption`` 的浮动体在 PDF 里的那一块。"""
        found = self._find(caption)
        if found is None:
            return None
        tex = self.paper.source.text[start:end]
        own = letters(tex) + letters(expand(tex, self.paper.macros))
        text = self._text(found.page)
        column = self._column(found, text, own)
        above, below = self._sides(found, column, own)
        order = [above, below]
        inside = [self._own_lines(found, area, own) for area in order]
        if inside[1] and (caption.kind != "figure" or not inside[0]):
            order.reverse()
        for area in order:
            if area.height < _MIN_SIZE:
                continue
            figure = caption.kind == "figure"
            ink = ink_in(self.pdf, found.page, area, skip_rule=figure)
            if ink and ink.height > _MIN_SIZE and ink.width > _MIN_SIZE:
                return self._graphic(found.page, _pad(ink, area), text, start)
        return None

    def _graphic(self, page: Page, area: Area, text: _Text, at: int) -> Graphic:
        trim = area.left, page.height - area.bottom, page.width - area.right, area.top
        width = min(1.0, area.width / max(1.0, text.right - text.left))
        return Graphic(self.pdf, at, page.number, trim, round(width, 3))

    # ---------------------------------------------------------- 找题注

    def _find(self, caption: Caption) -> _Found | None:
        """题注所在的页与行；正文里提到「Figure 3 shows …」的句子不会对上题注文字。"""
        tex = self.paper.source.text[caption.start : caption.end]
        wanted = letters(plain(self.paper.reader.read(tex)))
        numbered = re.compile(
            rf"(?:{_NAMES.get(caption.kind, caption.kind)})\.?\s*(?P<number>[\w.]*\w)",
            re.IGNORECASE,
        )
        best: tuple[int, Page, list[Line]] | None = None
        by_number: list[tuple[Page, list[Line]]] = []
        for page in self.pages:
            for line in page.lines:
                match = numbered.match(line.text)
                if match is None and caption.number:
                    continue
                row = _same_row(line, page.lines)
                begin = match.end() - len(line.text) if match else 0
                got = "".join(letters(piece.text) for piece in row[1:])
                got = letters(line.text[begin:] if begin else line.text) + got
                got += "".join(letters(n.text) for n in _below(line, page.lines))
                score = _common(got, wanted)
                if match and match["number"].rstrip(".") == caption.number:
                    by_number.append((page, row))
                    score += 1
                if score > (best[0] if best else 0):
                    best = score, page, row
        if best and best[0] >= min(_SURE, max(4, 0.6 * len(wanted))):
            return self._block(best[1], best[2], wanted)
        if caption.number and len(by_number) == 1:
            return self._block(*by_number[0], wanted)
        return None

    def _block(self, page: Page, row: list[Line], wanted: str) -> _Found:
        """从题注第一行往下，把其余各行收进来；中间一两行认不出时先存着。"""
        rows, unsure = list(row), []
        block, pitch = _around(rows), row[0].height
        for line in page.lines:
            if line in rows or line.top < block.top - 2 or line.height < pitch / 2:
                continue
            beside = line.top < block.bottom - 0.4 * pitch
            near = line.left - block.right < _MIN_PROBE and line.right > block.left
            if not (near if beside else line.shares_column(block)):
                continue
            gap = line.top - _around([*rows, *unsure]).bottom
            if gap > 0.8 * pitch or len(unsure) > _UNSURE:
                break
            if any(probe in wanted for probe in _probes(line.text, 3)):
                rows += [*unsure, line]
                block, unsure = _around(rows), []
            else:
                unsure.append(line)
        return _Found(page, block, frozenset(rows))

    # ---------------------------------------------------------- 划范围

    def _text(self, page: Page) -> _Text:
        here = _text_area(page.lines)
        return here or self.usual or _Text(0, page.width, (0,))

    def _column(self, found: _Found, text: _Text, own: str) -> Area:
        """浮动体占的左右范围：通栏、单栏、并排题注中的一份，或文字绕排的一角。"""
        page, block = found.page, found.block
        left, right = self._reach(page, text)
        middle = (text.left + text.right) / 2
        if text.double and (block.right < middle + 4 or block.left > middle - 4):
            if block.right < middle + 4:
                right = middle
            else:
                left = middle
        for line in page.lines:
            if line in found.rows or line.shares_column(block):
                continue
            level = line.top < block.bottom and line.bottom > block.top
            caption = bool(_ANY_CAPTION.match(line.text))
            if not level or not (caption or self._foreign(line, page, own)):
                continue
            if line.left >= block.right:
                edge = (line.left + block.right) / 2 if caption else line.left - 2
                right = min(right, edge)
            elif line.right <= block.left:
                edge = (line.right + block.left) / 2 if caption else line.right + 2
                left = max(left, edge)
        return Area(left, block.top, right, block.bottom)

    @staticmethod
    def _reach(page: Page, text: _Text) -> tuple[float, float]:
        """图可以伸进页边；页边印着行号之类的数字时只到版心。"""
        numbers = [line for line in page.lines if line.text.strip().isdigit()]
        left, right = page.width * _MARGIN / 2, page.width * (1 - _MARGIN / 2)
        if any(line.right < text.left and not _at_edge(line, page) for line in numbers):
            left = text.left - _PADDING
        if any(line.left > text.right and not _at_edge(line, page) for line in numbers):
            right = text.right + _PADDING
        return left, right

    def _sides(self, found: _Found, column: Area, own: str) -> tuple[Area, Area]:
        """题注上方与下方、到最近一行别处文字为止的两块。"""
        page, block = found.page, found.block
        top, bottom = page.height * _MARGIN, page.height * (1 - _MARGIN)
        outside: Line | None = None
        for line in page.lines:
            if line in found.rows or not line.shares_column(column):
                continue
            if not self._foreign(line, page, own) and not _continues(line, outside):
                continue
            outside = line
            if line.bottom <= block.top + 3:
                top = max(top, line.bottom)
            elif line.top >= block.bottom - 3:
                bottom = min(bottom, line.top)
        above = Area(column.left, top + _CLEAR, column.right, block.top - _CLEAR)
        below = Area(column.left, block.bottom + _CLEAR, column.right, bottom - _CLEAR)
        return above, below

    def _own_lines(self, found: _Found, area: Area, own: str) -> int:
        """这一块里有几段文字来自浮动体自己的源码。"""
        return sum(
            area.top <= line.top
            and line.bottom <= area.bottom
            and line.shares_column(area)
            and len(word := letters(line.text)) >= _MIN_WORD
            and word in own
            for line in found.page.lines
        )

    def _foreign(self, line: Line, page: Page, own: str) -> bool:
        """这一行是否属于浮动体之外：正文、别的浮动体、标题、页眉页码。"""
        if line.height > line.width:  # 竖排的坐标轴名
            return False
        if _at_edge(line, page) and (
            line.text in self.running or line.text.strip().isdigit()
        ):
            return True
        text = self._text(page)
        probes = _probes(line.text)
        inside = sum(probe in own for probe in probes)
        outside = sum(probe in self.prose and probe not in own for probe in probes)
        if outside > inside:
            named = _ANY_CAPTION.match(line.text)
            return bool(named) or _numeric(line.text) or text.flows(line)
        return not inside and self._heading(line, page, text)

    def _heading(self, line: Line, page: Page, text: _Text) -> bool:
        """章节标题：编号与文字常被切成两段，从版心左缘算起。"""
        row = [
            other
            for other in page.lines
            if abs(other.bottom - line.bottom) < 0.4 * line.height
            and other.left <= line.left
        ]
        whole = _SECTION_NUMBER.sub("", " ".join(other.text for other in row))
        start = min(other.left for other in row)
        near = any(abs(start - left) < _PADDING for left in text.columns)
        return near and letters(whole) in self.headings


def _continues(line: Line, previous: Line | None) -> bool:
    """紧接着上一行、没有它宽：段落或题注末尾那几个词单独看认不出来。"""
    return (
        previous is not None
        and previous.left - 2 < line.left
        and line.right < previous.right
        and 0 < line.top - previous.top < 1.5 * previous.height
        and abs(line.height - previous.height) < 0.2 * previous.height
    )


def _at_edge(line: Line, page: Page) -> bool:
    """是否在页眉页脚的位置。"""
    edge = 2 * _MARGIN * page.height
    return line.bottom < edge or line.top > page.height - edge


def _numeric(text: str) -> bool:
    """表格里那种数字多的行。"""
    digits = sum(c.isdigit() for c in text)
    return digits >= _MIN_DIGITS and len(text.split()) >= _MIN_CELLS


def _probes(text: str, window: int = _WINDOW) -> list[str]:
    """能代表一行文字的几个片段：每几个相连的词一段，数字多的行整行一段。"""
    words = text.split()
    if _numeric(text) and len(words) <= window:
        return [letters(text)]
    pieces = (
        letters(" ".join(words[i : i + window])) for i in range(len(words) - window + 1)
    )
    return [piece for piece in pieces if len(piece) >= _MIN_PROBE]


def _text_area(lines: Iterable[Line]) -> _Text | None:
    """由较长的文字行估计版心；行数太少时没有把握，返回 ``None``。"""
    long = [line for line in lines if len(letters(line.text)) >= _LONG_LINE]
    if len(long) < _ENOUGH_LINES:
        return None
    left = sorted(line.left for line in long)[len(long) // 20]
    right = sorted(line.right for line in long)[-1 - len(long) // 20]
    middle = (left + right) / 2
    second = Counter(round(line.left) for line in long if line.left > middle - 4)
    narrow = sum(
        line.width < 0.55 * (right - left) for line in long
    )  # 一栏不到版心的一半
    if second and narrow > 0.6 * len(long):
        return _Text(left, right, (left, float(second.most_common(1)[0][0])))
    return _Text(left, right, (left,))


def _same_row(line: Line, lines: Iterable[Line]) -> list[Line]:
    """同一基线上紧挨着的各段；双栏排版常把一行切成几段。"""
    row = [line]
    for other in sorted(lines, key=lambda other: other.left):
        level = abs(other.bottom - line.bottom) < 0.4 * line.height
        if level and 0 <= other.left - row[-1].right < _MIN_PROBE:
            row.append(other)
    return row


def _below(line: Line, lines: Iterable[Line]) -> list[Line]:
    following = [
        other
        for other in lines
        if 0.5 * line.height < other.top - line.top < 4 * line.height
        and other.shares_column(line)
    ]
    return following[:4]


def _around(lines: list[Line]) -> Area:
    return Area(
        min(line.left for line in lines),
        min(line.top for line in lines),
        max(line.right for line in lines),
        max(line.bottom for line in lines),
    )


def _pad(ink: Area, area: Area) -> Area:
    return Area(
        max(area.left, ink.left - _PADDING),
        max(area.top, ink.top - _PADDING),
        min(area.right, ink.right + _PADDING),
        min(area.bottom, ink.bottom + _PADDING),
    )


def _common(left: str, right: str) -> int:
    size = 0
    for a, b in zip(left, right, strict=False):
        if a != b:
            break
        size += 1
    return size
