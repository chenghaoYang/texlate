r"""伪代码 → 逐行的数据：缩进层次、行号、关键词与行末注释。

支持 ``algorithmic`` 一族（``\State``、``\IF`` 等大小写写法）和 ``algorithm2e``
（``\For{条件}{循环体}``）。关键词写成加粗片段，条件与语句照常解析成行内文字。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from functools import partial
from typing import TYPE_CHECKING, Any, Final

from texlate.latex.chars import read_cmd_name, ws_skip
from texlate.server.reading.brackets import match_brace
from texlate.server.reading.environments import read_arguments

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Mapping

    from texlate.server.reading.environments import Span
    from texlate.server.reading.texts import Text, TextReader

type Line = dict[str, Any]


@dataclass(frozen=True, slots=True)
class _Word:
    """一个伪代码命令：前后的关键词、参数个数，以及它怎样改变缩进。"""

    before: str = ""
    after: str = ""
    args: int = 0
    #: 这一行自己先退几层，之后的行再进几层。
    out: int = 0
    into: int = 0
    numbered: bool = True


_CLOSE: Final = {
    f"end{name}": _Word(f"end {name}", out=1)
    for name in ("if", "for", "while", "loop", "procedure", "function", "parfor")
}
#: 命令名一律按小写查表。
_ALGORITHMIC: Final[Mapping[str, _Word]] = {
    **_CLOSE,
    "endforall": _Word("end for", out=1),
    "state": _Word(),
    "statex": _Word(numbered=False),
    "require": _Word("Require:", numbered=False),
    "ensure": _Word("Ensure:", numbered=False),
    "input": _Word("Input:", numbered=False),
    "output": _Word("Output:", numbered=False),
    "if": _Word("if", "then", 1, into=1),
    "elsif": _Word("else if", "then", 1, out=1, into=1),
    "elseif": _Word("else if", "then", 1, out=1, into=1),
    "else": _Word("else", out=1, into=1),
    "for": _Word("for", "do", 1, into=1),
    "forall": _Word("for all", "do", 1, into=1),
    "foreach": _Word("for each", "do", 1, into=1),
    "parfor": _Word("parallel for", "do", 1, into=1),
    "while": _Word("while", "do", 1, into=1),
    "loop": _Word("loop", into=1),
    "endloop": _Word("end loop", out=1),
    "repeat": _Word("repeat", into=1),
    "until": _Word("until", args=1, out=1),
    "procedure": _Word("procedure", args=2, into=1),
    "function": _Word("function", args=2, into=1),
    "return": _Word("return"),
    "print": _Word("print"),
}
_COMMENTS: Final = frozenset({"comment", "linecomment", "tcp", "tcc", "tcp*", "tcc*"})
_COMMAND: Final = re.compile(r"\\([A-Za-z]+)(\*?)|([{}])|\\.", re.DOTALL)
_NO_END: Final = re.compile(
    r"\\usepackage\s*\[[^\]]*\bnoend\b[^\]]*\]\s*\{alg|\\algtext\*\s*\{End"
)
#: 只调整外观、不成行的命令及其花括号参数个数。
_SETTINGS: Final[Mapping[str, int]] = {
    **dict.fromkeys(
        """
        DontPrintSemicolon LinesNumbered SetAlgoLined SetAlgoNoLine SetAlgoNoEnd
        SetAlgoVlined SetNoFillComment BlankLine SetAlgoSkip IncMargin DecMargin
        RestyleAlgo LinesNumberedHidden PrintSemicolon SetSideCommentRight
        SetSideCommentLeft small footnotesize scriptsize SetArgSty nl
        """.split(),  # noqa: SIM905 -- 词表字面量
        0,
    ),
    **dict.fromkeys(
        """
        SetKwInOut SetKwFunction SetKwData SetKw SetKwInput SetKwArray SetKwRepeat
        SetKwComment SetKwBlock algsetup
        """.split(),  # noqa: SIM905 -- 词表字面量
        2,
    ),
    "SetKwProg": 4,
    "SetKwFor": 4,
    "SetKwIF": 8,
    "SetKwIf": 4,
    "setlength": 2,
    "IncMargin": 1,
    "label": 1,
    "vspace": 1,
    "caption": 1,
}


def _strong(text: str) -> dict[str, Any]:
    return {"type": "strong", "children": [text]}


# -------------------------------------------------------------- algorithmic


@dataclass(slots=True)
class _Writer:
    """一行行写出结果，管缩进与行号。"""

    numbered: bool
    lines: list[Line] = field(default_factory=list)
    depth: int = 0
    count: int = 0

    def add(self, word: _Word, parts: list[Any], note: Text | None = None) -> None:
        """写一行；``parts`` 是关键词与内容交替的片段。"""
        self.depth = max(0, self.depth - word.out)
        if parts or note:
            line: Line = {"depth": self.depth, "en": parts}
            if self.numbered and word.numbered:
                self.count += 1
                line["number"] = self.count
            if note:
                line["note"] = note["en"]
            self.lines.append(line)
        self.depth += word.into


def read_algorithmic(
    view: str, texts: TextReader, span: Span, *, numbered: bool
) -> list[Line]:
    """逐行读取 ``algorithmic`` 环境。"""
    writer = _Writer(numbered)
    hide_end = _NO_END.search(view) is not None
    marks = _statements(view, *span)
    for index, (name, _, after) in enumerate(marks):
        stop = marks[index + 1][1] if index + 1 < len(marks) else span[1]
        word = _ALGORITHMIC[name]
        if hide_end and name.startswith("end"):
            writer.depth = max(0, writer.depth - word.out)
            continue
        spans, pos = read_arguments(view, after, "m" * word.args)
        parts: list[Any] = [_strong(word.before)] if word.before else []
        for given in spans:
            _extend(parts, texts.pair(*given) if given else None)
        if word.after:
            parts += [" ", _strong(word.after)]
        notes, holes = _comments(view, texts, pos, stop)
        _extend(parts, texts.pair(pos, stop, holes))
        writer.add(word, parts, notes[0] if notes else None)
        for extra in notes[1:]:
            writer.add(_Word(numbered=False), [], extra)
    return writer.lines


def _extend(parts: list[Any], text: Text | None) -> None:
    if text:
        parts += [" ", *text["en"]] if parts else text["en"]


def _statements(view: str, start: int, end: int) -> list[tuple[str, int, int]]:
    """最外层花括号里的语句命令：（小写命令名，起点，命令名之后）。"""
    out: list[tuple[str, int, int]] = []
    depth = 0
    for match in _COMMAND.finditer(view, start, end):
        if match[3]:
            depth += 1 if match[3] == "{" else -1
        elif depth <= 0 and match[1] and match[1].lower() in _ALGORITHMIC:
            # ``\Return`` 常写在 ``\State`` 后面，与它同一行
            follows = out and not view[out[-1][2] : match.start()].strip()
            if follows and out[-1][0] in {"state", "statex"}:
                out[-1] = (match[1].lower(), out[-1][1], match.end())
            else:
                out.append((match[1].lower(), match.start(), match.end()))
    return out


def _comments(
    view: str, texts: TextReader, start: int, end: int
) -> tuple[list[Text], list[Span]]:
    """一行里的注释内容，以及它们占的区间。"""
    notes: list[Text] = []
    holes: list[Span] = []
    for match in _COMMAND.finditer(view, start, end):
        if match[1] and (match[1] + match[2]).lower() in _COMMENTS:
            spans, stop = read_arguments(view, match.end(), "m")
            holes.append((match.start(), stop))
            if spans[0] and (text := texts.pair(*spans[0])):
                notes.append(text)
    return notes, holes


# -------------------------------------------------------------- algorithm2e

#: 带循环体的命令 → （开头关键词，结尾关键词，条件参数个数）。
_BLOCKS: Final[Mapping[str, tuple[str, str, int]]] = {
    "For": ("for", "do", 1),
    "ForEach": ("foreach", "do", 1),
    "ForAll": ("forall", "do", 1),
    "While": ("while", "do", 1),
    "If": ("if", "then", 1),
    "uIf": ("if", "then", 1),
    "ElseIf": ("else if", "then", 1),
    "uElseIf": ("else if", "then", 1),
    "Else": ("else", "", 0),
    "uElse": ("else", "", 0),
    "Loop": ("loop", "", 0),
    "Begin": ("begin", "", 0),
}
_INLINE_BLOCKS: Final[Mapping[str, tuple[str, str, int]]] = {
    "lFor": ("for", "do", 1),
    "lForEach": ("foreach", "do", 1),
    "lForAll": ("forall", "do", 1),
    "lWhile": ("while", "do", 1),
    "lIf": ("if", "then", 1),
    "lElseIf": ("else if", "then", 1),
    "lElse": ("else", "", 0),
}
_HEADERS: Final[Mapping[str, str]] = {
    "KwIn": "Input:",
    "KwOut": "Output:",
    "KwData": "Data:",
    "KwResult": "Result:",
}
_DEFINE: Final = re.compile(r"\\SetKw(InOut|Input|Prog|Function|Data)\s*(?=\{)")


def read_algorithm2e(view: str, texts: TextReader, start: int, end: int) -> list[Line]:
    """逐行读取直接写在 ``algorithm`` 环境里的伪代码。"""
    numbered = re.search(r"\\LinesNumbered(?![A-Za-z])|linesnumbered", view) is not None
    reader = _Algorithm2e(view, texts, _Writer(numbered))
    reader.body(start, end)
    return reader.writer.lines


class _Algorithm2e:
    """按嵌套的花括号递归读取语句。"""

    def __init__(self, view: str, texts: TextReader, writer: _Writer) -> None:
        self.view = view
        self.texts = texts
        self.writer = writer
        headers = dict(_HEADERS)
        programs: dict[str, tuple[str, str, int]] = {}
        for match in _DEFINE.finditer(view):
            spans, _ = read_arguments(view, match.end(), "mmmm")
            names = [view[slice(*span)].strip() for span in spans if span]
            if len(names) > 1 and match[1] in {"InOut", "Input"}:
                headers[names[0].lstrip("\\")] = names[1].rstrip(":") + ":"
            elif len(names) > 1 and match[1] == "Prog":
                programs[names[0].lstrip("\\")] = names[1], "", 1
        #: 自成一行或带循环体的命令 → 读取它的方法：给出命令名之后的位置，返回读到哪里。
        self.readers: dict[str, Callable[[int], int]] = {
            **{name: partial(self._setting, n) for name, n in _SETTINGS.items()},
            **{name: partial(self._header, title) for name, title in headers.items()},
            **{n: partial(self._block, w) for n, w in {**_BLOCKS, **programs}.items()},
            **{n: partial(self._one_line, w) for n, w in _INLINE_BLOCKS.items()},
            "eIf": self._either,
            "Repeat": self._repeat,
        }

    def body(self, start: int, end: int) -> None:
        """依次读取一段语句。"""
        pos = begin = start
        while pos < end:
            char = self.view[pos]
            if char == "{":
                pos = match_brace(self.view, pos) or end
                continue
            if char == "$":  # 公式里的 ``\\;`` 是间距，不是语句的结尾
                close = self.view.find("$", pos + 1, end)
                pos = close + 1 if close > 0 else end
                continue
            if char != "\\":
                pos += 1
                continue
            name, after = read_cmd_name(self.view, pos)
            if name in {";", "\\"}:
                self._statement(begin, pos)
                begin = pos = after
            elif read := self.readers.get(name):
                self._statement(begin, pos)
                begin = pos = min(read(after), end)
            else:
                pos = after
        self._statement(begin, end)

    def _setting(self, count: int, after: int) -> int:
        return read_arguments(self.view, after, "m" * count)[1]

    def _header(self, title: str, after: int) -> int:
        """「输入」「输出」一类的说明，不编行号。"""
        spans, stop = read_arguments(self.view, after, "m")
        parts: list[Any] = [_strong(title)]
        self._append(parts, spans[0])
        self.writer.add(_Word(numbered=False), parts)
        return self._past_semicolon(stop)

    def _block(self, words: tuple[str, str, int], after: int) -> int:
        """带循环体的语句。"""
        spans, stop = read_arguments(self.view, after, "m" * (words[2] + 1))
        self._indented(words, spans)
        return self._past_semicolon(stop)

    def _either(self, after: int) -> int:
        spans, stop = read_arguments(self.view, after, "mmm")
        self._indented(("if", "then", 1), [spans[0], spans[1]])
        self._indented(("else", "", 0), [spans[2]])
        return self._past_semicolon(stop)

    def _indented(self, words: tuple[str, str, int], spans: list[Span | None]) -> None:
        """条件一行，循环体缩进一层。"""
        before, then, args = words
        self.writer.add(_Word(into=1), self._condition(before, then, spans[:args]))
        if len(spans) > args and (body := spans[args]):
            self.body(*body)
        self.writer.depth -= 1

    def _one_line(self, words: tuple[str, str, int], after: int) -> int:
        """循环体写在同一行的短句。"""
        before, then, args = words
        spans, stop = read_arguments(self.view, after, "m" * (args + 1))
        parts = self._condition(before, then, spans[:args])
        self._append(parts, spans[-1])
        self.writer.add(_Word(), parts)
        return self._past_semicolon(stop)

    def _repeat(self, after: int) -> int:
        spans, stop = read_arguments(self.view, after, "mm")
        self.writer.add(_Word(into=1), [_strong("repeat")])
        if spans[1]:
            self.body(*spans[1])
        self.writer.add(_Word(out=1), self._condition("until", "", spans[:1]))
        return self._past_semicolon(stop)

    def _condition(
        self, before: str, then: str, spans: Iterable[Span | None]
    ) -> list[Any]:
        """「for 条件 do」这样的一行。"""
        parts: list[Any] = [_strong(before)]
        for span in spans:
            self._append(parts, span)
        return [*parts, " ", _strong(then)] if then else parts

    def _append(self, parts: list[Any], span: Span | None) -> None:
        _extend(parts, self.texts.pair(*span) if span else None)

    def _past_semicolon(self, pos: int) -> int:
        at = ws_skip(self.view, pos)
        return at + 2 if self.view.startswith("\\;", at) else pos

    def _statement(self, start: int, end: int) -> None:
        """一条普通语句；注释排在行末。"""
        notes, holes = _comments(self.view, self.texts, start, end)
        parts = self._parts(start, end, holes)
        if parts or notes:
            self.writer.add(
                _Word(numbered=bool(parts)), parts, notes[0] if notes else None
            )
        for extra in notes[1:]:
            self.writer.add(_Word(numbered=False), [], extra)

    def _parts(self, start: int, end: int, holes: list[Span]) -> list[Any]:
        text = self.texts.pair(start, end, holes)
        if text is None:
            return []
        parts: list[Any] = []
        for part in text["en"]:
            word = _KEYWORDS.get(part["text"]) if _is_command(part) else None
            parts += [_strong(word), " "] if word else [part]
        return parts


#: 单独出现的关键词命令。
_KEYWORDS: Final[Mapping[str, str]] = {
    "\\Return": "return",
    "\\KwRet": "return",
    "\\KwTo": "to",
    "\\KwIn": "Input:",
    "\\KwOut": "Output:",
}


def _is_command(part: object) -> bool:
    return isinstance(part, dict) and part.get("type") == "tex"
