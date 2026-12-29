"""同时做几件事，一起等结果。"""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from collections.abc import Coroutine


async def together[Result](*jobs: Coroutine[Any, Any, Result]) -> list[Result]:
    """按次序返回各件事的结果；有一件出了意外或被取消，其余的也停下，不会没人管。"""
    async with asyncio.TaskGroup() as group:
        tasks = [group.create_task(job) for job in jobs]
    return [task.result() for task in tasks]


__all__ = ["together"]
