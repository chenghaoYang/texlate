"""原文 PDF 的版面：每页有哪些文字行，某块地方里实际印了什么。"""

from __future__ import annotations

import html
import re
import tempfile
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from texlate.server.reading.render import page_sizes, run_tool

_PAGE: Final = re.compile(r"<page [^>]*>(.*?)</page>", re.DOTALL)
_LINE: Final = re.compile(
    r'<line xMin="(-?[\d.]+)" yMin="(-?[\d.]+)" xMax="(-?[\d.]+)" yMax="(-?[\d.]+)">'
    r"(.*?)</line>",
    re.DOTALL,
)
_WORD: Final = re.compile(r">([^<]*)</word>")
_COMMAND: Final = re.compile(r"\\[A-Za-z@]+\*?")
_NOT_LETTER: Final = re.compile(r"[^a-z0-9]+")
#: 灰度不低于这个值算白纸。
_WHITE: Final = 250
#: 单独一条横线：不超过这么高，占去一半以上宽度，下面空出至少这么多。
_RULE_HEIGHT: Final = 2
_RULE_WIDTH: Final = 0.5
_RULE_GAP: Final = 5


@dataclass(frozen=True, slots=True)
class Area:
    """页面上的长方形，单位为点，原点在左上角。"""

    left: float
    top: float
    right: float
    bottom: float

    @property
    def width(self) -> float:
        """宽度。"""
        return self.right - self.left

    @property
    def height(self) -> float:
        """高度。"""
        return self.bottom - self.top

    def shares_column(self, other: Area) -> bool:
        """左右方向的重叠是否超过较窄者的三成。"""
        overlap = min(self.right, other.right) - max(self.left, other.left)
        return overlap > 0.3 * min(self.width, other.width)


@dataclass(frozen=True, slots=True)
class Line(Area):
    """一行文字。"""

    text: str = ""


@dataclass(frozen=True, slots=True)
class Page:
    """一页；``number`` 从 1 起。"""

    number: int
    width: float
    height: float
    lines: tuple[Line, ...]


def letters(text: str) -> str:
    """只留小写字母与数字，用来跨越连字、公式记号和换行比较两段文字。"""
    plain = unicodedata.normalize("NFKD", _COMMAND.sub(" ", text)).lower()
    return _NOT_LETTER.sub("", plain)


def read_pages(pdf: Path) -> list[Page]:
    """读出每页的文字行，按从上到下排列；文件损坏或没有文字层时行为空。"""
    with tempfile.TemporaryDirectory(prefix="texlate-pages-") as tmp:
        out = Path(tmp) / "pages.html"
        args = ["-bbox-layout", "-cropbox", str(pdf), str(out)]
        run_tool("pdftotext", args, pdf, Path(tmp))
        if not out.is_file():
            return []
        text = out.read_text(encoding="utf-8", errors="replace")
    # 这份输出里的页面宽高是旋转之前的，和文字的坐标对不上，所以另外去问
    sheets = zip(page_sizes(pdf, 1, -1), _PAGE.findall(text), strict=False)
    return [
        Page(number, *size, tuple(_lines(body)))
        for number, (size, body) in enumerate(sheets, 1)
    ]


def _lines(body: str) -> list[Line]:
    lines: list[Line] = []
    for left, top, right, bottom, words in _LINE.findall(body):
        text = html.unescape(" ".join(_WORD.findall(words)))
        edges = float(left), float(top), float(right), float(bottom)
        lines.append(Line(*edges, text=text))
    return sorted(lines, key=lambda line: (line.top, line.left))


def ink_in(
    pdf: Path, page: Page, area: Area, *, skip_rule: bool = False
) -> Area | None:
    """``area`` 里真正有墨迹的范围；整块空白时为 ``None``。

    ``skip_rule`` 去掉顶上孤零零的一条横线，它多半是上一张表的底线。
    """
    with tempfile.TemporaryDirectory(prefix="texlate-pages-") as tmp:
        root = Path(tmp) / "ink"
        numbers = ["-f", str(page.number), "-l", str(page.number)]
        args = ["-gray", "-r", "72", "-cropbox", "-singlefile", "-hide-annotations"]
        run_tool("pdftoppm", [*args, *numbers, str(pdf), str(root)], pdf, Path(tmp))
        image = root.with_suffix(".pgm")
        if not image.is_file():
            return None
        data = image.read_bytes()
    head = re.match(rb"P5\s+(\d+)\s+(\d+)\s+255\s", data)
    if head is None:
        return None
    width, height = int(head[1]), int(head[2])
    left, right = max(0, int(area.left)), min(width, round(area.right) + 1)
    marks = bytes(0 if value >= _WHITE else 1 for value in range(256))
    rows: list[tuple[int, int, int]] = []
    for y in range(max(0, int(area.top)), min(height, round(area.bottom))):
        start = head.end() + y * width
        row = data[start + left : start + right].translate(marks)
        if (first := row.find(1)) >= 0:
            rows.append((y, left + first, left + row.rfind(1) + 1))
    if skip_rule:
        rows = _without_rule(rows, area.width)
    if not rows:
        return None
    return Area(
        left=min(row[1] for row in rows),
        top=rows[0][0],
        right=max(row[2] for row in rows),
        bottom=rows[-1][0] + 1,
    )


def _without_rule(
    rows: list[tuple[int, int, int]], width: float
) -> list[tuple[int, int, int]]:
    count = next(
        (i for i in range(1, len(rows)) if rows[i][0] - rows[i - 1][0] >= _RULE_GAP), 0
    )
    wide = all(right - left > _RULE_WIDTH * width for _, left, right in rows[:count])
    return rows[count:] if 0 < count <= _RULE_HEIGHT and wide else rows
