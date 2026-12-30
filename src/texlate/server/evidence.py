"""论文原文的逐页提取与引文核对。

解读、提问和今日刊都用这里的口径：引文除空白、断词和引号写法外必须逐字出现在
某一页，不能把一个数切开，也不能把两个数连成一个；页码写错但全文只有一处命中时改用
真实页码，命中零处或多处都算核对失败。太短的引文说明不了什么，只有它就是一个数、全文又
只印着这一处时才算。
"""

from __future__ import annotations

import asyncio
import os
import re
import signal
import unicodedata
from asyncio.subprocess import DEVNULL, PIPE
from contextlib import suppress
from itertools import pairwise, zip_longest
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from pathlib import Path

# LaTeX 合字 U+FB00 至 U+FB04；模型抄录时常自行拆开，先行展开以免误拒引文。
_LIGATURES = dict(enumerate(("ff", "fi", "fl", "ffi", "ffl"), 0xFB00))
#: 横线、引号与乘号的不同写法，模型抄录时常换成另一种
_SPELLING = {
    ord(mark): plain
    for marks, plain in (("‐‑\u00ad–—−", "-"), ("“”", '"'), ("‘’`´", "'"), ("×", "x"))
    for mark in marks
}
#: 词里的连字符：断行时加上的与原有的分不清，一律不比；数字之间的保留
_HYPHEN = re.compile(r"(?<=[^\W\d_])-|(?<=\d)-(?!\d)")
#: 两个数之间的空白：去掉就成了另一个数，``3  5.8`` 不是 ``35.8``
_APART = re.compile(r"(?<=\d)\s+(?=\d)|(?<=\d[.,])\s+(?=\d)")
#: 不在一个数的中间：``15.8`` 里没有 ``5.8`` 这个数
_EDGE = re.compile(r"(?!(?<=\d)[.,]?\d|(?<=\d[.,])\d)")
#: 压缩后还不到这么多字的，在哪里都可能碰巧出现，证明不了什么
_SHORTEST = 6
#: 引文就是一个数，连同它的单位
_NUMBER = re.compile(r"([~≈$€£¥+-]*\d(?:[\d.,]*\d)?)\s?([%°]|[A-Za-z]{1,3})?[.,]?")
#: 单占一行的整数多半是页码
_FOLIO = re.compile(r"(?m)^\s*\d+\s*$")
_LETTER = re.compile(r"[^\W\d_]")
#: 一行有这么多字母才算正文；一页有这么多处相连的正文才判断分栏
_PROSE, _JOINTS = 20, 6
#: 表格的一行至少两格有数，上面至多带两行表头；比 ``_CELL`` 还长的是旁边一栏的正文
_NUMBERS, _HEADER, _CELL = 2, 2, 40
_GAP = re.compile(r"\s{2,}")
#: 本机工具读一份 PDF 只要几秒，这么久还没完就是卡住了
_LIMIT_S = 60
#: 一页的表格另外按行列出时，前面隔着这一行
TABLES = "[本页表格，按行]"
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


async def run_quietly(command: list[str]) -> bytes | None:
    """运行子进程并返回标准输出，失败或一分钟还没完返回 ``None``；停下时回收整个进程组。"""
    try:
        process = await asyncio.create_subprocess_exec(
            *command,
            stdin=DEVNULL,
            stdout=PIPE,
            stderr=DEVNULL,
            env=child_env(),
            start_new_session=True,
        )
    except OSError:
        return None
    try:
        async with asyncio.timeout(_LIMIT_S):
            output, _ = await process.communicate()
    except (asyncio.CancelledError, TimeoutError) as stopped:
        # 进程组可能恰好已退出，macOS 此时报 PermissionError。
        with suppress(ProcessLookupError, PermissionError):
            os.killpg(process.pid, signal.SIGKILL)
        await process.communicate()
        if isinstance(stopped, TimeoutError):
            return None
        raise
    return output if process.returncode == 0 else None


async def read_pages(pdf: Path) -> tuple[dict[int, str], int]:
    """按物理页提取文字，返回非空页及总页数；没有可读文字时抛 ``ExtractError``。

    分栏的页按阅读顺序给出正文，表格再按行附在页末；其余的页保留版式。
    """
    layout, flow = await asyncio.gather(_sheets(pdf, "-layout"), _sheets(pdf))
    if not layout or not flow:
        msg = "PDF 提取失败，请确认已安装 pdftotext 且文件未损坏或加密"
        raise ExtractError(msg)
    sheets = [_readable(*both) for both in zip_longest(layout, flow, fillvalue="")]
    pages = {page: spell(text) for page, text in enumerate(sheets, 1) if text.strip()}
    if not pages:
        msg = "PDF 没有可提取的正文，可能是未经文字识别的扫描件"
        raise ExtractError(msg)
    return pages, len(sheets)


