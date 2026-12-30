r"""论文源码的线性视图：``\input`` 与代码文件就地展开，每个字符都能回到原文件。

译块在库里只有「文件 + 偏移」，并按文件名排列；正文顺序、插图位置和公式都要回到
源码才能还原。``PaperSource`` 把整篇源码接成一段文本，提供两种坐标的互换，
以及遮掉注释、逐字内容和失效条件分支后的等长视图。

源码包不可信：只读 ``base/`` 内的普通文件，越界路径与符号链接一律视为不存在。
"""

from __future__ import annotations

import errno
import re
from bisect import bisect_left, bisect_right
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import TYPE_CHECKING, Final

from texlate.core.encoding import decode_tex
from texlate.core.fs import UnreadableError
from texlate.core.texscan import (
    BEGIN_DOC_RX,
    END_DOC_RX,
    VERBATIM_ENVS,
    mask_tex,
)
from texlate.latex.chars import strip_brace_comments, ws_skip
from texlate.latex.flatten import read_input_blob, resolve_input
from texlate.latex.tables import MAX_INPUTS, strip_fname_quotes
from texlate.server.reading.brackets import match_brace, match_bracket
from texlate.server.reading.fragments import LITERAL
from texlate.server.reading.limits import check
from texlate.server.reading.macros import (
    NUMBER_FORMAT,
    Macro,
    argument_spans,
    definition_spans,
    read_macros,
)

if TYPE_CHECKING:
    from collections.abc import Iterator, Sequence

#: 全文字符上限。正常论文不到 1 MB，超过即停止展开，避免自我膨胀的源码耗尽内存。
MAX_CHARS: Final = 12 << 20

