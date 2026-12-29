"""摘要与章节标题的纯文字，供论文库和速览使用：论文自己的命令已展开，公式写作 ``$…$``。"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any, Final

from texlate.server.reading.front import read_front
from texlate.server.reading.inline import plain
from texlate.server.reading.texts import TextReader

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping

    from texlate.server.reading.environments import Span
    from texlate.server.reading.naming import Lang
    from texlate.server.reading.outline import Env
    from texlate.server.reading.paper import Paper

#: 只有数字和这些符号的公式直接写成文字，搜索「8×」「35%」才找得到。
_SYMBOLS: Final = {
    r"\times": "×",
    r"\pm": "±",
    r"\%": "%",
    r"\sim": "~",
    r"\approx": "≈",
    r"\leq": "≤",
    r"\geq": "≥",
    r"\le": "≤",
    r"\ge": "≥",
    r"\,": " ",
}
_FORMULA: Final = re.compile(r"\$([^$]+)\$")
_AMOUNT: Final = re.compile(r"[\d.,+×±=%~≈≤≥<>/ -]+")


def read_abstract(
    paper: Paper, rows: Mapping[int, Mapping[str, Any]]
) -> tuple[str, str]:
    """``(原文, 译文)``，``rows`` 是译本里的双语译块；没有摘要或还没译时为空串。"""
    span = _abstract_span(paper)
    found = TextReader(paper, rows).pair(*span) if span else None
    if found is None:
        return "", ""
    return amounts(plain(found["en"])), amounts(plain(found["zh"] or []))


def read_heading(paper: Paper, row: Mapping[str, Any], lang: Lang, tex: str) -> str:
    """一个章节标题的文字；``row`` 是它在译本里的那一行。"""
    return amounts(plain(paper.reader.read(tex, row.get("ph"), lang)))


def amounts(text: str) -> str:
    r"""把 ``$8\times$``、``$\pm 0.3$`` 这样的数量写成文字，其余公式不动。"""

    def shown(match: re.Match[str]) -> str:
        value = match[1]
        for command, symbol in _SYMBOLS.items():
            value = value.replace(command, symbol)
        return value.strip() if _AMOUNT.fullmatch(value) else match[0]

    return _FORMULA.sub(shown, text)


def _abstract_span(paper: Paper) -> Span | None:
    """摘要的范围：写成环境或命令的取里面的内容，否则取标成摘要的译块。"""
    front = read_front(paper)
    env = front.abstract or next(
        (env for env in _walk(paper.outline.root) if env.base == "abstract"), None
    )
    if env:
        return env.inner, env.inner_end
    chunks = [chunk for chunk in paper.chunks if chunk.kind == "abstract"]
    return (chunks[0].start, chunks[-1].end) if chunks else None


def _walk(env: Env) -> Iterator[Env]:
    for child in env.children:
        yield child
        yield from _walk(child)
