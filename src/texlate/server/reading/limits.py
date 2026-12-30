"""读一篇论文的时限：个别源码越展开越长，或者一层套一层，没有尽头。

线程不能从外面停下来，所以由解析代码自己看时间（``check``）。读不完的论文记下来，再打
开时直接说明原因，不让人每次都白等一遍。
"""

from __future__ import annotations

import math
from contextlib import contextmanager
from contextvars import ContextVar
from time import thread_time
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from collections.abc import Hashable, Iterator

#: 解析源码、找图、拼文档各自的上限。最慢的真实论文三步合计半秒，慢几倍的机器也够用。
SECONDS: Final = 10

#: 本线程用到这么多处理器时间为止。不看钟表，机器忙的时候才不会误伤普通论文。
_deadline: ContextVar[float] = ContextVar("deadline", default=math.inf)
#: 读不完的论文 → 原因；重启后再试。
_given_up: dict[Hashable, str] = {}


class TooComplexError(Exception):
    """一篇论文的源码读不完；消息就是给读者看的原因。"""


@contextmanager
def time_limit(paper: Hashable) -> Iterator[None]:
    """在时限内读 ``paper``，外面已有时限时以先到的为准；读不完时抛 ``TooComplexError``。"""
    if reason := _given_up.get(paper):
        raise TooComplexError(reason)
    token = _deadline.set(min(_deadline.get(), thread_time() + SECONDS))
    try:
        yield
    except (TooComplexError, RecursionError) as cause:
        nested = isinstance(cause, RecursionError)
        reason = (
            "这篇论文的源码一层套一层，套得太深，没法重排" if nested else str(cause)
        )
        _given_up[paper] = reason
        raise TooComplexError(reason) from cause
    finally:
        _deadline.reset(token)


def check() -> None:
    """时限到了就停下。源码能让它转很多圈的循环，每一圈都要调用；找括号时已经调用了。"""
    if thread_time() >= _deadline.get():
        reason = f"这篇论文的源码太复杂，{SECONDS} 秒内没能排完"
        raise TooComplexError(reason)
