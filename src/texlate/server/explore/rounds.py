"""几组东西轮流各出一个，免得第一组占满位置。"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator


def rounds[T](groups: Iterable[Iterable[T]]) -> Iterator[T]:
    """按次序每组出一个，出完的跳过；用到才取，没轮到的不会去算。

    同一个迭代器可以给两次，那一组每轮就出两个。
    """
    waiting = [iter(group) for group in groups]
    while waiting:
        left = []
        for group in waiting:
            for item in group:
                yield item
                left.append(group)
                break
        waiting = left


__all__ = ["rounds"]
