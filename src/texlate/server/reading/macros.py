r"""论文自定义命令表：读取 ``\newcommand`` 一族定义，并在文本中展开调用。

只处理能直接替换的命令。带条件、循环或目录操作的定义原样保留，由调用方按普通
命令处理；这样最坏情况是多显示一个命令名，不会把正文改错。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from texlate.latex.chars import read_cmd_name, ws_skip, ws_skip_arg
from texlate.server.reading.brackets import match_brace, match_bracket
from texlate.server.reading.limits import check

if TYPE_CHECKING:
    from collections.abc import Container, Iterator, Mapping, Sequence

_COMMANDS: Final = (
    "newcommand",
    "renewcommand",
    "providecommand",
    "DeclareRobustCommand",
    "NewDocumentCommand",
    "RenewDocumentCommand",
    "ProvideDocumentCommand",
    "DeclareDocumentCommand",
    "DeclareMathOperator",
    "DeclarePairedDelimiter",
    "def",
    "gdef",
    "let",
)
_DEFINE = re.compile(rf"\\(?P<cmd>{'|'.join(_COMMANDS)})(?P<star>\*?)(?![A-Za-z@])")
#: 命令以外的定义与版面设置 → 后面的参数：``m`` 是花括号或单个命令，``o`` 是方括号。
_OTHERS: Final = {
    name: signature
    for signature, names in {
        "m": "newif newlength newdimen newcount newskip newtoks newsavebox",
        "om": (
            "newmdenv declaretheoremstyle DeclareFloatingEnvironment"
            " fancyhead fancyfoot fancyhf lhead chead rhead lfoot cfoot rfoot"
        ),
        "omo": "declaretheorem",
        "omoo": "DeclareCaptionType",
        "omomm": "lstdefinelanguage",
        "omoom": "newtcolorbox renewtcolorbox newtcblisting renewtcblisting newtcbox",
        "ommm": "NewTColorBox DeclareTColorBox NewTCBListing DeclareTCBListing",
        "ommmm": "newtcbtheorem renewtcbtheorem",
        "ommmmm": "patchcmd",
        "mm": (
            "edef xdef lstdefinestyle mdfdefinestyle floatname newaliascnt"
            " fancypagestyle AtBeginEnvironment AtEndEnvironment AddToHook"
            " appto gappto g@addto@macro"
        ),
        "mmm": "newlist renewlist",
        "mmmm": (
            "NewDocumentEnvironment RenewDocumentEnvironment"
            " ProvideDocumentEnvironment DeclareDocumentEnvironment apptocmd pretocmd"
        ),
        "mmmo": "newfloat",
        "mmmmo": "titlespacing",
        "momo": "newtheorem spnewtheorem",
        "moom": "newcolumntype",
        "moomm": "newenvironment renewenvironment lstnewenvironment",
        "mommmmo": "titleformat",
    }.items()
    for name in names.split()
}
_DEFINING = re.compile(
    rf"\\(?P<cmd>{'|'.join((*_COMMANDS, *_OTHERS))})\*?(?![A-Za-z@])"
)
#: 展开最多几层，又最多让文字变长多少，防止互相调用的命令无限膨胀。
_MAX_DEPTH: Final = 12
_MAX_GROWTH: Final = 200_000
#: ``\newcommand`` 的方括号最多两个：参数个数与首个参数的缺省值。
_MAX_OPTIONS: Final = 2
#: 编号的格式与图表的叫法，例如 ``\thefigure`` 与 ``\figurename``。
NUMBER_FORMAT: Final = r"\\(?:the[a-z]|(?:figure|table|lstlisting)name(?![A-Za-z@]))"
#: 函数体里出现这些命令就不能靠替换得到正确结果；改写 ``NUMBER_FORMAT`` 的可以。
_PROGRAM = re.compile(
    r"\\(?:if[a-zA-Z@]*|else|fi|loop|repeat|foreach|expandafter|csname|futurelet"
    r"|@ifnextchar|@ifstar|@ifundefined|let|edef|newcommand"
    rf"|(?:def|gdef|renewcommand)(?!\*?\s*\{{?\s*{NUMBER_FORMAT}))(?![A-Za-z@])"
)


@dataclass(frozen=True, slots=True)
class Macro:
    r"""一条命令定义；``default`` 非空表示第一个参数可省略。

    ``marks`` 是 ``\def`` 写在第一个参数前面和每个参数后面的记号，都没写时为空：
    ``\def\be#1\ee{…}`` 的参数一直读到 ``\ee``。
    """

    args: int
    body: str
    default: str | None = None
    star: bool = False
    marks: tuple[str, ...] = ()

    @property
    def simple(self) -> bool:
        """能否用文本替换展开。"""
        return not _PROGRAM.search(self.body)


def _definitions(view: str) -> Iterator[tuple[re.Match[str], str, Macro, int]]:
    """依次给出每条定义：开头的命令、命令名、内容与结束位置。"""
    pos = 0
    while match := _DEFINE.search(view, pos):
        pos = match.end()
        found = _READERS.get(match["cmd"], _latex_definition)(view, pos)
        if found:
            pos = found[2]
            yield match, *found


def _definition_end(text: str, pos: int) -> int | None:
    """``pos`` 处的定义写到哪里；不是定义，或者读不懂时为 ``None``。"""
    match = _DEFINING.match(text, pos)
    if match is None:
        return None
    if signature := _OTHERS.get(match["cmd"]):
        return _skip(text, match.end(), signature)
    found = _READERS.get(match["cmd"], _latex_definition)(text, match.end())
    return found[2] if found else None


def definition_spans(view: str) -> list[tuple[int, int]]:
    """按先后给出每条定义所占的区间，套在另一条里面的不单列。定义本身没有可见内容。"""
    spans: list[tuple[int, int]] = []
    pos = 0
    while match := _DEFINING.search(view, pos):
        pos = match.end()
        if end := _definition_end(view, match.start()):
            spans.append((match.start(), end))
            pos = end
    return spans


def _skip(text: str, pos: int, signature: str) -> int:
    """越过这样写的一串参数；写得不全时停在缺的地方。"""
    for kind in signature:
        at = ws_skip(text, pos)
        if kind == "o":
            end = match_bracket(text, at) if text[at : at + 1] == "[" else pos
        elif text[at : at + 1] == "\\":
            end = read_cmd_name(text, at)[1]
        else:
            end = match_brace(text, at)
        if end is None:
            break
        pos = end
    return pos


def read_macros(view: str) -> dict[str, Macro]:
    """按出现顺序读取全部定义，后定义的覆盖先定义的。``view`` 须已去掉注释。"""
    out: dict[str, Macro] = {}
    for match, name, found, _ in _definitions(view):
        command = match["cmd"]
        if command == "providecommand" and name in out:
            continue
        macro = found
        if command == "DeclareMathOperator":
            operator = r"\operatorname*" if match["star"] else r"\operatorname"
            macro = Macro(0, f"{operator}{{{found.body}}}")
        elif command == "let":
            macro = out.get(found.body[1:], found)
        out[name] = macro
    return out


type _Found = tuple[str, Macro, int]


def _command_name(view: str, pos: int) -> tuple[str, int] | None:
    r"""读取 ``{\name}`` 或 ``\name``。"""
    pos = ws_skip(view, pos)
    if view[pos : pos + 1] == "{":
        end = match_brace(view, pos)
        inner = view[pos + 1 : end - 1].strip() if end else ""
        if end is None or not inner.startswith("\\"):
            return None
        return read_cmd_name(inner, 0)[0], end
    if view[pos : pos + 1] == "\\":
        return read_cmd_name(view, pos)
    return None


def _group(view: str, pos: int) -> tuple[str, int] | None:
    pos = ws_skip(view, pos)
    end = match_brace(view, pos)
    return (view[pos + 1 : end - 1], end) if end else None


def _latex_definition(view: str, pos: int) -> _Found | None:
    head = _command_name(view, pos)
    if head is None:
        return None
    name, pos = head
    options: list[str] = []
    while (
        view[(at := ws_skip(view, pos)) : at + 1] == "[" and len(options) < _MAX_OPTIONS
    ):
        end = match_bracket(view, at)
        if end is None:
            return None
        options.append(view[at + 1 : end - 1])
        pos = end
    body = _group(view, pos)
    if body is None:
        return None
    default = options[1] if len(options) > 1 else None
    return name, Macro(argument_count(options), body[0], default), body[1]


def argument_count(options: Sequence[str]) -> int:
    """``[2][缺省值]`` 里写的参数个数；TeX 最多九个，写成别的当作没有参数。"""
    found = re.fullmatch(r"\s*([1-9])\s*", options[0]) if options else None
    return int(found[1]) if found else 0


def _plain_definition(view: str, pos: int) -> _Found | None:
    r"""``\def\name#1#2{…}``，参数前后可以写着记号。"""
    head = _command_name(view, pos)
    params = re.compile(r"[^{}]*(?=\{)").match(view, head[1]) if head else None
    body = _group(view, params.end()) if params else None
    if head is None or params is None or body is None:
        return None
    marks = tuple(mark.strip() for mark in re.split(r"#[1-9]", params[0]))
    if not any(marks):
        return head[0], Macro(len(marks) - 1, body[0]), body[1]
    if len(marks) == 1:  # 命令名是用 \csname 拼出来的
        return None
    return head[0], Macro(len(marks) - 1, body[0], marks=marks), body[1]


