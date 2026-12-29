"""统计数据目录里各类内容占的空间。"""

from __future__ import annotations

import os
import stat
from contextlib import suppress
from typing import TYPE_CHECKING

from texlate.server.schemas.local_data import StorageResponse

if TYPE_CHECKING:
    from collections.abc import Collection
    from pathlib import Path


def _tally(root: Path, seen: set[tuple[int, int]]) -> int:
    """目录树里还没数过的文件共多少字节。硬链接指向同一份内容，只数一次。"""
    total = 0
    for folder, _, names in os.walk(root):
        for name in names:
            with suppress(OSError):
                st = os.lstat(os.path.join(folder, name))  # noqa: PTH118 -- 上万个文件，省去逐个建 Path
                key = (st.st_dev, st.st_ino)
                if stat.S_ISREG(st.st_mode) and key not in seen:
                    seen.add(key)
                    total += st.st_size
    return total


def _folders(root: Path) -> list[Path]:
    return [d for d in root.iterdir() if d.is_dir()] if root.is_dir() else []


def measure(root: Path, downloads: Path, trashed: Collection[str]) -> StorageResponse:
    """先数论文库，再数最近删除与源文件：共用的插图归论文库，其余几项就是真正能腾出的空间。"""
    seen: set[tuple[int, int]] = set()
    tasks = _folders(root / "tasks")
    return StorageResponse(
        papers=sum(_tally(d, seen) for d in tasks if d.name not in trashed),
        trash=sum(_tally(d, seen) for d in tasks if d.name in trashed),
        downloads=sum(_tally(d, seen) for d in _folders(downloads)),
        other=_tally(root, seen),
    )
