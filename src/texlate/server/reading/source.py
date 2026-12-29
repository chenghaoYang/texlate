r"""论文源码的线性视图：``\input`` 的文件就地展开，每个字符都能回到原文件。

译块在库里只有「文件 + 偏移」，并按文件名排列；正文顺序、插图位置和公式都要回到
源码才能还原。``PaperSource`` 把整篇源码接成一段文本，提供两种坐标的互换，
以及遮掉注释、逐字内容和失效条件分支后的等长视图。

源码包不可信：只读 ``base/`` 内的普通文件，越界路径与符号链接一律视为不存在。
"""

from __future__ import annotations

import re
from bisect import bisect_right
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Final

from texlate.core.encoding import decode_tex
from texlate.core.texscan import (
    BEGIN_DOC_RX,
    END_DOC_RX,
    VERBATIM_ENVS,
    mask_tex,
)
from texlate.latex.chars import (
    match_brace,
    match_bracket,
    strip_brace_comments,
    ws_skip,
)
from texlate.latex.flatten import read_input_blob, resolve_input
from texlate.latex.tables import MAX_INPUTS, strip_fname_quotes

if TYPE_CHECKING:
    from collections.abc import Iterator

#: 全文字符上限。正常论文不到 1 MB，超过即停止展开，避免自我膨胀的源码耗尽内存。
MAX_CHARS: Final = 12 << 20

_INPUT = re.compile(
    r"\\(input|include|@input|subfile|includestandalone|import|subimport"
    r"|InputIfFileExists)(?![A-Za-z@])"
)
_BARE_NAME = re.compile(r"[A-Za-z0-9._/+-]+")
_VERBATIM_BEGIN = re.compile(
    rf"\\begin\s*\{{({'|'.join(map(re.escape, sorted(VERBATIM_ENVS)))})\}}"
)
_END_INPUT = re.compile(r"\\endinput(?![A-Za-z@])")
#: 只有这些条件式以 ``\fi`` 收尾；``\ifthenelse``、``\ifstrempty`` 等带花括号参数的不在内。
_IF_PRIMITIVES: Final = (
    "if|ifcat|ifnum|ifdim|ifodd|ifvmode|ifhmode|ifmmode|ifinner|ifvoid|ifhbox|ifvbox"
    "|ifx|ifeof|iftrue|iffalse|ifcase|ifdefined|ifcsname|iffontchar|ifincsname"
    "|ifpdf|ifxetex|ifluatex|ifPDFTeX|ifXeTeX|ifLuaTeX"
)


@dataclass(frozen=True, slots=True)
class _Run:
    """线性文本里连续取自同一文件的一段。"""

    start: int
    file: str
    offset: int
    length: int


@dataclass(slots=True)
class PaperSource:
    r"""一篇论文的线性源码。

    ``text`` 与 ``view`` 等长：查找命令用 ``view``，取内容用 ``text``。
    ``body``、``end`` 是 ``\begin{document}`` 之后与 ``\end{document}`` 之前的位置。
    """

    root: Path
    main: str
    text: str
    view: str
    body: int
    end: int
    _runs: list[_Run]
    _by_file: dict[str, list[_Run]] = field(init=False)

    def __post_init__(self) -> None:
        """按文件归拢区段，供坐标换算。"""
        self._by_file = {}
        for run in self._runs:
            self._by_file.setdefault(run.file, []).append(run)

    def locate(self, file: str, offset: int) -> int | None:
        """文件内偏移 → 线性位置；文件未被主文件引用时为 ``None``。"""
        for run in self._by_file.get(file, ()):
            if run.offset <= offset < run.offset + run.length:
                return run.start + offset - run.offset
        return None

    def origin(self, pos: int) -> tuple[str, int]:
        """线性位置 → （文件，文件内偏移）。"""
        run = self._runs[max(0, bisect_right(self._runs, pos, key=_start) - 1)]
        return run.file, run.offset + pos - run.start

    @property
    def files(self) -> set[str]:
        """参与正文的全部文件。"""
        return set(self._by_file)


