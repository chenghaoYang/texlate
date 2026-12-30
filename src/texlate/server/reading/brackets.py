"""找配对的括号，顺带看时限。

没有闭上的括号要一直找到文末；源码里有成千上万个时，每一处单看都很快，合起来没有尽头。
所以重排视图都从这里找，不直接用 ``latex.chars``。
"""

from __future__ import annotations

from texlate.latex import chars
from texlate.server.reading.limits import check


def match_brace(text: str, pos: int, *, verbatim: bool = False) -> int | None:
    """``pos`` 处的 ``{`` 配对的 ``}`` 之后的位置，没有闭上时为 ``None``。"""
    check()
    return chars.match_brace(text, pos, verbatim=verbatim)


def match_bracket(text: str, pos: int) -> int | None:
    """``pos`` 处的 ``[`` 配对的 ``]`` 之后的位置，没有闭上时为 ``None``。"""
    check()
    return chars.match_bracket(text, pos)
