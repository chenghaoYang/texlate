"""论文原文的逐页提取与引文核对。

解读、提问和今日刊都用这里的口径：引文去掉空白后必须逐字出现在某一页；
页码写错但全文只有一处命中时改用真实页码，命中零处或多处都算核对失败。
"""

from __future__ import annotations

import asyncio
import os
import signal
from asyncio.subprocess import DEVNULL, PIPE
from contextlib import suppress
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from pathlib import Path

# LaTeX 合字 U+FB00 至 U+FB04；模型抄录时常自行拆开，先行展开以免误拒引文。
_LIGATURES = dict(enumerate(("ff", "fi", "fl", "ffi", "ffl"), 0xFB00))
_KEYS = {
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
}
#: 应用若从终端里的 Claude Code 启动，会带上那次会话的编号、思考强度等变量；
#: 只保留登录凭据
_SESSION = ("CLAUDECODE", "CLAUDE_CODE_", "CLAUDE_AGENT_SDK_", "CLAUDE_EFFORT")
_LOGIN = "CLAUDE_CODE_OAUTH_TOKEN"


class ExtractError(RuntimeError):
    """PDF 文字提取失败；文本可直接展示。"""


def child_env() -> dict[str, str]:
    """子进程环境：去掉会让本机助手改走付费接口的设置，以及外层会话留下的变量。"""
    return {
        key: value
        for key, value in os.environ.items()
        if key == _LOGIN or not (key in _KEYS or key.startswith(_SESSION))
    }


async def run_quietly(
    command: list[str],
    data: bytes = b"",
    *,
    cwd: str | None = None,
) -> bytes | None:
    """运行子进程并返回标准输出，失败返回 ``None``；取消时回收整个进程组。"""
    try:
        process = await asyncio.create_subprocess_exec(
            *command,
            stdin=PIPE,
            stdout=PIPE,
            stderr=DEVNULL,
            cwd=cwd,
            env=child_env(),
            start_new_session=True,
        )
    except OSError:
        return None
    try:
        output, _ = await process.communicate(data)
    except asyncio.CancelledError:
        # 进程组可能恰好已退出，macOS 此时报 PermissionError。
        with suppress(ProcessLookupError, PermissionError):
            os.killpg(process.pid, signal.SIGKILL)
        await process.communicate()
        raise
    return output if process.returncode == 0 else None


async def read_pages(pdf: Path) -> tuple[dict[int, str], int]:
    """按物理页提取文字，返回非空页及总页数；没有可读文字时抛 ``ExtractError``。"""
    output = await run_quietly(["pdftotext", "-layout", "-enc", "UTF-8", str(pdf), "-"])
    if output is None:
        msg = "PDF 提取失败, 请确认已安装 pdftotext 且文件未损坏或加密"
        raise ExtractError(msg)
    sheets = output.decode(errors="replace").removesuffix("\f").split("\f")
    pages = {page: spell(text) for page, text in enumerate(sheets, 1) if text.strip()}
    if not pages:
        msg = "PDF 没有可提取的正文, 可能是未经文字识别的扫描件"
        raise ExtractError(msg)
    return pages, len(sheets)


def spell(text: str) -> str:
    """把合字拆成普通字母。"""
    return text.translate(_LIGATURES)


def squash(text: str) -> str:
    """去除全部空白，使比对只取决于非空白字符。"""
    return "".join(text.split())


class Pages:
    """一篇论文的分页原文，反复核对引文时只压缩一次。"""

    def __init__(self, pages: dict[int, str]) -> None:
        """预先压缩各页文字。"""
        self.pages = pages
        self._plain = {page: squash(text) for page, text in pages.items()}

    def locate(self, quote: str, page: int | None) -> int | None:
        """返回引文所在的真实页码，无法唯一确定时返回 ``None``。"""
        needle = squash(quote)
        if not needle:
            return None
        hits = [n for n, text in self._plain.items() if needle in text]
        if page in hits:
            return page
        return hits[0] if len(hits) == 1 else None
