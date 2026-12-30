"""让一个文件「在，但一时读不出来」，用来看产品会不会把它当成没有、接着盖掉。

POSIX 去掉权限位。Windows 的 ``chmod`` 只管只读，那里用访问控制拒绝所有人读取。
"""

from __future__ import annotations

import subprocess
import sys
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from pathlib import Path

#: Windows 里「所有人」的固定编号，不随系统语言变
_EVERYONE = "*S-1-1-0"


def lock(path: Path) -> None:
    if sys.platform == "win32":
        _icacls(path, "/deny", f"{_EVERYONE}:(RD)")
    else:
        path.chmod(0)


def unlock(path: Path) -> None:
    if sys.platform == "win32":
        _icacls(path, "/remove:d", _EVERYONE)
    else:
        path.chmod(0o600)


def _icacls(path: Path, *change: str) -> None:
    command = ["icacls", str(path), *change]
    subprocess.run(command, check=True, capture_output=True)  # noqa: S603 -- 测试自建的路径


__all__ = ["lock", "unlock"]
