"""停下服务自己启动的程序，连同它带起来的子进程。启动时要另开一组（``start_new_session``）。"""

from __future__ import annotations

import os
import signal
import subprocess
import sys
from contextlib import suppress
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from asyncio.subprocess import Process


def stop(process: Process, *, now: bool) -> None:
    """``now`` 为假时请它自己收尾，为真时立刻结束。

    Windows 没有进程组，只能从还在运行的程序往下找，一律立刻结束；程序自己先退出的，
    它留下的子进程就找不到了。
    """
    if sys.platform == "win32":
        if process.returncode is None:
            tree = ["taskkill", "/T", "/F", "/PID", str(process.pid)]
            subprocess.run(tree, check=False, capture_output=True)  # noqa: S603 -- 参数固定，只有自己启动的进程号
        return
    # 进程组可能恰好已退出，macOS 此时报 PermissionError。
    with suppress(ProcessLookupError, PermissionError):
        os.killpg(process.pid, signal.SIGKILL if now else signal.SIGTERM)


__all__ = ["stop"]
