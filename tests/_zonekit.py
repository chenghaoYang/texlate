"""把进程的本地时区换成指定的一个，用完换回来。"""

from __future__ import annotations

import ctypes
import os
import sys
import time
from contextlib import contextmanager
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from collections.abc import Iterator

#: Windows 的 ``TZ`` 不认地名，要写成缩写加时差
_WINDOWS: Final = {
    "UTC": "UTC0",
    "America/New_York": "EST5EDT",
    "Asia/Shanghai": "CST-8",
}


@contextmanager
def local_zone(name: str) -> Iterator[None]:
    before = os.environ.get("TZ")
    _switch(_WINDOWS[name] if sys.platform == "win32" else name)
    try:
        yield
    finally:
        _switch(before)


def _switch(name: str | None) -> None:
    if name is None:
        os.environ.pop("TZ", None)
    else:
        os.environ["TZ"] = name
    if sys.platform == "win32":
        # Python 在那里没有 ``time.tzset``，直接叫它所用的 C 库重读
        ctypes.CDLL("ucrtbase")._tzset()  # noqa: SLF001 -- C 库的函数就叫这个名字
    else:
        time.tzset()


__all__ = ["local_zone"]
