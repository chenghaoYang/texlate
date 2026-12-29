"""本机助手的统一调用口：只读资料、不开工具、不走付费接口。

``run_agent`` 在空目录里启动所选命令行助手并送入提示词；``on_text`` 随输出逐段回调，
供调用方边收边解析；动笔前 ``on_think`` 报告已经想了多少词元（只有 Claude Code 会说）。
失败一律抛 ``AgentError``，文本可直接展示，不含提示词、模型输出或诊断信息。
不会自动换用另一家助手。
"""

from __future__ import annotations

import asyncio
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import TYPE_CHECKING

from texlate.server.agent_programs import (
    AgentReply,
    DeclinedError,
    Effort,
    Job,
    agy,
    claude,
    codex,
    installed,
    zcode,
)

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable

    from texlate.server.schemas.common import AgentName

LABELS: dict[AgentName, str] = {
    "claude": "Claude Code",
    "codex": "Codex",
    "agy": "Antigravity",
    "zcode": "ZCode",
}
_PROGRAMS: dict[AgentName, Callable[[Job], Awaitable[AgentReply]]] = {
    "claude": claude,
    "codex": codex,
    "agy": agy,
    "zcode": zcode,
}


class AgentError(RuntimeError):
    """可直接展示的失败原因，开头就是助手的名字。"""


def available_agents() -> list[AgentName]:
    """本机装了哪些助手，按偏好顺序排列。"""
    return [name for name in LABELS if installed(name)]


def defuse(prompt: str) -> str:
    """命令行助手会把 ``@路径`` 展开成本机文件，补空格使其失效；命令行里也不能有空字符。"""
    return re.sub(r"(?<![0-9A-Za-z])@", "@ ", prompt.replace("\0", ""))


async def run_agent(  # noqa: PLR0913 -- 都是可省略的具名参数
    prompt: str,
    *,
    agent: AgentName = "claude",
    effort: Effort = "medium",
    on_text: Callable[[str], None] | None = None,
    on_think: Callable[[int], None] | None = None,
    limit: float = 900,
) -> AgentReply:
    """运行所选助手并返回正文；超过 ``limit`` 秒或失败时抛 ``AgentError``。"""
    label = LABELS[agent]
    if not installed(agent):
        msg = f"没有找到{label}，请先安装，或换一个助手"
        raise AgentError(msg)
    with TemporaryDirectory(prefix="texlate-", ignore_cleanup_errors=True) as folder:
        job = Job(
            defuse(prompt),
            effort,
            Path(folder),
            on_text or (lambda _: None),
            on_think or (lambda _: None),
        )
        try:
            async with asyncio.timeout(limit):
                return await _PROGRAMS[agent](job)
        except TimeoutError:
            msg = f"{label}超过{round(limit / 60)}分钟没有完成，已停止"
        except DeclinedError as declined:
            msg = f"{label}{declined}"
        raise AgentError(msg) from None


__all__ = [
    "LABELS",
    "AgentError",
    "AgentReply",
    "Effort",
    "available_agents",
    "defuse",
    "run_agent",
]
