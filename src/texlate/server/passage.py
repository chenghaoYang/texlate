"""引文在原文 PDF 页面上的位置，以及标好引文的局部截图。

坐标来自核对引文时用的同一个提取器，因此核对得过的引文都找得到。截图是一张自带
白底的 SVG，位图内嵌、引文涂黄，前端用一个 ``<img>`` 就能显示。
"""

from __future__ import annotations

import base64
import html
import os
import re
import tempfile
from dataclasses import dataclass
from itertools import pairwise
from pathlib import Path
from typing import TYPE_CHECKING, Final, NamedTuple

from texlate.core.sandbox import find_tool, run_process
from texlate.server.evidence import spell, squash
from texlate.server.reading.pages import letters

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence

_PAGE: Final = re.compile(
    r'<page width="([\d.]+)" height="([\d.]+)">(.*?)</page>', re.DOTALL
)
_WORD: Final = re.compile(
    r'<word xMin="(-?[\d.]+)" yMin="(-?[\d.]+)" xMax="(-?[\d.]+)" yMax="(-?[\d.]+)">'
    r"(.*?)</word>",
    re.DOTALL,
)
_CAPTION: Final = re.compile(r"(?:Table|Tab\.|Figure|Fig\.)\s*\w", re.IGNORECASE)
#: PDF 不可信：子进程只拿到运行和字体缓存所需的变量，不继承模型密钥。
_ENV_KEYS: Final = ("PATH", "HOME", "TMPDIR", "LANG", "XDG_CACHE_HOME")
_TIMEOUT: Final = 12.0

#: 截图最宽、最高多少 CSS 像素，以及最多放大到 PDF 的几倍。
_WIDE: Final = 520.0
_TALL: Final = 340.0
_ZOOM: Final = 1.6
#: 引文上下各带几行；在表格里时向上一直带到表头。
_ABOVE: Final = 3
_BELOW: Final = 2
_PAD: Final = 6.0
#: 判断分栏时看引文上下这么远；比这还高的词是页边竖排的 arXiv 编号，不算版心。
_NEARBY: Final = 150.0
_UPRIGHT: Final = 40.0
_YELLOW: Final = "#ffd60a"


class Area(NamedTuple):
    """页面上的长方形，单位为点，原点在左上角。"""

    left: float
    top: float
    right: float
    bottom: float

    @property
    def height(self) -> float:
        """高度。"""
        return self.bottom - self.top


@dataclass(frozen=True, slots=True)
class _Word:
    area: Area
    text: str

    def beside(self, other: Area) -> bool:
        """是否与另一处同在一行；上下标比正文矮，按较矮的一方计算重叠。"""
        area = self.area
        overlap = min(area.bottom, other.bottom) - max(area.top, other.top)
        return overlap > 0.5 * min(area.height, other.height)


@dataclass(frozen=True, slots=True)
class Passage:
    """引文在某一页上的位置；``lines`` 每行一块，``frame`` 是截图的范围。"""

    page: int
    width: float
    height: float
    lines: list[Area]
    frame: Area


def locate(pdf: Path, page: int, quote: str) -> Passage | None:
    """在指定页上找引文；页码越界、没有文字层或找不到时返回 ``None``。

    先按行从左到右找，与核对引文时读到的版面文字一致；引文跨行而版面分栏时，
    再按阅读顺序找一遍；最后找跳过了一格的表格行。
    """
    width, height, words = _read(pdf, page)
    rows, needle = _rows(words), squash(quote)
    if not needle:
        return None
    orders = ([word for row in rows for word in row], words)
    found = (
        *(_match(order, needle) for order in orders),
        *(_pick(row, needle) for row in rows),
    )
    hit = next(filter(None, found), None)
    if hit is None:
        return None
    frame = _frame(rows, hit, Area(0, 0, width, height))
    return Passage(page, width, height, _lines(hit), frame)


