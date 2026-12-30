r"""库内论文的表格：从 LaTeX 源码读出来，合并的格子摊开，字照它印出来的样子。

``reading.tables`` 给的是排版用的格子，公式还是 TeX 写法；取数要的是每行一样宽的表，
``$28.4 \pm 1.2$`` 写成 28.4 ± 1.2，和原文 PDF 里的文字对得上。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final

from texlate.server.explore.passages import readable
from texlate.server.reading.document import build_document, walk
from texlate.server.reading.inline import plain
from texlate.server.reading.paper import open_paper, read_translations, spans_of

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping, Sequence
    from pathlib import Path

    from texlate.server.reading.paper import Paper

#: 有这些记号才是 TeX 写法；``Price ($)`` 里单独一个的是美元
_TEX: Final = re.compile(r"[\\{}~]|\$[^$]+\$")
#: 上标的星号、剑号印出来没有那个尖角
_RAISED: Final = re.compile(r"[\^_](?=[*∗†‡§])")
#: 写在正文里的上下标照公式的写法标出来；不标，``61.2`` 右上角的脚注 1 就成了 61.21
_SCRIPTS: Final = {"sup": "^", "sub": "_"}
#: 约等于和一个数不是一回事，不能当成排版记号丢掉
_ABOUT: Final = re.compile(r"\\(?:sim|approx|simeq|thicksim)(?![A-Za-z])")


@dataclass(frozen=True, slots=True)
class Entry:
    """一格里的字；没有翻译过的 ``zh`` 为空。"""

    text: str
    zh: str = ""


type Line = tuple[Entry, ...]


@dataclass(frozen=True, slots=True)
class Table:
    """一张表。``heads`` 是表头各行，``rows`` 是其余各行，每行都一样宽。

    ``caption`` 是原文的题注，没有时为空；单位有时只写在那里。
    """

    number: str
    heads: tuple[Line, ...]
    rows: tuple[Line, ...]
    caption: str = ""


def read_tables(
    folder: Path,
    row: dict[str, Any],
    chunks: Iterable[dict[str, Any]],
    dual: Path | None,
) -> list[Table]:
    """一篇论文正文里有编号的表格；没有源码时为空，源码读不完时抛 ``TooComplexError``。

    ``chunks`` 是译本的各个译块，``dual`` 是双语对照的译文。
    """
    paper = open_paper(folder, row, spans_of(chunks))
    return _tables(paper, read_translations(dual)) if paper else []


def _tables(paper: Paper, translated: Mapping[int, Mapping[str, Any]]) -> list[Table]:
    document = build_document(paper, translated, {})
    return [
        _spread(table, outer["number"], _said((outer.get("caption") or {}).get("en")))
        for outer in walk(document["blocks"])
        if outer["type"] == "float" and outer["number"]
        for table in walk(outer["blocks"])
        if table["type"] == "table"
    ]


def _spread(table: Mapping[str, Any], number: str, caption: str) -> Table:
    """摊开合并的格子：被它盖住的每一格都写着同样的字。"""
    lines: list[Line] = []
    #: 列号 → 上面合并下来的格子还要占几行，和格子里的字
    held: dict[int, tuple[int, Entry]] = {}
    for row in table["rows"]:
        line, cells = list[Entry](), iter(row["cells"])
        while len(line) < len(table["align"]):
            left, entry = held.get(len(line), (0, Entry("")))
            if left:
                held[len(line)] = left - 1, entry
                line.append(entry)
            elif cell := next(cells, None):
                entry = Entry(_said(cell.get("en")), _said(cell.get("zh")))
                for _ in range(cell.get("span", 1)):
                    held[len(line)] = cell.get("rows", 1) - 1, entry
                    line.append(entry)
            else:
                line.append(Entry(""))
        lines.append(tuple(line[: len(table["align"])]))
    head = table["head"]
    return Table(number, tuple(lines[:head]), tuple(lines[head:]), caption)


def _said(parts: Sequence[Any] | None) -> str:
    text = _ABOUT.sub("≈", plain([*map(_raised, parts)])) if parts else ""
    return _RAISED.sub("", readable(text, {}) if _TEX.search(text) else text)


def _raised(part: Any) -> Any:  # noqa: ANN401 -- 片段树是 JSON，文字和各种节点都有
    """上下标前面补上 ``^`` 或 ``_``。"""
    if not isinstance(part, dict) or "children" not in part:
        return part
    inner = [*map(_raised, part["children"])]
    mark = _SCRIPTS.get(part.get("type", ""), "")
    return part | {"children": [mark, *inner] if mark else inner}


__all__ = ["Entry", "Line", "Table", "read_tables"]