def _document_definition(view: str, pos: int) -> _Found | None:
    """``xparse`` 定义：只支持必选参数、开头的星号与一个可省略参数。"""
    head = _command_name(view, pos)
    spec = _group(view, head[1]) if head else None
    body = _group(view, spec[1]) if spec else None
    if head is None or spec is None or body is None:
        return None
    signature = re.sub(r"\s+", "", spec[0])
    match = re.fullmatch(r"(s?)(o|O\{([^{}]*)\})?(m*)", signature)
    if match is None:
        return head[0], Macro(0, r"\csname\endcsname"), body[1]
    optional = bool(match[2])
    macro = Macro(
        args=len(match[4]) + optional,
        body=re.sub(r"#(\d)", lambda m: f"#{int(m[1]) - 1}", body[0])
        if match[1]
        else body[0],
        default=(match[3] or "") if optional else None,
        star=bool(match[1]),
    )
    return head[0], macro, body[1]


def _alias(view: str, pos: int) -> _Found | None:
    head = _command_name(view, pos)
    if head is None:
        return None
    pos = ws_skip(view, head[1])
    pos = ws_skip(view, pos + 1) if view[pos : pos + 1] == "=" else pos
    if view[pos : pos + 1] != "\\":
        return None
    target, end = read_cmd_name(view, pos)
    return head[0], Macro(0, f"\\{target}"), end


