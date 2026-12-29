r"""LaTeX 文字 → 片段：逐个识别命令、公式与逐字内容。

输入须已展开自定义命令。没有收录的命令显示其参数内容，连参数也没有时保留命令名，
这样最坏情况是多显示一个词，不会丢正文。
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Final

from texlate.core.nets import PH_RX
from texlate.latex.chars import (
    match_brace,
    match_bracket,
    read_cmd_name,
    ws_skip,
    ws_skip_arg,
)
from texlate.server.reading.commands import (
    ACCENTS,
    DINGS,
    DRAWING_ENVS,
    DRAWS,
    LAST_ARGUMENT,
    REFERENCES,
    SILENT,
    SPACES,
    STYLES,
    SWITCHES,
    SYMBOLS,
)
from texlate.server.reading.mathrows import MATH_ENVS, display

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Mapping, Sequence

    from texlate.server.reading.naming import Label

type Inline = str | dict[str, Any]
type _Handler = Callable[[Cursor, str], Iterable[Inline]]

_CITE: Final = re.compile(
    r"(?:[Cc]ite\w*|[Pp]arencite|[Tt]extcite|[Aa]utocite|[Ss]martcite|supercite"
    r"|footcite|fullcite|shortcite\w*|onlinecite)$"
)
#: 逐字写法；占位符里的这类内容不能当作 LaTeX 解析。
LITERAL: Final = re.compile(
    r"\\(?:verb\*?|lstinline(?:\s*\[[^\]]*\])?"
    r"|mintinline(?:\s*\[[^\]]*\])?\s*\{[^{}]*\})(?![A-Za-z@])\s*(.)",
    re.DOTALL,
)
_SPECIAL: Final = re.compile(r"[\\{}$%~\n\t`'\[-]")


@dataclass(slots=True)
class Cursor:
    """解析位置，以及还原占位符和公式要用到的表。"""

    text: str
    ph: Mapping[str, str] = field(default_factory=dict)
    labels: Mapping[str, Label] = field(default_factory=dict)
    #: 公式占位符 → 各行编号；列在这里的占位符保持原样，由 ``parse`` 直接生成公式块。
    equations: Mapping[str, Sequence[str]] = field(default_factory=dict)
    pos: int = 0
    #: 当前命令的反斜杠位置。
    start: int = 0

    def within(self, text: str) -> Cursor:
        """同一组表、另一段文字。"""
        return Cursor(text, self.ph, self.labels, self.equations)


def parse(cur: Cursor, stop: str | None = None) -> list[Inline]:
    """读到 ``stop`` 或文本结束；字体切换把组内余下部分包成子片段。"""
    out: list[Inline] = []
    text = cur.text
    while match := _SPECIAL.search(text, cur.pos):
        if match.start() > cur.pos:
            out.append(text[cur.pos : match.start()])
        cur.pos = match.start()
        char = match[0]
        if char == stop:
            cur.pos += 1
            return out
        if char != "\\":
            out.extend(_character(cur, char))
            continue
        name, end = read_cmd_name(text, cur.pos)
        cur.start, cur.pos = cur.pos, end
        if name in SWITCHES:
            cur.pos = ws_skip(text, end)
            if children := parse(cur, stop):
                out.append({"type": SWITCHES[name], "children": children})
            return out
        handler = _HANDLERS.get(name) or (_citation if _CITE.match(name) else _unknown)
        out.extend(handler(cur, name))
    out.append(text[cur.pos :])
    cur.pos = len(text)
    return out


def _inside(cur: Cursor, tex: str) -> list[Inline]:
    return parse(cur.within(tex))


# -------------------------------------------------------------- 单个字符


#: 单独显示为另一个字符的写法；落单的右花括号不显示。
_PLAIN_CHARACTERS: Final = {"~": "\u00a0", "}": "", "\n": " ", "\t": " "}
#: 连写一个、两个、三个时显示的字符。
_LIGATURES: Final = {"`": "‘“", "'": "’”", "-": "-–—"}


def _character(cur: Cursor, char: str) -> Iterable[Inline]:
    """处理一个有特殊含义的字符。"""
    text, at = cur.text, cur.pos
    cur.pos += 1
    if char == "{":
        return parse(cur, "}")
    if char == "$":
        return _dollar(cur, at)
    if char == "%":
        end = text.find("\n", at)
        cur.pos = len(text) if end < 0 else ws_skip(text, end)
        return ()
    if char == "[":
        return _bracket(cur, at)
    return (_ligature(cur, char, at),)


def _bracket(cur: Cursor, at: int) -> Iterable[Inline]:
    match = PH_RX.match(cur.text, at)
    if match is None:
        return ("[",)
    cur.pos = match.end()
    return _placeholder(cur, match[0])


def _ligature(cur: Cursor, char: str, at: int) -> str:
    """成对的引号与连字符，以及空白和不断行空格。"""
    forms = _LIGATURES.get(char)
    if forms is None:
        return _PLAIN_CHARACTERS[char]
    width = 1
    while width < len(forms) and cur.text.startswith(char * (width + 1), at):
        width += 1
    cur.pos = at + width
    return forms[width - 1]


def _dollar(cur: Cursor, at: int) -> Iterable[Inline]:
    text = cur.text
    fence = "$$" if text.startswith("$$", at) else "$"
    pos, depth = at + len(fence), 0
    while pos < len(text) and (text[pos] != "$" or depth > 0):
        if text[pos] == "\\":
            pos += 1
        else:
            depth += (text[pos] == "{") - (text[pos] == "}")
        pos += 1
    if pos >= len(text):  # 没有配对的美元号按文字显示
        cur.pos = at + len(fence)
        return (fence,)
    cur.pos = pos + len(fence)
    return _math(cur, text[at + len(fence) : pos], block=fence == "$$")


def _math(cur: Cursor, tex: str, *, block: bool) -> Iterable[Inline]:
    if not tex.strip():
        return ()
    if block:
        return (display("", tex, cur.labels),)
    return ({"type": "math", "tex": tex.strip()},)


# -------------------------------------------------------------- 占位符与逐字内容


def _placeholder(cur: Cursor, key: str) -> Iterable[Inline]:
    """仍以占位符形式留在文字里的内容：公式块、网址与逐字内容。"""
    raw = cur.ph.get(key, "")
    if key in cur.equations:
        return _equation(cur, raw.strip(), cur.equations[key])
    if key.startswith("[[URL"):
        group = raw.find("{")
        end = match_brace(raw, group, verbatim=True) if group >= 0 else None
        url = raw[group + 1 : end - 1].strip() if end else raw
        return ({"type": "link", "href": url, "children": [url]},) if url else ()
    return read_literal(raw, 0)[0] if raw else ()


def _equation(cur: Cursor, raw: str, numbers: Sequence[str]) -> Iterable[Inline]:
    begin = re.match(r"\\begin\s*\{([^{}]*)\}", raw)
    if begin is None:  # \[…\] 与 $$…$$，两端各两个字符
        return (display("", raw[2:-2], cur.labels),)
    body = raw[begin.end() : raw.rfind("\\end")]
    return (display(begin[1], body, cur.labels, numbers),)


def read_literal(text: str, at: int) -> tuple[tuple[Inline, ...], int]:
    r"""读取 ``\verb|…|`` 一类写法，返回（片段，结束位置）；没有收尾符时读到末尾。"""
    match = LITERAL.match(text, at)
    if match is None:
        return (text[at:],), len(text)
    close = text.find("}" if match[1] == "{" else match[1], match.end())
    if close < 0:
        close = len(text)
    return ({"type": "code", "children": [text[match.end() : close]]},), close + 1


# -------------------------------------------------------------- 参数


def _arguments(cur: Cursor, count: int, *, bare: bool = True) -> list[str]:
    r"""读取至多 ``count`` 个必选参数，跳过夹在前面的方括号可选参数。

    ``bare`` 允许 ``\'e`` 这样不带花括号的单个记号作参数。
    """
    text, out, pos = cur.text, [], cur.pos
    while len(out) < count:
        at = ws_skip_arg(text, pos)
        while text[at : at + 1] == "[" and not PH_RX.match(text, at):
            close = match_bracket(text, at)
            if close is None:
                break
            at = ws_skip_arg(text, close)
        if text[at : at + 1] == "{":
            close = match_brace(text, at)
            if close is None:
                break
            out.append(text[at + 1 : close - 1])
            pos = close
        elif bare and at < len(text):
            pos = read_cmd_name(text, at)[1] if text[at] == "\\" else at + 1
            out.append(text[at:pos])
        else:
            break
    cur.pos = pos
    return out


def _optional(cur: Cursor) -> str | None:
    at = ws_skip_arg(cur.text, cur.pos)
    if cur.text[at : at + 1] != "[" or PH_RX.match(cur.text, at):
        return None
    end = match_bracket(cur.text, at)
    if end is None:
        return None
    cur.pos = end
    return cur.text[at + 1 : end - 1]


def _skip_star(cur: Cursor) -> None:
    cur.pos += cur.text.startswith("*", cur.pos)


def _skip_blank(cur: Cursor) -> None:
    """命令名后的空白与空组 ``{}`` 都不显示；空行仍分段。"""
    if cur.text.startswith("{}", cur.pos):
        cur.pos += 2
    elif not cur.text.startswith("\n\n", cur.pos):
        cur.pos = ws_skip(cur.text, cur.pos)


# -------------------------------------------------------------- 命令


def _fenced(cur: Cursor, name: str) -> Iterable[Inline]:
    start = cur.pos
    close = cur.text.find("\\)" if name == "(" else "\\]", start)
    if close < 0:
        return ()
    cur.pos = close + 2
    return _math(cur, cur.text[start:close], block=name == "[")


def _literal(cur: Cursor, _name: str) -> Iterable[Inline]:
    out, cur.pos = read_literal(cur.text, cur.start)
    return out


def _space(cur: Cursor, name: str) -> Iterable[Inline]:
    if name.isalpha():
        cur.pos = ws_skip(cur.text, cur.pos)
    return (" ",)


def _line_break(cur: Cursor, _name: str) -> Iterable[Inline]:
    _skip_star(cur)
    _optional(cur)
    return ({"type": "break"},)


def _shown_symbol(cur: Cursor, name: str) -> Iterable[Inline]:
    if name.isalpha():
        _skip_blank(cur)
    return (SYMBOLS[name],)


def _accent(cur: Cursor, name: str) -> Iterable[Inline]:
    base = "".join(_arguments(cur, 1)).strip()
    base = {"\\i": "i", "\\j": "j"}.get(base, base)
    if not base:
        return ({"'": "´"}.get(name, name if name in "`^~" else ""),)
    return (unicodedata.normalize("NFC", base[0] + ACCENTS[name]) + base[1:],)


def _silent(cur: Cursor, name: str) -> Iterable[Inline]:
    _skip_star(cur)
    if SILENT[name]:
        _arguments(cur, SILENT[name], bare=False)
    elif name.isalpha():
        _skip_blank(cur)
    return ()


def _styled(cur: Cursor, name: str) -> Iterable[Inline]:
    return [
        {"type": STYLES[name], "children": _inside(cur, tex)}
        for tex in _arguments(cur, 1)
    ]


def _last_argument(cur: Cursor, name: str) -> Iterable[Inline]:
    args = _arguments(cur, LAST_ARGUMENT[name])
    return _inside(cur, args[-1]) if args else ()


def _first_argument(cur: Cursor, _name: str) -> Iterable[Inline]:
    args = _arguments(cur, 2)
    return _inside(cur, args[0]) if args else ()


def _citation(cur: Cursor, name: str) -> Iterable[Inline]:
    _skip_star(cur)
    notes = [note for note in (_optional(cur), _optional(cur)) if note is not None]
    keys = _keys(_arguments(cur, 1, bare=False))
    if not keys or name.lower() == "nocite":
        return ()
    node: dict[str, Any] = {"type": "cite", "style": name.lower(), "keys": keys}
    for side, note in zip(("after", "before"), reversed(notes), strict=False):
        if note.strip():
            node[side] = _inside(cur, note)
    return (node,)


def _keys(args: list[str]) -> list[str]:
    return [key.strip() for key in ",".join(args).split(",") if key.strip()]


def _reference(cur: Cursor, name: str) -> Iterable[Inline]:
    _skip_star(cur)
    labels = _keys(_arguments(cur, 1, bare=False))
    return ({"type": "ref", "style": name.lower(), "labels": labels},)


def _label_link(cur: Cursor, _name: str) -> Iterable[Inline]:
    label = _optional(cur) or ""
    children = [part for tex in _arguments(cur, 1) for part in _inside(cur, tex)]
    node = {"type": "ref", "style": "link", "labels": [label], "children": children}
    return (node,)


def _link(cur: Cursor, name: str) -> Iterable[Inline]:
    args = _arguments(cur, 2 if name == "href" else 1)
    if not args:
        return ()
    href = args[0].replace("\\", "").strip()
    shown = _inside(cur, args[1]) if len(args) > 1 else [href]
    return ({"type": "link", "href": href, "children": shown},)


def _note(cur: Cursor, _name: str) -> Iterable[Inline]:
    return [{"type": "note", "children": _inside(cur, t)} for t in _arguments(cur, 1)]


def _ensure_math(cur: Cursor, _name: str) -> Iterable[Inline]:
    return [{"type": "math", "tex": tex.strip()} for tex in _arguments(cur, 1)]


def _ding(cur: Cursor, _name: str) -> Iterable[Inline]:
    code = "".join(_arguments(cur, 1))
    return (DINGS.get(int(code), "•") if code.isdigit() else "•",)


def _environment(cur: Cursor, name: str) -> Iterable[Inline]:
    """公式环境整段取走，绘图环境整段略去，其余环境只显示内容。"""
    env = "".join(_arguments(cur, 1)).strip()
    if name == "end":
        return (" ",)
    close = f"\\end{{{env}}}"
    end = cur.text.find(close, cur.pos)
    base = env.rstrip("*")
    if end < 0 or (base not in MATH_ENVS and env not in DRAWING_ENVS):
        return (" ",)
    body = cur.text[cur.pos : end]
    cur.pos = end + len(close)
    if env in DRAWING_ENVS:
        return ()
    if base == "math":
        return _math(cur, body, block=False)
    return (display(env, body, cur.labels),)


def _drawing(cur: Cursor, _name: str) -> Iterable[Inline]:
    """越过一句行内绘图：到分号为止，或整个花括号组。"""
    _optional(cur)
    at = ws_skip(cur.text, cur.pos)
    group = match_brace(cur.text, at) if cur.text[at : at + 1] == "{" else None
    end = cur.text.find(";", at)
    cur.pos = group or (end + 1 if end >= 0 else len(cur.text))
    return ()


def _unknown(cur: Cursor, name: str) -> Iterable[Inline]:
    """没有收录的命令：依次显示紧跟其后的参数；没有参数时保留命令名。"""
    _skip_star(cur)
    args: list[str] = []
    while cur.text[cur.pos : cur.pos + 1] in {"{", "["}:
        found = _arguments(cur, 1, bare=False)
        if not found:
            break
        args += found
    if args:
        return [part for tex in args if tex.strip() for part in _inside(cur, tex)]
    if not name.isalpha():
        return ()
    _skip_blank(cur)
    return ({"type": "tex", "text": f"\\{name}"},)


_HANDLERS: Final[Mapping[str, _Handler]] = {
    **dict.fromkeys(SYMBOLS, _shown_symbol),
    **dict.fromkeys(ACCENTS, _accent),
    **dict.fromkeys(SPACES, _space),
    **dict.fromkeys(SILENT, _silent),
    **dict.fromkeys(STYLES, _styled),
    **dict.fromkeys(LAST_ARGUMENT, _last_argument),
    **dict.fromkeys(REFERENCES, _reference),
    **dict.fromkeys(DRAWS, _drawing),
    **dict.fromkeys(("(", "["), _fenced),
    **dict.fromkeys(("\\", "newline", "linebreak"), _line_break),
    **dict.fromkeys(("verb", "lstinline", "mintinline"), _literal),
    **dict.fromkeys(("href", "url", "nolinkurl", "path"), _link),
    **dict.fromkeys(("footnote", "thanks", "footnotetext"), _note),
    **dict.fromkeys(("begin", "end"), _environment),
    "hyperref": _label_link,
    "ensuremath": _ensure_math,
    "ding": _ding,
    "texorpdfstring": _first_argument,
}
