"""把进程的本地时区换成指定的一个，用完换回来。"""

from __future__ import annotations

import os
import sys
import time
from contextlib import contextmanager
from typing import TYPE_CHECKING

import pytest

if TYPE_CHECKING:
    from collections.abc import Iterator


@contextmanager
def local_zone(name: str) -> Iterator[None]:
    if sys.platform == "win32":
        pytest.skip("win32 没有 tzset，进程的本地时区只能跟系统走")
    before = os.environ.get("TZ")
    _switch(name)
    try:
        yield
    finally:
        _switch(before)


def _switch(name: str | None) -> None:
    if name is None:
        os.environ.pop("TZ", None)
    else:
        os.environ["TZ"] = name
    time.tzset()


__all__ = ["local_zone"]
