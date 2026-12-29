"""本机助手的统一调用口：只读资料、不开工具、不走付费接口。

``run_agent`` 在空目录里启动所选命令行助手，把提示词从标准输入送入；
``on_text`` 随输出逐段回调，供调用方边收边解析；动笔前 ``on_think`` 每隔一两秒
报一次已经想了多少词元。失败一律抛 ``AgentError``，文本可直接展示，不含提示词、
模型输出或诊断信息。不会自动换用另一家助手。
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import shlex
import shutil
import signal
from asyncio.subprocess import DEVNULL, PIPE
from contextlib import suppress
from dataclasses import dataclass
from tempfile import TemporaryDirectory
from typing import TYPE_CHECKING, Any, Literal

from texlate.server.evidence import child_env

if TYPE_CHECKING:
    from collections.abc import Callable

    from texlate.server.schemas.common import AgentName

#: 动笔前想多久。中档约二十秒后开始输出，高档要等几分钟
Effort = Literal["low", "medium", "high"]

LABELS: dict[AgentName, str] = {
    "claude": "Claude Code",
    "codex": "Codex",
    "agy": "Antigravity",
    "zcode": "ZCode",
}

_CLAUDE = shlex.split(
    "claude -p --tools '' --safe-mode --strict-mcp-config --disable-slash-commands"
    " --no-chrome --no-session-persistence --output-format stream-json --verbose"
    " --include-partial-messages",
)
#: 单行事件可能携带整段正文，默认 64 KiB 的行上限不够用
_LINE_LIMIT = 16 << 20


class AgentError(RuntimeError):
    """可直接展示的失败原因。"""


@dataclass(frozen=True, slots=True)
class AgentReply:
    """助手的完整正文与实际所用模型名。"""

    text: str
    model: str


def available_agents() -> list[AgentName]:
    """本机可调用的助手，按偏好顺序排列。"""
    return [name for name in LABELS if name == "claude" and shutil.which(name)]


def defuse(prompt: str) -> bytes:
    """命令行助手会把 ``@路径`` 展开成本机文件，补空格使其失效。"""
    return re.sub(r"(?<![0-9A-Za-z])@", "@ ", prompt).encode()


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
    if agent != "claude":
        msg = f"{label} 暂不可用于此功能"
        raise AgentError(msg)
    try:
        async with asyncio.timeout(limit):
            return await _claude(prompt, effort, on_text, on_think)
    except TimeoutError:
        msg = f"{label} 超过 {round(limit / 60)} 分钟没有完成，已停止"
        raise AgentError(msg) from None


async def _claude(
    prompt: str,
    effort: Effort,
    on_text: Callable[[str], None] | None,
    on_think: Callable[[int], None] | None,
) -> AgentReply:
    failure = "Claude Code 调用失败, 请确认本机已安装、登录且额度可用"
    final: dict[str, Any] = {}

    def event(line: bytes) -> None:
        with suppress(ValueError, AttributeError):
            item = json.loads(line)
            if item.get("type") == "result":
                final.update(item)
            elif on_text and item.get("type") == "stream_event":
                delta = (item.get("event") or {}).get("delta") or {}
                if delta.get("type") == "text_delta":
                    on_text(delta["text"])
            elif on_think and item.get("subtype") == "thinking_tokens":
                on_think(int(item.get("estimated_tokens", 0)))

    # 用户自己的设置可能是最高档，环境变量的优先级高于命令行参数。
    env: dict[str, str] = {"CLAUDE_CODE_EFFORT_LEVEL": effort}
    with TemporaryDirectory(prefix="texlate-") as cwd:
        code = await stream_lines(_CLAUDE, defuse(prompt), event, cwd=cwd, env=env)
    text = final.get("result")
    if (
        code != 0
        or final.get("is_error")
        or not isinstance(text, str)
        or not text.strip()
    ):
        raise AgentError(failure)
    usage = final.get("modelUsage") or {}
    # 辅助小模型也会计入用量，输出最多者才是正文作者。
    model = max(
        usage, key=lambda name: usage[name].get("outputTokens", 0), default="claude"
    )
    return AgentReply(text, model)


async def stream_lines(
    command: list[str],
    data: bytes,
    on_line: Callable[[bytes], None],
    *,
    cwd: str,
    env: dict[str, str] | None = None,
) -> int:
    """逐行转发子进程标准输出并返回退出码；取消时回收整个进程组。"""
    try:
        process = await asyncio.create_subprocess_exec(
            *command,
            stdin=PIPE,
            stdout=PIPE,
            stderr=DEVNULL,
            cwd=cwd,
            env=child_env() | (env or {}),
            start_new_session=True,
            limit=_LINE_LIMIT,
        )
    except OSError:
        return -1
    stdin, stdout = process.stdin, process.stdout
    if stdin is None or stdout is None:  # 上方已请求管道，仅供类型收窄
        return -1
    try:
        # 助手可能在读完提示词前退出，此时由退出码说明失败。
        with suppress(BrokenPipeError, ConnectionResetError):
            stdin.write(data)
            await stdin.drain()
        stdin.close()
        async for line in stdout:
            on_line(line)
        return await process.wait()
    except BaseException:
        with suppress(ProcessLookupError, PermissionError):
            os.killpg(process.pid, signal.SIGKILL)
        with suppress(asyncio.CancelledError):
            await process.wait()
        raise