def picture(pdf: Path, passage: Passage) -> bytes | None:
    """引文所在那一块的截图；画不出来时返回 ``None``。"""
    left, top, right, bottom = passage.frame
    scale = min(_WIDE / (right - left), _ZOOM)
    # 按两倍屏渲染，显示时缩回一半
    dots = scale * 2
    window = {
        "-r": 72 * dots,
        "-x": round(left * dots),
        "-y": round(top * dots),
        "-W": round((right - left) * dots),
        "-H": round((bottom - top) * dots),
    }
    with tempfile.TemporaryDirectory(prefix="texlate-passage-") as tmp:
        image = Path(tmp) / "page.png"
        args = ["-png", "-singlefile", "-hide-annotations"]
        args += [str(part) for option in window.items() for part in option]
        target = str(image.with_suffix(""))
        if _run("pdftoppm", args, pdf, passage.page, target) is None:
            return None
        if not image.is_file():
            return None
        data = base64.b64encode(image.read_bytes()).decode()
    width, height = (right - left) * scale, (bottom - top) * scale
    # 先把各行涂实，再整组变淡，行与行重叠的地方不会更深
    marks = "".join(
        f'<rect x="{(line.left - left) * scale - 2:.1f}" '
        f'y="{(line.top - top) * scale - 1:.1f}" '
        f'width="{(line.right - line.left) * scale + 4:.1f}" '
        f'height="{line.height * scale + 2:.1f}" rx="2"/>'
        for line in passage.lines
    )
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width:.0f}" '
        f'height="{height:.0f}" viewBox="0 0 {width:.1f} {height:.1f}">'
        '<rect width="100%" height="100%" fill="#fff"/>'
        f'<image width="{width:.1f}" height="{height:.1f}" '
        f'href="data:image/png;base64,{data}"/>'
        f'<g fill="{_YELLOW}" opacity=".45" style="mix-blend-mode:multiply">'
        f"{marks}</g></svg>"
    ).encode()


def printed(pdf: Path, page: int) -> list[str]:
    """一页上印着的字母和数字，按阅读顺序与逐行各排一遍；读不出来时都为空。"""
    *_, words = _read(pdf, page)
    orders = words, [word for row in _rows(words) for word in row]
    return [letters(" ".join(word.text for word in order)) for order in orders]


def _run(tool: str, args: list[str], pdf: Path, page: int, out: str) -> str | None:
    """只处理一页，返回标准输出；工具缺失、超时或失败时返回 ``None``。"""
    path = find_tool(tool)
    if path is None:
        return None
    env = {key: os.environ[key] for key in _ENV_KEYS if key in os.environ}
    cmd = [str(path), "-f", str(page), "-l", str(page), "-cropbox", *args]
    code, output, *_ = run_process(
        [*cmd, str(pdf), out], cwd=pdf.parent, env=env, timeout=_TIMEOUT
    )
    return output if code == 0 else None


def _read(pdf: Path, page: int) -> tuple[float, float, list[_Word]]:
    text = _run("pdftotext", ["-bbox", "-enc", "UTF-8"], pdf, page, "-") or ""
    sheet = _PAGE.search(text)
    if sheet is None:
        return 0, 0, []
    words = [
        _Word(Area(*map(float, edges)), spell(html.unescape(word)))
        for *edges, word in _WORD.findall(sheet[3])
    ]
    return float(sheet[1]), float(sheet[2]), words


def _around(words: Iterable[_Word]) -> Area:
    lefts, tops, rights, bottoms = zip(*(word.area for word in words), strict=True)
    return Area(min(lefts), min(tops), max(rights), max(bottoms))


def _rows(words: Sequence[_Word]) -> list[list[_Word]]:
    """把同一高度的词排成一行，行从上到下，词从左到右。"""
    rows: list[list[_Word]] = []
    tallest = Area(0, 0, 0, 0)
    for word in sorted(words, key=lambda word: word.area.top + word.area.bottom):
        if rows and word.beside(tallest):
            rows[-1].append(word)
            tallest = max(tallest, word.area, key=lambda area: area.height)
        else:
            rows.append([word])
            tallest = word.area
    return [sorted(row, key=lambda word: word.area.left) for row in rows]


