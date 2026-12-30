r"""LaTeX 计数器：递增、清零关系与 ``\the…`` 显示格式。"""

from __future__ import annotations

import re
from dataclasses import dataclass
from string import ascii_lowercase
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from collections.abc import Mapping

_FORMAT: Final = re.compile(
    r"\\(?P<style>arabic|alph|Alph|roman|Roman|@arabic|@alph|@Alph)\s*"
    r"(?:\{|\\c@)(?P<name>[A-Za-z]+)\}?|\\the(?P<the>[A-Za-z]+)"
)
_ROMAN: Final = (
    (1000, "m"),
    (900, "cm"),
    (500, "d"),
    (400, "cd"),
    (100, "c"),
    (90, "xc"),
    (50, "l"),
    (40, "xl"),
    (10, "x"),
    (9, "ix"),
    (5, "v"),
    (4, "iv"),
    (1, "i"),
)
#: 罗马数字没有四千以上的写法，照原样写只会是一长串 m。
_ROMAN_END: Final = 4000
#: 显示格式互相引用的最大层数。
_NESTING: Final = 5


@dataclass(frozen=True, slots=True)
class Count:
    r"""计数器在某处的取值；``shown`` 是 ``\the…`` 显示的文字。"""

    value: int
    shown: str


class Counters:
    r"""一篇文档的全部计数器，缺省值与标准文档类一致。

    ``formats`` 是计数器名 → ``\the…`` 的定义。有序列表的计数器另有两条：前面加
    ``label`` 的是条目前面的标记，加 ``ref`` 的是引用时显示的文字。
    """

    def __init__(self) -> None:
        """章节、图表与子图之间预设清零关系。"""
        self.values: dict[str, int] = {"secnumdepth": 3}
        self.formats: dict[str, str] = {
            "part": r"\Roman{part}",
            "subsection": r"\thesection.\arabic{subsection}",
            "subsubsection": r"\thesubsection.\arabic{subsubsection}",
            "subfigure": r"\alph{subfigure}",
            "subtable": r"\alph{subtable}",
            "enumii": r"\alph{enumii}",
            "enumiii": r"\roman{enumiii}",
            "enumiv": r"\Alph{enumiv}",
            "labelenumi": r"\theenumi.",
            "labelenumii": r"(\theenumii)",
            "labelenumiii": r"\theenumiii.",
            "labelenumiv": r"\theenumiv.",
            "refenumi": r"\theenumi",
            "refenumii": r"\theenumi\theenumii",
            "refenumiii": r"\theenumi(\theenumii)\theenumiii",
            "refenumiv": r"\theenumi(\theenumii)\theenumiii\theenumiv",
        }
        self.children: dict[str, set[str]] = {
            "section": {"subsection"},
            "subsection": {"subsubsection"},
            "figure": {"subfigure"},
            "table": {"subtable"},
        }

    def step(self, name: str) -> str:
        """加一并清零下级，返回新的显示文字。"""
        self.values[name] = self.values.get(name, 0) + 1
        self._reset_children(name)
        return self.show(name)

    def peek(self, name: str) -> str:
        """下一次递增后将会显示的文字，不改变状态。"""
        kept = self.values.get(name, 0)
        self.values[name] = kept + 1
        shown = self.show(name)
        self.values[name] = kept
        return shown

    def within(self, child: str, parent: str) -> None:
        """``child`` 随 ``parent`` 清零，并以其编号为前缀。"""
        self.follow(child, parent, resets=True)
        self.formats[child] = rf"\the{parent}.\arabic{{{child}}}"

    def follow(self, child: str, parent: str, *, resets: bool) -> None:
        """``parent`` 加一时 ``child`` 清不清零。"""
        children = self.children.setdefault(parent, set())
        (children.add if resets else children.discard)(child)

    def _reset_children(self, name: str) -> None:
        for child in self.children.get(name, ()):
            self.values[child] = 0
            self._reset_children(child)

    def show(self, name: str, depth: int = 0) -> str:
        r"""按 ``\the<name>`` 的定义显示当前值。"""
        template = self.formats.get(name)
        if template is None or depth >= _NESTING:
            return str(self.values.get(name, 0))

        def replace(match: re.Match[str]) -> str:
            if match["the"]:
                return self.show(match["the"], depth + 1)
            return numeral(match["style"], self.values.get(match["name"], 0))

        text = _FORMAT.sub(replace, template)
        text = re.sub(r"~|\\[ ,]", " ", text)
        return re.sub(r"\\[A-Za-z@]+\s*|[{}$]", "", text).strip()


def fill(text: str, counts: Mapping[str, Count]) -> str:
    r"""把 ``\thefinding``、``\arabic{finding}`` 写成取值；``counts`` 里没有的原样留着。"""

    def written(match: re.Match[str]) -> str:
        count = counts.get(match["the"] or match["name"])
        if count is None:
            return match[0]
        return count.shown if match["the"] else numeral(match["style"], count.value)

    return _FORMAT.sub(written, text)


def numeral(style: str, value: int) -> str:
    """按 ``arabic``、``alph``、``Roman`` 等样式写出数字。"""
    style = style.lstrip("@")
    text = str(value)
    if style.lower() == "alph" and 0 < value <= len(ascii_lowercase):
        text = ascii_lowercase[value - 1]
    elif style.lower() == "roman" and 0 <= value < _ROMAN_END:
        text = ""
        for unit, sign in _ROMAN:
            text += sign * (value // unit)
            value %= unit
    return text.upper() if style[0].isupper() else text