def _start(run: _Run) -> int:
    return run.start


class _Loader:
    r"""从主文件出发逐个展开 ``\input``，边读边记录区段。"""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.main_dir = root
        self.texts: list[str] = []
        self.views: list[str] = []
        self.runs: list[_Run] = []
        self.size = 0

    def add(self, path: Path, stack: tuple[Path, ...], *, shell: bool) -> None:
        """追加一个文件；``shell`` 表示它自带文档外壳，只取正文部分。"""
        try:
            text = decode_tex(read_input_blob(str(path)))
        except OSError:
            return
        view = _show_verbatim_edges(text, mask_tex(text))
        start, stop = 0, len(text)
        if shell and (begin := BEGIN_DOC_RX.search(view)):
            start = begin.end()
        if stack and (end := END_DOC_RX.search(view, start)):
            stop = end.start()
        if end := _END_INPUT.search(view, start, stop):
            stop = end.start()
        file = path.relative_to(self.root).as_posix()
        pos = start
        for at, after, target, own_shell in self._inputs(text, view, start, stop, path):
            if target in stack or target == path or len(stack) >= MAX_INPUTS:
                continue
            self._push(file, text, view, pos, at)
            self.add(target, (*stack, path), shell=own_shell)
            pos = after
        self._push(file, text, view, pos, stop)

    def _push(self, file: str, text: str, view: str, start: int, stop: int) -> None:
        stop = min(stop, start + MAX_CHARS - self.size)
        if stop <= start:
            return
        self.runs.append(_Run(self.size, file, start, stop - start))
        self.texts.append(text[start:stop])
        self.views.append(view[start:stop])
        self.size += stop - start

    def _inputs(
        self, text: str, view: str, start: int, stop: int, path: Path
    ) -> Iterator[tuple[int, int, Path, bool]]:
        """依次给出可展开的引用：命令起点、终点、目标文件、是否自带文档外壳。"""
        pos = start
        while match := _INPUT.search(view, pos, stop):
            pos = match.end()
            parsed = _file_argument(text, match[1], pos)
            if parsed is None:
                continue
            name, after = parsed
            hit = resolve_input(
                name, str(path.parent), str(self.main_dir), top_dir=str(self.root)
            )
            target = Path(hit) if hit else None
            if target is None or not target.is_file():
                continue
            if not target.is_relative_to(self.root):
                continue
            pos = after
            yield (
                match.start(),
                after,
                target,
                match[1] in {"subfile", "includestandalone"},
            )


def _file_argument(text: str, command: str, pos: int) -> tuple[str, int] | None:
    """读取文件名实参，返回（文件名，实参之后的位置）；计算得到的文件名不展开。"""
    pos = ws_skip(text, pos)
    if command == "includestandalone" and text[pos : pos + 1] == "[":
        close = text.find("]", pos)
        pos = ws_skip(text, close + 1) if close > 0 else pos
    if text[pos : pos + 1] != "{":
        bare = _BARE_NAME.match(text, pos)
        if bare is None or command not in {"input", "@input"}:
            return None
        return bare[0], bare.end()
    end = match_brace(text, pos)
    if end is None:
        return None
    name = strip_brace_comments(text[pos + 1 : end - 1]).strip()
    if command in {"import", "subimport"}:
        pos = ws_skip(text, end)
        close = match_brace(text, pos)
        if close is None:
            return None
        rest = strip_brace_comments(text[pos + 1 : close - 1]).strip()
        name, end = f"{name.rstrip('/')}/{rest}" if name else rest, close
    name = strip_fname_quotes(name)
    return (name, end) if name and "\\" not in name else None