def _paired(view: str, pos: int) -> _Found | None:
    r"""``\DeclarePairedDelimiter\abs{\lvert}{\rvert}`` → 一元命令。"""
    head = _command_name(view, pos)
    left = _group(view, head[1]) if head else None
    right = _group(view, left[1]) if left else None
    if head is None or left is None or right is None:
        return None
    body = rf"\left{left[0].strip()} #1 \right{right[0].strip()}"
    return head[0], Macro(1, body, star=True), right[1]


_READERS: Final = {
    "def": _plain_definition,
    "gdef": _plain_definition,
    "let": _alias,
    "DeclarePairedDelimiter": _paired,
    "NewDocumentCommand": _document_definition,
    "RenewDocumentCommand": _document_definition,
    "ProvideDocumentCommand": _document_definition,
    "DeclareDocumentCommand": _document_definition,
}


def expand(
    text: str,
    macros: Mapping[str, Macro],
    *,
    keep: Container[str] = (),
) -> str:
    """反复展开 ``text`` 里的自定义命令，去掉其中的定义；``keep`` 中的名字与不能替换的保持原样。

    参数不全的调用只去掉命令名：译块的边界可以落在命令的参数里。越展开越长时，放不下
    的命令原样留着，文字一个也不丢。
    """
    limit = len(text) + _MAX_GROWTH
    for _ in range(_MAX_DEPTH):
        out = _expand_once(text, macros, keep, limit - len(text))
        if out == text:
            break
        text = out
    return text