#: 把一个文件原样印出来的命令 → 放它的代码环境；最后一个参数是文件名。
_PRINTS: Final = {
    "lstinputlisting": "lstlisting",
    "inputminted": "minted",
    "verbatiminput": "verbatim",
    "VerbatimInput": "Verbatim",
}
_INPUT = re.compile(
    r"\\(input|include|@input|subfile|includestandalone|import|subimport"
    rf"|InputIfFileExists|{'|'.join(_PRINTS)})(?![A-Za-z@])"
)
#: 只印其中几行时的设置。
_LINE_RANGE = re.compile(r"\b(first|last)line\s*=\s*\{?(\d{1,9})")
_BARE_NAME = re.compile(r"[A-Za-z0-9._/+-]+")
_VERBATIM_BEGIN = re.compile(
    rf"\\begin\s*\{{({'|'.join(map(re.escape, sorted(VERBATIM_ENVS)))})\}}"
)
#: 命令定义里出现这些写法，就说明它藏着版面结构。
_STRUCTURE = re.compile(
    r"\\(?:begin|end|item|part|chapter|(?:sub)*section|(?:sub)?paragraph|caption|label"
    r"|(?:ref)?stepcounter)(?![A-Za-z@])"
)
#: 改后面的编号的写法，从用到命令的地方起生效。
_NUMBERING = re.compile(
    r"\\(?:setcounter|addtocounter|numberwithin|counterwith(?:in|out)|@addtoreset"
    r"|@removefromreset|appendix)(?![A-Za-z@])"
    rf"|\\(?:renewcommand\*?|def|gdef)\s*\{{?\s*{NUMBER_FORMAT}"
)
#: 写标签和给子图编号的命令：印不出东西，可以单独拿出来。
_LABELLING = re.compile(r"\\phantomsubcaption(?![A-Za-z@])|\\label\s*\{[^{}]*\}")
_PACKAGE = re.compile(r"\\usepackage\s*(?:\[[^\]]*\])?\s*\{([^{}]*)\}")
_TWO_COLUMN = re.compile(r"\\twocolumn\s*\[")
#: 命令互相嵌套的最大层数。
_NESTING: Final = 4
_LINE_END = re.compile(r"[ \t]*\n")
_SHOWN: Final = "论文源文件"
#: 没有这个文件，或它不是一份 TeX，跳过就好；出别的错时文件在，只是一时读不出来
_ABSENT: Final = frozenset(
    {errno.ENOENT, errno.ENOTDIR, errno.EISDIR, errno.EINVAL, errno.ENAMETOOLONG}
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
    """线性文本里连续取自同一文件的一段；``inserted`` 是补进来的，见 ``inserted``。"""

    start: int
    file: str
    offset: int
    length: int
    inserted: bool = False


@dataclass(slots=True)
class PaperSource:
    r"""一篇论文的线性源码。

    三段文本等长：``text`` 是原样的源码；``shown`` 遮掉了注释和失效分支，取内容用它；
    ``view`` 再遮掉逐字内容，查找命令用它。``body``、``end`` 是 ``\begin{document}``
    之后与 ``\end{document}`` 之前的位置。``packages`` 是论文自带宏包的文字，只用来
    读取作者自己的命令与定理声明。
    """

    root: Path
    main: str
    text: str
    shown: str
    view: str
    body: int
    end: int
    packages: str
    _runs: list[_Run]
    _by_file: dict[str, list[_Run]] = field(init=False)
    #: 论文里的定义所占的区间，先后排列，互不重叠。
    _definitions: list[tuple[int, int]] = field(init=False)

    def __post_init__(self) -> None:
        """按文件归拢区段，供坐标换算；记下定义在哪里。"""
        self._by_file = {}
        self._definitions = definition_spans(self.view)
        for run in self._runs:
            self._by_file.setdefault(run.file, []).append(run)

    def locate(self, file: str, offset: int) -> int | None:
        """文件内偏移 → 线性位置；文件未被主文件引用时为 ``None``。"""
        found = self.span(file, offset, offset + 1)
        return found[0] if found else None

    def span(self, file: str, start: int, end: int) -> tuple[int, int] | None:
        """文件内的一段 → 线性区间；其中的命令已被展开时，区间含展开后的全部文字。"""
        first = last = None
        for run in self._by_file.get(file, ()):
            if run.inserted:
                inside = start <= run.offset < end
                a, b = 0, run.length
            else:
                a = max(start - run.offset, 0)
                b = min(end - run.offset, run.length)
                inside = a < b
            if inside:
                first = run.start + a if first is None else first
                last = run.start + b
            elif first is not None:
                break
        return None if first is None or last is None else (first, last)

    def origin(self, pos: int) -> tuple[str, int]:
        """线性位置 → （文件，文件内偏移）。"""
        run = self._runs[max(0, bisect_right(self._runs, pos, key=_start) - 1)]
        return run.file, run.offset + (0 if run.inserted else pos - run.start)

    def inserted(self, pos: int) -> bool:
        """``pos`` 处的文字是不是补进来的：命令展开的内容，或者从别的文件读来的代码。"""
        return self._runs[
            max(0, bisect_right(self._runs, pos, key=_start) - 1)
        ].inserted

    def definitions(self, start: int, end: int) -> list[tuple[int, int]]:
        """从这一段里开始的定义；它们没有可见内容。"""
        first, last = (
            bisect_left(self._definitions, at, key=_first) for at in (start, end)
        )
        return self._definitions[first:last]

    def defined(self, pos: int) -> bool:
        """``pos`` 是不是在一条定义里面，那里写的要等用到时才算；开头的命令不算在里面。"""
        index = bisect_left(self._definitions, pos, key=_first)
        return index > 0 and pos < self._definitions[index - 1][1]

    @property
    def files(self) -> set[str]:
        """参与正文的全部文件。"""
        return set(self._by_file)


def _start(run: _Run) -> int:
    return run.start


def _first(span: tuple[int, int]) -> int:
    return span[0]


class _Loader:
    r"""从主文件出发逐个展开 ``\input``，边读边记录区段。"""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.main_dir = root
        self.texts: list[str] = []
        self.shown: list[str] = []
        self.views: list[str] = []
        self.runs: list[_Run] = []
        self.size = 0

    def add(self, path: Path, stack: tuple[Path, ...], *, shell: bool) -> None:
        """追加一个文件；``shell`` 表示它自带文档外壳，只取正文部分。"""
        check()
        text = _read(path)
        if text is None:
            return
        shown = _show_inline_literals(text, mask_tex(text, keep_verbatim=True))
        view = _show_verbatim_edges(text, mask_tex(text), shown)
        ends = _comment_ends(text, shown)
        layers = text, _blanked(shown, ends), _blanked(view, ends)
        start, stop = 0, len(text)
        if shell and (begin := BEGIN_DOC_RX.search(view)):
            start = begin.end()
        if stack and (end := END_DOC_RX.search(view, start)):
            stop = end.start()
        if end := _END_INPUT.search(view, start, stop):
            stop = end.start()
        file = path.relative_to(self.root).as_posix()
        pos = start
        for command, after, target in self._inputs(text, view, start, stop, path):
            printed = command[1] in _PRINTS
            looped = target in stack or target == path or len(stack) >= MAX_INPUTS
            if looped and not printed:
                continue
            self._push(file, layers, pos, command.start())
            if printed:
                self._print(file, layers, command, after, target)
            else:
                shell = command[1] in {"subfile", "includestandalone"}
                self.add(target, (*stack, path), shell=shell)
            pos = after
        self._push(file, layers, pos, stop)

    def _print(
        self,
        file: str,
        layers: tuple[str, str, str],
        command: re.Match[str],
        after: int,
        target: Path,
    ) -> None:
        r"""把 ``\lstinputlisting[选项]{文件}`` 换成装着那个文件的代码环境，选项留在原处。"""
        check()
        if self.size >= MAX_CHARS:
            return
        name = layers[0].rfind("{", command.end(), after)
        chosen = dict(_LINE_RANGE.findall(layers[0], command.end(), name))
        first, last = (int(chosen.get(key, 0)) for key in ("first", "last"))
        lines = (_read(target) or "").splitlines()[max(first - 1, 0) : last or None]
        env, at = _PRINTS[command[1]], command.start()
        self._insert(file, at, f"\\begin{{{env}}}")
        self._push(file, layers, command.end(), name)
        hidden = "\n".join(" " * len(line) for line in lines)
        self._insert(file, at, "\n".join(lines), hidden)
        self._insert(file, at, f"\n\\end{{{env}}}")

    def _insert(self, file: str, at: int, text: str, view: str | None = None) -> None:
        """补进一段文字，算在 ``at`` 处；``view`` 是遮掉内容以后的样子。"""
        text = text[: MAX_CHARS - self.size]
        self.runs.append(_Run(self.size, file, at, len(text), inserted=True))
        self.texts.append(text)
        self.shown.append(text)
        self.views.append(text if view is None else view[: len(text)])
        self.size += len(text)

    def _push(
        self, file: str, layers: tuple[str, str, str], start: int, stop: int
    ) -> None:
        stop = min(stop, start + MAX_CHARS - self.size)
        if stop <= start:
            return
        self.runs.append(_Run(self.size, file, start, stop - start))
        for parts, layer in zip(
            (self.texts, self.shown, self.views), layers, strict=True
        ):
            parts.append(layer[start:stop])
        self.size += stop - start

    def _inputs(
        self, text: str, view: str, start: int, stop: int, path: Path
    ) -> Iterator[tuple[re.Match[str], int, Path]]:
        """依次给出可展开的引用：命令、它的终点、目标文件。"""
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
            yield match, after, target


def _read(path: Path) -> str | None:
    """文件里的文字；没有这个文件时为 ``None``，一时读不出来时抛 ``UnreadableError``。"""
    try:
        return decode_tex(read_input_blob(str(path)))
    except OSError as error:
        if error.errno in _ABSENT:
            return None
        raise UnreadableError(_SHOWN) from error


def _file_argument(text: str, command: str, pos: int) -> tuple[str, int] | None:
    """读取文件名实参，返回（文件名，实参之后的位置）；计算得到的文件名不展开。"""
    pos = ws_skip(text, pos)
    if command == "includestandalone" or command in _PRINTS:
        pos = ws_skip(text, match_bracket(text, pos) or pos)
    if command == "inputminted":  # 文件名前面是语言
        pos = ws_skip(text, match_brace(text, pos) or pos)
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


def _comment_ends(text: str, shown: str) -> list[tuple[int, int]]:
    """注释末尾的换行。TeX 把它连同注释一起吃掉，只有注释的行不算空行。

    下一行真是空行时留着：段落在那里结束，两个换行都在才认得出来。
    """
    ends: list[tuple[int, int]] = []
    start = 0
    while (stop := text.find("\n", start)) >= 0:
        last = start + len(text[start:stop].rstrip()) - 1
        commented = last >= start and text[last] != shown[last]
        if commented and not _LINE_END.match(text, stop + 1):
            ends.append((stop, stop + 1))
        start = stop + 1
    return ends


def _show_inline_literals(text: str, shown: str) -> str:
    r"""把行内 ``\verb|…|`` 被遮掉的内容重新露出来。"""
    parts: list[str] = []
    pos = 0
    for match in LITERAL.finditer(shown):
        close = shown.find("}" if match[1] == "{" else match[1], match.end())
        if match.start() >= pos and close >= 0 and not match[1].isspace():
            parts += (shown[pos : match.end()], text[match.end() : close])
            pos = close
    return "".join((*parts, shown[pos:]))


def _show_verbatim_edges(text: str, view: str, shown: str) -> str:
    r"""把逐字环境的 ``\begin``、选项与 ``\end`` 重新露出来，内容仍然遮着。"""
    parts: list[str] = []
    pos = 0
    for match in _VERBATIM_BEGIN.finditer(shown):
        if match.start() < pos or view[match.start()] != " ":
            continue
        close = text.find(f"\\end{{{match[1]}}}", match.end())
        if close < 0:
            break
        inner = match_bracket(text, match.end()) or match.end()
        if match[1].startswith("minted"):  # 选项后面还有语言
            inner = match_brace(text, inner) or inner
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
        #: 要改成空格的区间。
        self.blanks: list[tuple[int, int]] = []
        self.flags = dict.fromkeys(
            re.findall(r"\\newif\s*\\if([A-Za-z@]+)", view), False
        )
        #: 由外到内每层条件的取值，未知为 ``None``。
        self.values: list[bool | None] = []
        #: 失效分支的起点与所在层数；不在失效分支里时为 ``None``。
        self.dead: tuple[int, int] | None = None

    def find(self) -> list[tuple[int, int]]:
        """按先后给出全部要遮掉的区间：失效分支，以及取值已知的条件命令本身。"""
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
        return self.blanks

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
        """遮掉一段；它独占到行末时连换行一起遮，那一行不算空行。"""
        rest = _LINE_END.match(self.view, stop)
        self.blanks.append((start, rest.end() if rest else stop))


def _blanked(text: str, spans: list[tuple[int, int]]) -> str:
    """把这些区间换成空格，换行也一样，免得留下原本没有的空行。"""
    parts: list[str] = []
    pos = 0
    for start, stop in spans:
        parts += (text[pos:start], " " * (stop - max(pos, start)))
        pos = max(pos, stop)
    return "".join((*parts, text[pos:]))


#: 拼成新文本的一段：原文本里的区间，或者新插入的文字和它算在原文本的哪个位置。
type _Piece = tuple[int, int] | tuple[str, int]


def _length(piece: _Piece) -> int:
    first, second = piece
    return len(first) if isinstance(first, str) else second - first


def _filled(
    macro: Macro, spans: Sequence[tuple[int, int] | None], at: int
) -> list[_Piece]:
    """``at`` 处的一次调用展开成哪些段。

    补进来的文字算在它前面那个参数的末尾：译块常常只含命令的前半截。
    """
    out: list[_Piece] = []
    for part in re.split(r"(#[1-9])", macro.body):
        if not re.fullmatch(r"#[1-9]", part):
            out.append((part, at))
        elif int(part[1]) <= len(spans):
            given = spans[int(part[1]) - 1]
            out.append(given or (macro.default or "", at))
            at = max(at, given[1]) if given else at
    return out


class _Structure:
    r"""就地展开藏着版面结构的自定义命令，例如 ``\be`` 与 ``\ee``、包着引文的 ``\myquote``。

    环境、条目和小节的起止要在源码里看得见才能还原版面；只换说法的命令留给行内解析。
    """

    def __init__(self, layers: tuple[str, ...], runs: list[_Run], body: int) -> None:
        self.layers = layers
        self.runs = runs
        self.body = body

    def expand(self) -> tuple[tuple[str, ...], list[_Run]]:
        """返回展开后的各层文本与区段；多层嵌套的命令逐层展开。"""
        macros = read_macros(self.layers[-1])
        structural = _structural(macros)
        for _ in range(_NESTING):
            if not self._pass(structural):
                break
        self._pass(_labelling(macros), keep=True)
        return self.layers, self.runs

    def _pass(self, macros: dict[str, Macro], *, keep: bool = False) -> bool:
        """展开一层，返回有没有展开；全文到了上限，余下的命令原样留着。

        ``keep`` 时调用也留着，展开的内容补在它前面。
        """
        if not macros:
            return False
        calls = re.compile(rf"\\({'|'.join(map(re.escape, macros))})(?![A-Za-z@])")
        view = self.layers[-1]
        pieces: list[_Piece] = []
        definitions = definition_spans(view)
        pos, size = 0, len(view)
        for match in calls.finditer(view, self.body):
            check()
            macro = macros[match[1]]
            found = argument_spans(view, match.end(), macro)
            defining = any(a <= match.start() < b for a, b in definitions)
            if match.start() < pos or found is None or defining:
                continue
            spans, end = found
            filled = _filled(macro, spans, match.start())
            if keep:
                filled.append((match.start(), end))
            size += sum(map(_length, filled)) - (end - match.start())
            if size > MAX_CHARS:
                break
            pieces += [(pos, match.start()), *filled]
            pos = end
        if not pieces:
            return False
        self._assemble([*pieces, (pos, len(view))])
        return True

    def _assemble(self, pieces: list[_Piece]) -> None:
        """按顺序拼接：区间取自原文本，字符串是新插入的文字。"""
        parts: list[list[str]] = [[] for _ in self.layers]
        runs: list[_Run] = []
        size = 0
        for first, second in pieces:
            if isinstance(first, str):
                file, offset = self._origin(second)
                runs.append(_Run(size, file, offset, len(first), inserted=True))
                for part in parts:
                    part.append(first)
                size += len(first)
                continue
            for part, layer in zip(parts, self.layers, strict=True):
                part.append(layer[first:second])
            runs.extend(self._cut(first, second, size - first))
            size += second - first
        self.layers = tuple(map("".join, parts))
        self.runs = [run for run in runs if run.length]

    def _origin(self, pos: int) -> tuple[str, int]:
        run = self.runs[max(0, bisect_right(self.runs, pos, key=_start) - 1)]
        return run.file, run.offset + (0 if run.inserted else pos - run.start)

    def _cut(self, start: int, stop: int, shift: int) -> Iterator[_Run]:
        index = max(0, bisect_right(self.runs, start, key=_start) - 1)
        for run in self.runs[index:]:
            if run.start >= stop:
                break
            a, b = max(start, run.start), min(stop, run.start + run.length)
            offset = run.offset + (0 if run.inserted else a - run.start)
            yield _Run(a + shift, run.file, offset, b - a, run.inserted)


def _packages(root: Path, folder: Path, preamble: str) -> str:
    """与主文件放在一起的宏包，去掉注释后按引用顺序接起来；随稿附带的 natbib 不算。"""
    names = (n.strip() for m in _PACKAGE.finditer(preamble) for n in m[1].split(","))
    parts: list[str] = []
    for name in dict.fromkeys(names):
        if name == "natbib":
            continue
        path = (folder / f"{name}.sty").resolve()
        if name and path.is_relative_to(root) and path.is_file():
            parts.append(mask_tex(decode_tex(read_input_blob(str(path)))))
    return "\n".join(parts)


def _spanning(view: str) -> list[tuple[int, int]]:
    r"""``\twocolumn[…]`` 的两端：方括号里是通栏排的正文，外面这层不显示。"""
    out: list[tuple[int, int]] = []
    for match in _TWO_COLUMN.finditer(view):
        if end := match_bracket(view, match.end() - 1):
            out += [match.span(), (end - 1, end)]
    return out


def _structural(macros: dict[str, Macro]) -> dict[str, Macro]:
    """直接或经由别的命令藏着版面结构，或者改了编号的命令。"""
    usable = {n: m for n, m in macros.items() if m.simple and "@" not in n}
    found = {
        name: macro
        for name, macro in usable.items()
        if _STRUCTURE.search(macro.body) or _NUMBERING.search(macro.body)
    }
    for _ in range(_NESTING):
        calls = re.compile(rf"\\(?:{'|'.join(map(re.escape, found))})(?![A-Za-z@])")
        more = {n: m for n, m in usable.items() if found and calls.search(m.body)}
        if more.keys() <= found.keys():
            break
        found |= more
    return found


def _labelling(macros: dict[str, Macro]) -> dict[str, Macro]:
    """带条件、展开不了的命令里写着标签的那些，内容换成只有标签，引用才找得到。

    还藏着题注等结构的不算：不知道标签指向什么，与其写错编号不如写问号。
    """
    found = {
        name: replace(macro, body="".join(_LABELLING.findall(macro.body)))
        for name, macro in macros.items()
        if not macro.simple and not _STRUCTURE.search(macro.body.replace(r"\label", ""))
    }
    return {name: macro for name, macro in found.items() if macro.body}


def load_source(root: Path, main: str) -> PaperSource | None:
    """读取 ``root`` 下以 ``main`` 为主文件的论文；主文件缺失或越界时返回 ``None``。"""
    root = root.resolve()
    path = (root / main).resolve()
    if not main or not path.is_relative_to(root) or not path.is_file():
        return None
    loader = _Loader(root)
    loader.main_dir = path.parent
    loader.add(path, (), shell=False)
    view = "".join(loader.views)
    dead = sorted([*_Branches(view).find(), *_spanning(view)])
    layers = (
        "".join(loader.texts),
        _blanked("".join(loader.shown), dead),
        _blanked(view, dead),
    )
    begin = BEGIN_DOC_RX.search(layers[-1])
    body = begin.end() if begin else 0
    (text, shown, view), runs = _Structure(layers, loader.runs, body).expand()
    end = END_DOC_RX.search(view, body)
    return PaperSource(
        root=root,
        main=main,
        text=text,
        shown=shown,
        view=view,
        body=body,
        end=end.start() if end else len(view),
        packages=_packages(root, path.parent, view[:body]),
        _runs=runs,
    )
