"""访达：把论文的文件指给用户看。只有 Mac 上有。"""

from __future__ import annotations

import sys
from typing import TYPE_CHECKING

from texlate.server.evidence import run_quietly

if TYPE_CHECKING:
    from pathlib import Path


def has_finder() -> bool:
    """这台电脑上有没有访达。"""
    return sys.platform == "darwin"


async def show_in_finder(path: Path) -> bool:
    """在访达里选中 ``path``；没有访达或没能打开时为 ``False``。"""
    command = ["/usr/bin/open", "-R", str(path)]
    return has_finder() and await run_quietly(command) is not None
