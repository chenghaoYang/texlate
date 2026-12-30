r"""有序列表的编号样式：``[label=(\alph*), ref=…]`` 或 ``[(a)]`` 写进计数器的显示格式。"""

from __future__ import annotations

import re
from typing import Final

from texlate.server.reading.environments import option_value

#: 各层有序列表的计数器，由外到内。
LEVELS: Final = ("enumi", "enumii", "enumiii", "enumiv")
_STAR: Final = re.compile(r"\\(arabic|alph|Alph|roman|Roman)\s*\*")
#: 直接用样子表示的写法：``[(a)]``、``[1)]``、``[i.]``。
_SHORT: Final = {"1": "arabic", "a": "alph", "A": "Alph", "i": "roman", "I": "Roman"}
_SIGN: Final = re.compile(r"(?<![A-Za-z])[1aAiI](?![A-Za-z])")


def list_setting(options: str, name: str) -> str | None:
    """方括号里某一项的取值；没有写时为 ``None``。"""
    span = option_value(options, (0, len(options)), name)
    return options[slice(*span)].strip() if span else None


def list_formats(options: str, counter: str) -> dict[str, str]:
    r"""方括号选项 → 这个列表要改用的显示格式，键的含义见 ``Counters``；没有写样式时为空。

    标记写成什么样，引用时就显示成什么样，除非另外写了 ``ref``。
    """
    shown = {
        name: _STAR.sub(rf"\\\1{{{counter}}}", text)
        for name in ("label", "ref")
        if (text := list_setting(options, name))
    }
    if label := shown.get("label"):
        return {
            f"label{counter}": label,
            f"ref{counter}": rf"\the{counter}",
            counter: shown.get("ref", label),
        }
    for part in options.split(","):
        if "=" not in part and (sign := _SIGN.search(part)):
            before, after = part[: sign.start()], part[sign.end() :]
            return {
                f"label{counter}": rf"{before}\the{counter}{after}",
                counter: rf"\{_SHORT[sign[0]]}{{{counter}}}",
            }
    return {}