def _expand_once(
    text: str, macros: Mapping[str, Macro], keep: Container[str], room: int
) -> str:
    """展开一层，至多变长 ``room`` 个字符。"""
    out: list[str] = []
    pos = 0
    while (at := text.find("\\", pos)) >= 0:
        check()
        out.append(text[pos:at])
        name, end = read_cmd_name(text, at)
        if defined := _definition_end(text, at):
            pos = defined
            continue
        macro = macros.get(name)
        usable = macro is not None and name not in keep and macro.simple
        args = read_arguments(text, end, macro) if macro and usable else None
        if macro is None or args is None:
            out.append("" if usable else text[at:end])
            pos = end
            continue
        values, stop = args
        parts = _filled(macro.body, values)
        room -= sum(map(len, parts)) - (stop - at)
        if room < 0:
            pos = at
            break
        body = "".join(parts)
        # 命令名后的空格被 TeX 吃掉；替换结果若以字母命令结尾，须与后文隔开。
        if stop == end and end < len(text) and text[end].isspace():
            stop = ws_skip(text, end) if "\n\n" not in text[end : end + 3] else end
            if re.search(r"\\xspace\s*$", body):
                body = re.sub(r"\\xspace\s*$", "", body) + " "
        body = re.sub(r"\\xspace(?![A-Za-z@])\s*", "", body)
        if re.search(r"\\[A-Za-z@]+$", body) and text[stop : stop + 1].isalpha():
            body += " "
        out.append(body)
        pos = stop
    out.append(text[pos:])
    return "".join(out)


def _filled(body: str, values: Sequence[str]) -> list[str]:
    """把实参填进命令的内容；分成几段给出，还没拼接就知道会有多长。"""
    given = {str(number): value for number, value in enumerate(values, 1)}
    parts = re.split(r"#([1-9])", body)
    parts[1::2] = [given.get(number, "") for number in parts[1::2]]
    return parts


def read_arguments(text: str, pos: int, macro: Macro) -> tuple[list[str], int] | None:
    """按定义读取一次调用的实参，返回（实参，调用之后的位置）；残缺时为 ``None``。"""
    found = argument_spans(text, pos, macro)
    if found is None:
        return None
    spans, end = found
    default = macro.default or ""
    return [text[span[0] : span[1]] if span else default for span in spans], end


type Span = tuple[int, int]


def argument_spans(
    text: str, pos: int, macro: Macro
) -> tuple[list[Span | None], int] | None:
    """一次调用各实参的区间与调用结束的位置；省略的可选参数为 ``None``。"""
    if macro.star and text[pos : pos + 1] == "*":
        pos += 1
    spans: list[Span | None] = []
    if macro.default is not None and macro.args:
        at = ws_skip_arg(text, pos)
        end = match_bracket(text, at) if text[at : at + 1] == "[" else None
        spans.append((at + 1, end - 1) if end else None)
        pos = end or pos
    first, *marks = macro.marks or ("",) * (macro.args + 1)
    if macro.marks:
        pos = ws_skip(text, pos)
        if not text.startswith(first, pos):
            return None
        pos += len(first)
    for mark in marks[len(spans) :]:
        found = _until(text, pos, mark) if mark else _token(text, pos)
        if found is None:
            return None
        spans.append(found[0])
        pos = found[1]
    return spans, pos


def _token(text: str, pos: int) -> tuple[Span, int] | None:
    """一个普通的实参：花括号里的内容、一条命令或一个字符，以及它之后的位置。"""
    at = ws_skip_arg(text, pos)
    if at >= len(text):
        return None
    if text[at] == "{":
        end = match_brace(text, at)
        return ((at + 1, end - 1), end) if end else None
    end = read_cmd_name(text, at)[1] if text[at] == "\\" else at + 1
    return (at, end), end


def _until(text: str, pos: int, mark: str) -> tuple[Span, int] | None:
    """读到 ``mark`` 为止的实参，花括号里面的不算，以及 ``mark`` 之后的位置。"""
    check()
    whole = "(?![A-Za-z@])" if mark[-1].isalpha() else ""
    token = re.compile(rf"({re.escape(mark)}{whole})|\\.|[{{}}]", re.DOTALL)
    depth = 0
    for match in token.finditer(text, pos):
        if match[1] and depth == 0:
            return (pos, match.start()), match.end()
        depth += {"{": 1, "}": -1}.get(match[0], 0)
    return None
