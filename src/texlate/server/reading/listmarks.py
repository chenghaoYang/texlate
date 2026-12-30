r"""有序列表每一项的标记：``1.``、``(a)``、``Step 3:``。"""

from __future__ import annotations

import re
from itertools import count
from typing import TYPE_CHECKING, Final

from texlate.server.reading.counters import numeral

if TYPE_CHECKING:
    from collections.abc import Iterator

#: 各层默认的数字样式与外面的标点。
_DEFAULTS: Final = (
    ("arabic", "{}."),
    ("alph", "({})"),
    ("roman", "{}."),
    ("Alph", "{}."),
)
_LABEL: Final = re.compile(r"label\s*=\s*(\{(?:[^{}]|\{[^{}]*\})*\}|[^,]*)")
_START: Final = re.compile(r"start\s*=\s*(\d{1,9})")
_COUNTER: Final = re.compile(r"\\(arabic|alph|Alph|roman|Roman)\s*(?:\*|\{[^{}]*\})")
#: 旧式写法直接用样子表示：``[(a)]``、``[1)]``、``[i.]``。
_SHORT: Final = {"1": "arabic", "a": "alph", "A": "Alph", "i": "roman", "I": "Roman"}


def item_marks(options: str, depth: int) -> Iterator[str]:
    """按列表选项与嵌套层数依次给出标记。"""
    style, frame = _DEFAULTS[min(depth, len(_DEFAULTS) - 1)]
    label = _LABEL.search(options)
    if label:
        text = label[1].strip()
        if counter := _COUNTER.search(text):
            style = counter[1]
            frame = _shown(text[: counter.start()], text[counter.end() :])
    elif options and "=" not in options:
        found = re.search(r"(?<![A-Za-z])[1aAiI](?![A-Za-z])", options)
        if found:
            style = _SHORT[found[0]]
            frame = _shown(options[: found.start()], options[found.end() :])
    begin = _START.search(options)
    numbers = count(int(begin[1]) if begin else 1)
    return (frame.format(numeral(style, n)) for n in numbers)


def _shown(before: str, after: str) -> str:
    """数字两边的文字，去掉字体命令。"""
    sides = (
        re.sub(r"\\[A-Za-z@]+\*?\s*|[{}]", "", side.replace("~", " "))
        for side in (before, after)
    )
    return "{}".join(sides)