def _show_verbatim_edges(text: str, view: str) -> str:
    r"""把逐字环境的 ``\begin``、选项与 ``\end`` 重新露出来，内容仍然遮着。"""
    parts: list[str] = []
    pos = 0
    for match in _VERBATIM_BEGIN.finditer(mask_tex(text, keep_verbatim=True)):
        if match.start() < pos or view[match.start()] != " ":
            continue
        close = text.find(f"\\end{{{match[1]}}}", match.end())
        if close < 0:
            break
        inner = match.end()
        if text[inner : inner + 1] == "[":
            inner = match_bracket(text, inner) or inner
        end = close + len(match[1]) + 6
        parts += (view[pos : match.start()], text[match.start() : inner])
        parts += (view[inner:close], text[close:end])
        pos = end
    return "".join((*parts, view[pos:]))


class _Branches:
    r"""把确定不执行的条件分支改成空格：``\iffalse`` 与状态已知的 ``\newif`` 开关。

    取值未知的条件保留两个分支，宁可多显示，不丢内容。
    """

    def __init__(self, view: str) -> None:
        self.view = view
        self.out = list(view)
        self.flags = dict.fromkeys(
            re.findall(r"\\newif\s*\\if([A-Za-z@]+)", view), False
        )
        #: 由外到内每层条件的取值，未知为 ``None``。
        self.values: list[bool | None] = []
        #: 失效分支的起点与所在层数；不在失效分支里时为 ``None``。
        self.dead: tuple[int, int] | None = None

    def drop(self) -> str:
        """返回等长的新视图。"""
        names = "|".join([*(re.escape(f"if{f}") for f in self.flags), _IF_PRIMITIVES])
        switches = "|".join(map(re.escape, self.flags)) or r"(?!)"
        token = re.compile(
            rf"\\(?:newif\s*\\if[A-Za-z@]+|(?P<if>{names})|(?P<else>else)|(?P<fi>fi)"
            rf"|(?P<flag>{switches})(?P<on>true|false))(?![A-Za-z@])"
        )
        for match in token.finditer(self.view):
            if match["if"]:
                self._open(match)
            elif match["else"] and self.values:
                self._otherwise(match)
            elif match["fi"] and self.values:
                self._close(match)
            elif match["flag"] and self.dead is None:
                self.flags[match["flag"]] = match["on"] == "true"
        return "".join(self.out)

    def _open(self, match: re.Match[str]) -> None:
        name = match["if"]
        known = name == "iftrue" if name in {"iftrue", "iffalse"} else None
        value = self.flags.get(name[2:], known) if self.dead is None else None
        self.values.append(value)
        if value is False:
            self.dead = match.start(), len(self.values)
        elif value is True:
            self._blank(match.start(), match.end())

    def _otherwise(self, match: re.Match[str]) -> None:
        if self.dead and self.dead[1] == len(self.values):
            self._blank(self.dead[0], match.end())
            self.dead = None
        elif self.dead is None and self.values[-1]:
            self.dead = match.start(), len(self.values)

    def _close(self, match: re.Match[str]) -> None:
        value = self.values.pop()
        if self.dead and self.dead[1] > len(self.values):
            self._blank(self.dead[0], match.end())
            self.dead = None
        elif self.dead is None and value is not None:
            self._blank(match.start(), match.end())

    def _blank(self, start: int, stop: int) -> None:
        self.out[start:stop] = [c if c == "\n" else " " for c in self.view[start:stop]]


def load_source(root: Path, main: str) -> PaperSource | None:
    """读取 ``root`` 下以 ``main`` 为主文件的论文；主文件缺失或越界时返回 ``None``。"""
    root = root.resolve()
    path = (root / main).resolve()
    if not main or not path.is_relative_to(root) or not path.is_file():
        return None
    loader = _Loader(root)
    loader.main_dir = path.parent
    loader.add(path, (), shell=False)
    text = "".join(loader.texts)
    view = _Branches("".join(loader.views)).drop()
    begin = BEGIN_DOC_RX.search(view)
    body = begin.end() if begin else 0
    end = END_DOC_RX.search(view, body)
    return PaperSource(
        root=root,
        main=main,
        text=text,
        view=view,
        body=body,
        end=end.start() if end else len(text),
        _runs=loader.runs,
    )