def _match(words: Sequence[_Word], needle: str) -> list[_Word]:
    """``needle`` 覆盖的那几个词；空白不影响比对。"""
    text, owner = "", []
    for index, word in enumerate(words):
        piece = squash(word.text)
        text += piece
        owner += [index] * len(piece)
    at = text.find(needle)
    return [] if at < 0 else [*words[owner[at] : owner[at + len(needle) - 1] + 1]]


def _pick(row: Sequence[_Word], needle: str) -> list[_Word]:
    """一行里依次拼成 ``needle`` 的词，中间可以隔着没引的词。

    分栏的页提取表格时略去过长的格子，引文照抄的是略去之后的那一行。
    """
    hit: list[_Word] = []
    for word in row:
        piece = squash(word.text)
        if piece and needle.startswith(piece):
            hit.append(word)
            needle = needle.removeprefix(piece)
    return [] if needle else hit


def _lines(words: Iterable[_Word]) -> list[Area]:
    """相邻的词并成一行一块。"""
    groups: list[list[_Word]] = []
    for word in words:
        last = groups[-1][-1].area if groups else None
        if last and word.beside(last) and word.area.left >= last.left:
            groups[-1].append(word)
        else:
            groups.append([word])
    return [_around(group) for group in groups]


# ---------- 截图范围 ----------


def _frame(rows: list[list[_Word]], hit: list[_Word], page: Area) -> Area:
    """引文所在的一栏，带上前后几行；引文在表格里时向上带到表头或题注。"""
    left, right = _column(rows, _around(hit), page)
    inside = [
        [word for word in row if word.area.right > left and word.area.left < right]
        for row in rows
    ]
    column = [row for row in inside if row]
    areas = [_around(row) for row in column]
    own = [i for i, row in enumerate(column) if any(word in hit for word in row)]
    first, last = own[0], own[-1]
    tall = _TALL / min(_WIDE / (right - left), _ZOOM) - 2 * _PAD
    table = any(_tabular(column[i]) for i in own)
    above = first if table else _ABOVE
    while first and above and areas[last].bottom - areas[first - 1].top < tall:
        row, area = column[first - 1], areas[first - 1]
        caption = bool(_CAPTION.match(" ".join(word.text for word in row)))
        full = area.right - area.left > 0.85 * (right - left)
        if table and full and not caption and not _tabular(row):
            break  # 表格上方的正文
        first, above = first - 1, 0 if table and caption else above - 1
    below = _BELOW
    while last + 1 < len(areas) and below:
        if areas[last + 1].bottom - areas[first].top > tall:
            break
        last, below = last + 1, below - 1
    # 上下各留一点白，但不切到邻行
    ceiling = areas[first - 1].bottom + 0.5 if first else page.top
    floor = areas[last + 1].top - 0.5 if last + 1 < len(areas) else page.bottom
    top = max(ceiling, areas[first].top - _PAD)
    bottom = min(floor, areas[last].bottom + _PAD)
    return Area(left, top, right, max(bottom, areas[last].bottom))


def _column(rows: list[list[_Word]], hit: Area, page: Area) -> tuple[float, float]:
    """引文所在一栏的左右边界；附近少有文字跨过页面中线时按双栏处理。"""
    flat = [[w.area for w in row if w.area.height < _UPRIGHT] for row in rows]
    areas = [area for row in flat for area in row] or [hit]
    left = max(page.left, min(*(a.left for a in areas), hit.left) - _PAD)
    right = min(page.right, max(*(a.right for a in areas), hit.right) + _PAD)
    middle = (page.left + page.right) / 2
    near = [row for row in flat if row and abs(row[0].top - hit.top) < _NEARBY]
    crossing = sum(
        any(area.left < middle - 3 and area.right > middle + 3 for area in row)
        for row in near
    )
    if crossing < 0.2 * len(near):
        if hit.right < middle + 6:
            right = max(middle, hit.right)
        elif hit.left > middle - 6:
            left = min(middle, hit.left)
    return left, right


def _tabular(row: list[_Word]) -> bool:
    """一行里有两处以上明显的空，就当作表格的一行。"""
    gaps = (
        after.left - before.right > 1.1 * before.height
        for before, after in pairwise(word.area for word in row)
    )
    return sum(gaps) > 1


__all__ = ["Area", "Passage", "locate", "picture", "printed"]
