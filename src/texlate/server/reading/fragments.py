r"""LaTeX 文字 → 片段：逐个识别命令、公式与逐字内容。

输入须已展开自定义命令。没有收录的命令显示其参数内容，连参数也没有时保留命令名，
这样最坏情况是多显示一个词，不会丢正文。
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Final

from texlate.core.models import PH_RX
from texlate.latex.chars import read_cmd_name, ws_skip, ws_skip_arg
from texlate.server.reading.brackets import match_brace, match_bracket
from texlate.server.reading.commands import (
    ACCENTS,
    AMOUNTS,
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
from texlate.server.reading.environments import EnvSpec, read_arguments, spec_of
from texlate.server.reading.limits import check
from texlate.server.reading.mathrows import MATH_ENVS, NUMBERED, clean, display

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Mapping, Sequence

    from texlate.server.reading.naming import Label

type Inline = str | dict[str, Any]
type _Handler = Callable[[Cursor, str], Iterable[Inline]]

_CITE: Final = re.compile(
    r"(?:[Cc]ite\w*|[Pp]arencite|[Tt]extcite|[Aa]utocite|[Ss]martcite|supercite"
    r"|footcite|fullcite|shortcite\w*|onlinecite)$"
)
#: 引文命令的显示方式：``text`` 写出作者与年份，``author``、``year`` 只写其中一项，
#: 其余放在括号里（``paren``）。
_CITE_STYLES: Final = {
    **dict.fromkeys(("citet", "citealt", "textcite", "newcite"), "text"),
    **dict.fromkeys(("citeauthor", "citefullauthor"), "author"),
    **dict.fromkeys(("citeyear", "citeyearpar", "citedate"), "year"),
}
#: 逐字写法；占位符里的这类内容不能当作 LaTeX 解析。
LITERAL: Final = re.compile(
    r"\\(?:verb\*?|lstinline(?:\s*\[[^\]]*\])?"
    r"|mintinline(?:\s*\[[^\]]*\])?\s*\{[^{}]*\})(?![A-Za-z@])\s*(.)",
    re.DOTALL,
)
#: ``AMOUNTS`` 后面的长度：``=3pt plus 1pt``、``-2\\baselineskip``、``10000``。
_AMOUNT: Final = re.compile(
    r"\s*=?\s*[-+]?(?:(?:\d+\.?\d*|\.\d+)\s*"
    r"(?:(?:pt|em|ex|cm|mm|in|bp|pc|sp|mu|fil+)(?![A-Za-z])|\\[A-Za-z@]+)?|\\[A-Za-z@]+)"
    r"(?:\s*(?:plus|minus)\s*[-+]?[\d.]+\s*(?:pt|em|ex|cm|mm|in|bp|fil+))*"
)
_WIDTH: Final = re.compile(r"\s*(\d*\.?\d+)\s*(em|ex|pt|cm|mm|in)")
#: 间距达到这么宽才当作空格显示，约合半个字。
_WIDE: Final = {"em": 0.5, "ex": 1.0, "pt": 5.0, "cm": 0.2, "mm": 2.0, "in": 0.08}
#: 没有收录的命令里显然不是文字的参数：标签、文件名与长度。
_SETTING: Final = re.compile(
    r"\s*(?:[A-Za-z]{2,12}:[\w:.\-]+|[\w/.\-]+\.(?:pdf|png|jpe?g|eps|svg|tex|sty|fd|cfg)"
    r"|-?[\d.]+\s*(?:pt|em|ex|cm|mm|in|bp|\\[A-Za-z@]+))\s*"
)
_SPECIAL: Final = re.compile(r"[\\{}$%~\n\t`'\[-]")
#: 一句绘图命令里的分号，和可能藏着分号的花括号组。
_STATEMENT: Final = re.compile(r"[;{]")
_NODE: Final = re.compile(r"(?<![A-Za-z@])node(?![A-Za-z@])")
_FORMULA: Final = re.compile(
    rf"\\begin\s*\{{(?P<env>(?:{'|'.join(sorted(MATH_ENVS))})\*?)\}}(?P<body>.*?)"
    r"\\end\s*\{(?P=env)\}",
    re.DOTALL,
)


@dataclass(frozen=True, slots=True)
class Chunk:
    """混在原文里的一个译块，已经单独解析好。"""

    seq: int
    children: list[Inline]


@dataclass(frozen=True, slots=True)
class Known:
    r"""还原占位符、公式、引用与环境要用到的表。"""

    ph: Mapping[str, str] = field(default_factory=dict)
    labels: Mapping[str, Label] = field(default_factory=dict)
    #: 公式占位符 → 各行编号；列在这里的占位符保持原样，由 ``parse`` 直接生成公式块。
    equations: Mapping[str, Sequence[str]] = field(default_factory=dict)
    chunks: Mapping[str, Chunk] = field(default_factory=dict)
    environments: Mapping[str, EnvSpec] = field(default_factory=dict)
    #: 不带说明的 ``\cite`` 是否写成行文里的「某某 (2020)」。
    cites_in_text: bool = False


@dataclass(slots=True)
class Cursor:
    """解析位置。"""

    text: str
    known: Known = field(default_factory=Known)
    pos: int = 0
    #: 当前命令的反斜杠位置。
    start: int = 0

    def within(self, text: str) -> Cursor:
        """同一组表、另一段文字。"""
        return Cursor(text, self.known)


def parse(cur: Cursor, stop: str | None = None) -> list[Inline]:
    """读到 ``stop`` 或文本结束；字体切换把组内余下部分包成子片段。"""
    out: list[Inline] = []
    text = cur.text
    while match := _SPECIAL.search(text, cur.pos):
        check()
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
    if block and tex.strip():
        return (display("", tex, cur.known.labels),)
    inline = clean(tex, cur.known.labels)
    return ({"type": "math", "tex": inline},) if inline else ()


# -------------------------------------------------------------- 占位符与逐字内容


def _placeholder(cur: Cursor, key: str) -> Iterable[Inline]:
    """仍以占位符形式留在文字里的内容：公式块、网址与逐字内容。

    查不到的照样写出：或者论文里本来就这样写，或者是译文多出来的。
    """
    if chunk := cur.known.chunks.get(key):
        return ({"type": "chunk", "seq": chunk.seq, "children": chunk.children},)
    raw = cur.known.ph.get(key)
    if raw is None:
        return (key,)
    if key in cur.known.equations:
        return _equation(cur, raw.strip(), cur.known.equations[key])
    if key.startswith("[[URL"):
        group = raw.find("{")
        end = match_brace(raw, group, verbatim=True) if group >= 0 else None
        url = raw[group + 1 : end - 1].strip() if end else raw
        return ({"type": "link", "href": url, "children": [url]},) if url else ()
    return read_literal(raw, 0)[0] if raw else ()


def _equation(cur: Cursor, raw: str, numbers: Sequence[str]) -> Iterable[Inline]:
    begin = re.match(r"\\begin\s*\{([^{}]*)\}", raw)
    if begin is None:  # \[…\] 与 $$…$$，两端各两个字符
        return (display("", raw[2:-2], cur.known.labels),)
    body = raw[begin.end() : raw.rfind("\\end")]
    if begin[1] == "subequations":
        return _grouped(cur, body, list(numbers))
    return (display(begin[1], body, cur.known.labels, numbers),)


def _grouped(cur: Cursor, body: str, numbers: list[str]) -> Iterable[Inline]:
    """``subequations`` 只管编号：里面的公式各排各的，公式之间的文字照常显示。"""
    out: list[Inline] = []
    pos = 0
    for match in _FORMULA.finditer(body):
        own = numbers if match["env"] in NUMBERED else []
        block = display(match["env"], match["body"], cur.known.labels, own)
        del own[: len(block["rows"])]
        out += (*_inside(cur, body[pos : match.start()]), block)
        pos = match.end()
    return [*out, *_inside(cur, body[pos:])]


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
    return (SPACES[name],)


def _wide_space(cur: Cursor, _name: str) -> Iterable[Inline]:
    r"""``\hspace{1em}``：够宽的留出一个空格的位置，其余只是微调。"""
    _skip_star(cur)
    size = _WIDTH.match("".join(_arguments(cur, 1)))
    wide = size is not None and float(size[1]) >= _WIDE[size[2]]
    return (SPACES["quad"],) if wide else ()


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
    begin = cur.pos
    for kind in SILENT[name]:
        if kind == "o":
            _optional(cur)
        else:
            _arguments(cur, 1, bare=False)
    if cur.pos == begin and name.isalpha():
        _skip_blank(cur)
    return ()


def _amount(cur: Cursor, _name: str) -> Iterable[Inline]:
    if match := _AMOUNT.match(cur.text, cur.pos):
        cur.pos = match.end()
    return ()


def _computed_name(cur: Cursor, _name: str) -> Iterable[Inline]:
    r"""``\csname…\endcsname`` 拼出的命令名没法照字面显示。"""
    end = cur.text.find("\\endcsname", cur.pos)
    cur.pos = end if end >= 0 else cur.pos
    return ()


def _styled(cur: Cursor, name: str) -> Iterable[Inline]:
    return [
        {"type": STYLES[name], "children": _inside(cur, tex)}
        for tex in _arguments(cur, 1)
    ]


def _last_argument(cur: Cursor, name: str) -> Iterable[Inline]:
    args = _arguments(cur, LAST_ARGUMENT[name])
    # 参数不全时，后面那组括号里另有表格等内容，由外层接着读
    return _inside(cur, args[-1]) if len(args) == LAST_ARGUMENT[name] else ()


def _first_argument(cur: Cursor, _name: str) -> Iterable[Inline]:
    args = _arguments(cur, 2)
    return _inside(cur, args[0]) if args else ()


def _citation(cur: Cursor, name: str) -> Iterable[Inline]:
    _skip_star(cur)
    notes = [note for note in (_optional(cur), _optional(cur)) if note is not None]
    keys = _keys(_arguments(cur, 1, bare=False))
    if not keys or name.lower() == "nocite":
        return ()
    style = _CITE_STYLES.get(name.lower(), "paren")
    if name == "cite" and cur.known.cites_in_text and not notes:
        style = "text"
    node: dict[str, Any] = {"type": "cite", "style": style, "keys": keys}
    for side, note in zip(("after", "before"), reversed(notes), strict=False):
        if note.strip():
            node[side] = _inside(cur, note)
    return ("(", node, ")") if name.endswith("yearpar") else (node,)


def _cite_text(cur: Cursor, _name: str) -> Iterable[Inline]:
    r"""``\citetext{另见 \citealp{…}}``：括号里自由书写的引文。"""
    _skip_star(cur)
    return [
        part for tex in _arguments(cur, 1) for part in ("(", *_inside(cur, tex), ")")
    ]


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
    return [part for tex in _arguments(cur, 1) for part in _math(cur, tex, block=False)]


def _ding(cur: Cursor, _name: str) -> Iterable[Inline]:
    code = "".join(_arguments(cur, 1))
    known = re.fullmatch(r"\d{1,3}", code)
    return (DINGS.get(int(code), "•") if known else "•",)


def _environment(cur: Cursor, name: str) -> Iterable[Inline]:
    """公式环境整段取走，绘图环境整段略去，其余环境只显示内容。"""
    env = "".join(_arguments(cur, 1)).strip()
    if name == "end":
        return (" ",)
    close = f"\\end{{{env}}}"
    end = cur.text.find(close, cur.pos)
    base = env.rstrip("*")
    if end < 0 or (base not in MATH_ENVS and env not in DRAWING_ENVS):
        spec = spec_of(env, cur.known.environments)
        _, cur.pos = read_arguments(cur.text, cur.pos, spec.signature)
        return (" ",)
    body = cur.text[cur.pos : end]
    cur.pos = end + len(close)
    if env in DRAWING_ENVS:
        return ()
    if base == "math":
        return _math(cur, body, block=False)
    return (display(env, body, cur.known.labels),)


def _drawing(cur: Cursor, name: str) -> Iterable[Inline]:
    r"""越过一句行内绘图：到分号为止，或整个花括号组。

    给数字加底色、给编号画圈多半写成 ``\tikz`` 的结点，里面的字照常显示。
    """
    _optional(cur)
    start = ws_skip(cur.text, cur.pos)
    cur.pos = match_brace(cur.text, start) or _statement_end(cur.text, start)
    nodes = _node_texts(cur.text[start : cur.pos]) if name == "tikz" else ()
    return [part for tex in nodes for part in _inside(cur, tex)]


def _statement_end(text: str, pos: int) -> int:
    """一句绘图命令到哪里为止；花括号里的分号不算。"""
    while match := _STATEMENT.search(text, pos):
        if match[0] == ";":
            return match.end()
        pos = match_brace(text, match.start()) or match.end()
    return len(text)


def _node_texts(tex: str) -> Iterable[str]:
    """各个结点里的字；它前面可以有选项、名字和位置。"""
    pos = 0
    while match := _NODE.search(tex, pos):
        pos = match.end()
        while tex[pos : pos + 1] not in {"{", ";", ""}:
            pos = match_bracket(tex, pos) or pos + 1
        if end := match_brace(tex, pos):
            yield tex[pos + 1 : end - 1]
            pos = end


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
        shown = (tex for tex in args if tex.strip() and not _SETTING.fullmatch(tex))
        return [part for tex in shown for part in _inside(cur, tex)]
    if not name.isalpha():
        return ()
    _skip_blank(cur)
    return ({"type": "tex", "text": f"\\{name}"},)


_HANDLERS: Final[Mapping[str, _Handler]] = {
    **dict.fromkeys(SYMBOLS, _shown_symbol),
    **dict.fromkeys(ACCENTS, _accent),
    **dict.fromkeys(SPACES, _space),
    **dict.fromkeys(SILENT, _silent),
    **dict.fromkeys(AMOUNTS, _amount),
    **dict.fromkeys(("csname", "ifcsname"), _computed_name),
    "hspace": _wide_space,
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
    "citetext": _cite_text,
    "hyperref": _label_link,
    "ensuremath": _ensure_math,
    "ding": _ding,
    "texorpdfstring": _first_argument,
}


def understands(name: str) -> bool:
    """解析器自己认识这条命令，不需要、也不该换成论文宏包里的定义。"""
    return name in _HANDLERS or name in SWITCHES or is_citation(name)


def is_citation(name: str) -> bool:
    """是不是引文命令。"""
    return _CITE.match(name) is not None
