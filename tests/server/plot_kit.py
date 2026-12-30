"""「一个数字」配图的测试用具：一张 LaTeX 表格、它印在 PDF 上的样子，和说到它的一条论点。

表格都是照 ACL、NeurIPS、IEEE 双栏论文常见的排法编的，方法名和数都是假的。
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING

from explore_library import paper, reading
from reading_kit import one_page_pdf, write_paper
from story_kit import desk_of

from texlate.server.evidence import Pages
from texlate.server.explore.stories.number import numbers
from texlate.server.explore.stories.plot import plotted
from texlate.server.explore.tables import read_tables
from texlate.server.schemas.blocks import Cite, Stat

if TYPE_CHECKING:
    from pathlib import Path

    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.stories.desk import Draft
    from texlate.server.explore.tables import Table

_PACKAGES = r"\usepackage{booktabs,multirow,natbib,xcolor}"
_COLUMNS = (60, 150, 205)
NAME = "TreeDraft"
#: 多数表格配的论点：``Acc. (%)`` 一列的 81.2，和 ``Latency (ms)`` 一列的 95
CLAIM = "准确率达到 81.2%，时延只有 95 ms。"
#: 表格印在第几页
PAGE = 4


def table(spec: str, head: str, body: str, caption: str = "Results.") -> str:
    """一张 booktabs 表格；``head`` 与 ``body`` 照源码写。"""
    return rf"""\begin{{table}}\centering\caption{{{caption}}}
\begin{{tabular}}{{{spec}}}\toprule
{head}\midrule
{body}\bottomrule
\end{{tabular}}\end{{table}}"""


def tables_of(folder: Path, *sources: str) -> list[Table]:
    """源码里的几张表。"""
    row = write_paper(folder, "\n\n".join(sources), _PACKAGES)
    return read_tables(folder, row, [], None)


def told(claim: str | Stat, quote: str, page: int = PAGE) -> LibraryPaper:
    """精读里只有一条论点，或一个关键数字的论文。"""
    if isinstance(claim, Stat):
        cite = Cite(page=page, quote=quote, found=True)
        stats, text = [claim.model_copy(update={"cite": cite})], claim.label
    else:
        stats, text = [], claim
    limits = ["只测了一个模型。"]
    read = reading(stats=stats, findings=[(text, page, quote)], limitations=limits)
    return paper("a", f"{NAME}: Faster Decoding", "spec", reading=read)


def story(claim: str | Stat, quote: str, page: int = PAGE) -> Draft:
    """这条论点写成的故事，还没有配图。"""
    (draft,) = numbers(desk_of(told(claim, quote, page)))
    return draft


def plot(
    folder: Path,
    source: str | tuple[str, ...],
    page: str,
    claim: str | Stat,
    quote: str,
) -> Draft | None:
    """配好图的故事；配不成时为空。``page`` 是第 ``PAGE`` 页上印着的字。"""
    sources = (source,) if isinstance(source, str) else source
    draft = story(claim, quote)
    return plotted(draft, tables_of(folder, *sources), Pages({PAGE: page}), NAME)


def printed(tables: list[Table]) -> str:
    """几张表印在一页上的样子：合并的格子只印一次，上下标的记号不印。"""
    lines: list[str] = []
    for one in tables:
        lines.append(f"Table {one.number}: {one.caption}")
        seen: set[int] = set()
        for row in (*one.heads, *one.rows):
            fresh = {id(entry): entry.text for entry in row if id(entry) not in seen}
            seen |= fresh.keys()
            texts = [re.sub(r"[_^](?=\S)", "", text) for text in fresh.values()]
            lines.append("  " + "    ".join(filter(None, texts)))
    return "\n".join(lines)


def drawn(
    folder: Path,
    source: str,
    claim: str | Stat = CLAIM,
    quote: str = f"{NAME} 81.2 95",
    name: str = NAME,
) -> Draft | None:
    """同 :func:`plot`，页面照源码印出来，一个数也不差：画不出来只会是因为不该画。"""
    tables = tables_of(folder, source)
    pages = Pages({PAGE: printed(tables)})
    return plotted(story(claim, quote), tables, pages, name)


def two_columns(
    rows: list[tuple[str, ...]], left: list[str], right: list[str]
) -> bytes:
    """双栏的一页 PDF：左栏上面是表格，下面和右栏是正文。"""
    placed = [
        (x, 688 - 12 * n, cell)
        for n, row in enumerate(rows)
        for x, cell in zip(_COLUMNS, row, strict=True)
    ]
    below = 688 - 12 * len(rows) - 10
    placed += [(54, below - 12 * n, line) for n, line in enumerate(left)]
    placed += [(315, 700 - 12 * n, line) for n, line in enumerate(right)]
    marks = [f"BT /F 9 Tf {x} {y} Td ({_safe(text)}) Tj ET" for x, y, text in placed]
    return one_page_pdf("/MediaBox[0 0 612 792]", "\n".join(marks))


def _safe(text: str) -> str:
    return text.replace("(", r"\(").replace(")", r"\)")