def spell(text: str) -> str:
    """把合字拆成普通字母。"""
    return text.translate(_LIGATURES)


async def _sheets(pdf: Path, *mode: str) -> list[str]:
    output = await run_quietly(["pdftotext", *mode, "-enc", "UTF-8", str(pdf), "-"])
    return (output or b"").decode(errors="replace").removesuffix("\f").split("\f")


def _readable(layout: str, flow: str) -> str:
    """一页文字的两种提取结果取其一。

    版式提取保住表格的行，却把左右两栏逐行交错；按阅读顺序提取则相反。
    """
    if not _woven(layout, flow):
        return layout
    rows = _table_rows(layout)
    return "\n".join((flow, TABLES, *rows)) if rows else flow


def _woven(layout: str, flow: str) -> bool:
    """两栏是否逐行交错：阅读时相连的两行正文，在版式文字里多半不相连。"""
    page = squash(layout)
    joints = [
        squash(f"{above}\n{below}")
        for above, below in pairwise(flow.split("\n"))
        if min(len(_LETTER.findall(line)) for line in (above, below)) >= _PROSE
    ]
    intact = sum(joint in page for joint in joints)
    return len(joints) >= _JOINTS and intact * 2 < len(joints)


def _table_rows(layout: str) -> list[str]:
    """版式文字里像表格的行，连同紧挨在上面的表头；旁边一栏的正文去掉。"""
    rows: list[str] = []
    header: list[str] = []
    for line in layout.split("\n"):
        cells = [cell for cell in _GAP.split(line.strip()) if 0 < len(cell) <= _CELL]
        row = "  ".join(cells)
        if sum(any(map(str.isdigit, cell)) for cell in cells) >= _NUMBERS:
            rows += [*header, row]
            header = []
        else:
            header = [*header, row][-_HEADER:] if len(cells) > 1 else []
    return rows


def squash(text: str) -> str:
    """去掉空白和词中的连字符，并统一引号、横线与字形，使比对只取决于内容。"""
    return "".join(_HYPHEN.sub("", _spelled(text)).split())


def _spelled(text: str) -> str:
    """引号、横线、乘号与字形各用一种写法。"""
    return unicodedata.normalize("NFKC", text.translate(_SPELLING))


class Pages:
    """一篇论文的分页原文，反复核对引文时只压缩一次。"""

    def __init__(self, pages: dict[int, str]) -> None:
        """预先压缩各页文字。"""
        self.pages = pages
        self._plain = {page: _apart(text) for page, text in pages.items()}

    def locate(self, quote: str, page: int | None) -> int | None:
        """返回引文所在的真实页码，说明不了什么或无法唯一确定时返回 ``None``。"""
        hits = self._hits(quote)
        if page in hits:
            return page
        return hits[0] if len(hits) == 1 else None

    def moved(self, quote: str, page: int) -> int:
        """换了排版以后，原来在 ``page`` 的引文在哪一页；几页都有时取最近的，找不到就不动。"""
        return min(self._hits(quote), key=lambda n: abs(n - page), default=page)

    def _hits(self, quote: str) -> list[int]:
        """哪几页有这段引文；太短的，除非就是全文只印着一处的一个数，都算没有。"""
        needle = _apart(quote)
        if len(needle) < _SHORTEST:
            number = _NUMBER.fullmatch(_spelled(quote).strip())
            places = self._printed(*number.groups("")) if number else []
            return places if len(places) == 1 else []
        return [n for n, text in self._plain.items() if _holds(text, needle)]

    def _printed(self, number: str, unit: str) -> list[int]:
        """单独印着这个数的每一处在哪一页；它是别的数或词的一部分时不算。"""
        whole = re.compile(
            rf"(?<![\w.,-]){re.escape(number)}\s*{unit}(?![\w%-]|[.,]\d)"
        )
        places: list[int] = []
        for page, text in self.pages.items():
            # 表格另按行列过一遍，不算第二处。
            parts = _FOLIO.sub("", text).split(TABLES)
            places += [page] * max(len(whole.findall(_spelled(p))) for p in parts)
        return places


def _apart(text: str) -> str:
    """同 ``squash``，但两个数之间仍然隔开。"""
    return squash(_APART.sub("\0", text))


def _holds(text: str, needle: str) -> bool:
    """整段都在里面，两头也没有把一个数切成两半。"""
    at = text.find(needle)
    while at >= 0:
        if _EDGE.match(text, at) and _EDGE.match(text, at + len(needle)):
            return True
        at = text.find(needle, at + 1)
    return False
