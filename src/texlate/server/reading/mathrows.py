r"""公式块：按行切开，去掉只与排版有关的命令，配上编号。"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any, Final

from texlate.latex.chars import strip_brace_comments

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence

    from texlate.server.reading.naming import Label

#: 每行各占一个编号的公式环境；其余带编号的公式环境整体一个编号。
ROW_NUMBERED: Final = frozenset(
    {"align", "alignat", "gather", "flalign", "eqnarray", "xalignat"}
)
ONE_NUMBERED: Final = frozenset({"equation", "multline", "dmath"})
NUMBERED: Final = ROW_NUMBERED | ONE_NUMBERED
MATH_ENVS: Final = NUMBERED | {"displaymath", "math"}

#: 换行可以带星号和行距：``\\\\*[3pt]``；空一格再写的方括号属于下一行的内容。
_ROW_TOKEN: Final = re.compile(
    r"\\\\\*?(?:\[[^\[\]]*\])?|\\(begin|end)\s*\{[^{}]*\}|\\.|[{}]",
    re.DOTALL,
)
_LABEL: Final = re.compile(r"\\label\s*\{([^{}]*)\}")
_NOISE: Final = re.compile(
    r"\\(?:label|tag\*?)\s*\{[^{}]*\}|\\(?:nonumber|notag)(?![A-Za-z@])"
    r"|(?<!\\)%[^\n]*"
)
_REFERENCE: Final = re.compile(r"\\(eqref|ref|cref|Cref|autoref)\*?\s*\{([^{}]*)\}")


def split_rows(text: str, start: int, end: int) -> list[tuple[int, int]]:
    r"""按最外层的 ``\\`` 把公式环境切成行；内层矩阵、``cases`` 的换行不算。"""
    rows, begin, depth, pos = [], start, 0, start
    while match := _ROW_TOKEN.search(text, pos, end):
        pos = match.end()
        piece = match[0]
        if match[1] == "begin" or piece == "{":
            depth += 1
        elif match[1] == "end" or piece == "}":
            depth -= 1
        elif piece.startswith("\\\\") and depth == 0:
            rows.append((begin, match.start()))
            begin = pos
    rows.append((begin, end))
    return rows


def numbered_in(tex: str) -> int:
    """这段公式里有几个带编号的环境；``subequations`` 能装几个，注释掉的不算。"""
    names = re.findall(r"\\begin\s*\{([^{}]*)\}", strip_brace_comments(tex))
    return sum(name in NUMBERED for name in names)


def display(
    env: str,
    body: str,
    labels: Mapping[str, Label],
    numbers: Sequence[str] = (),
) -> dict[str, Any]:
    r"""公式块片段。

    ``rows`` 每行一条（内容、编号、标签）；``env`` 是去掉星号的环境名，``\[…\]``
    一类没有名字的写作空串。``numbers`` 与非空行一一对应，缺省为不编号。
    """
    base = env.rstrip("*")
    spans = split_rows(body, 0, len(body)) if base in ROW_NUMBERED else [(0, len(body))]
    rows: list[dict[str, Any]] = []
    for start, end in spans:
        raw = body[start:end]
        if not raw.strip():
            continue
        number = numbers[len(rows)] if len(rows) < len(numbers) else ""
        row: dict[str, Any] = {"tex": clean(raw, labels), "number": number}
        if keys := [key.strip() for key in _LABEL.findall(raw)]:
            row["labels"] = keys
        rows.append(row)
    return {"type": "display", "env": base, "rows": rows}


def clean(tex: str, labels: Mapping[str, Label]) -> str:
    """去掉标签、编号命令与注释；公式里的引用换成编号。"""

    def number(match: re.Match[str]) -> str:
        label = labels.get(match[2].strip())
        shown = label.number if label else "?"
        return f"({shown})" if match[1] == "eqref" else shown

    return _REFERENCE.sub(number, _NOISE.sub("", tex)).strip()
