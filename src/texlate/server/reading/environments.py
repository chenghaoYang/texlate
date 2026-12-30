r"""环境的用途与参数：``\begin{…}`` 后面跟着哪些参数，整段内容该按什么排。

论文常把标准环境换个名字用（``myitemize``、``promptbox``）。这里读出这些定义，得到
它们里面真正套着的环境和方框标题的写法。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from functools import partial
from typing import TYPE_CHECKING, Final

from texlate.core.texscan import VERBATIM_ENVS
from texlate.latex.chars import ws_skip
from texlate.server.reading.brackets import match_brace, match_bracket
from texlate.server.reading.macros import argument_count

if TYPE_CHECKING:
    from collections.abc import Mapping

type Span = tuple[int, int]

LISTS: Final = {
    **dict.fromkeys(
        ("itemize", "compactitem", "asparaitem", "inparaitem", "IEEEitemize"), "bullet"
    ),
    **dict.fromkeys(
        ("enumerate", "compactenum", "asparaenum", "inparaenum", "IEEEenumerate"),
        "ordered",
    ),
    **dict.fromkeys(
        ("description", "compactdesc", "basedescript", "tablenotes", "IEEEdescription"),
        "described",
    ),
}
QUOTES: Final = frozenset({"quote", "quotation", "displayquote", "verse"})
BOXES: Final = frozenset(
    """
    tcolorbox mdframed framed shaded snugshade leftbar boxedminipage Sbox oframed
    """.split()  # noqa: SIM905 -- 词表字面量
)
TABULARS: Final = frozenset(
    """
    tabular tabularx tabulary longtable supertabular xtabular xltabular tblr
    longtblr talltblr NiceTabular NiceTabularX tabu longtabu
    """.split()  # noqa: SIM905 -- 词表字面量
)
#: 逐行写伪代码的环境；外面的 ``algorithm`` 只管题注与编号。
PSEUDOCODE: Final = frozenset({"algorithmic", "algpseudocode"})
CODE: Final = frozenset(
    {name.rstrip("*") for name in VERBATIM_ENVS if not name.startswith("filecontents")}
    | {"tcblisting", "alltt", "spverbatim"}
)
KEYWORDS: Final = frozenset({"IEEEkeywords", "keywords", "keyword", "CCSXML"})
#: 环境名（不含星号）→ 参数形式：``o`` 是方括号可选参数，``m`` 是花括号参数，``l`` 是
#: 必须写在同一行的可选参数——代码常以方括号开头，换了行就是内容。
_SIGNATURES: Final[Mapping[str, str]] = {
    **dict.fromkeys(LISTS, "o"),
    **dict.fromkeys(BOXES, "o"),
    **dict.fromkeys(CODE, "l"),
    **dict.fromkeys(
        """
        figure table algorithm algorithm2e algorithmic proof tikzpicture axis
        sidewaysfigure sidewaystable teaserfigure SCfigure SCtable threeparttable
        displayquote floatrow
        """.split(),  # noqa: SIM905 -- 词表字面量
        "o",
    ),
    **dict.fromkeys(("tabular", "longtable", "array", "supertabular"), "om"),
    **dict.fromkeys(("tabu", "longtabu", "xtabular"), "om"),
    **dict.fromkeys(("tblr", "longtblr", "talltblr", "minted"), "om"),
    "verbatim": "",
    **dict.fromkeys(("subfigure", "subtable", "subcaptionblock"), "oom"),
    **dict.fromkeys(("tabularx", "tabulary"), "mom"),
    "xltabular": "omom",
    **dict.fromkeys(("wrapfigure", "wraptable"), "omom"),
    **dict.fromkeys(
        ("adjustbox", "spacing", "thebibliography", "mdblock", "adjustwidth*"), "m"
    ),
    "NiceTabular": "omo",
    "NiceTabularX": "momo",
    "minipage": "ooom",
    "boxedminipage": "om",
    "multicols": "mo",
    "adjustwidth": "mm",
    "restatable": "ommo",
    "addmargin": "om",
    "tcblisting": "m",
}
#: ``tabular*`` 比不带星号的多一个宽度参数，不能去掉星号再查表。
_STARRED: Final = {"tabular*": "mom", "minipage*": "ooom"}

_DEFINE: Final = re.compile(
    r"\\(?P<cmd>(?:re)?newenvironment|(?:New|Renew|Provide|Declare)DocumentEnvironment"
    r"|(?:re)?newtcolorbox|(?:re)?newtcblisting|newtcbtheorem|newmdenv"
    r"|lstnewenvironment|newlist)\*?(?![A-Za-z@])"
)
_INNER: Final = re.compile(r"\\begin\s*\{([^{}]+)\}|\\(list|trivlist|itemize|quote)\b")
_BEGIN: Final = re.compile(r"\\begin\s*\{([^{}]*)\}")
_TITLE: Final = re.compile(r"(?:^|[,\[])\s*(?:frame)?title\s*=\s*")
_STEP: Final = re.compile(
    r"\\(?:ref)?stepcounter\s*\{(?P<name>[^{}]*)\}"
    r"|\\addtocounter\s*\{(?P<added>[^{}]*)\}\s*\{1\}"
)
#: 方框用哪个计数器：指定的、另一种方框的，或者自动建的，那一个与方框同名。
_USED: Final = re.compile(
    r"\b(?:auto counter|use counter(?: from|\*)?\s*=\s*([^,\]]+))"
)
#: ``\newtcbtheorem`` 的必选参数个数。
_BOX_GROUPS: Final = 4
#: ``\newenvironment`` 一族最多两个方括号：参数个数与首个参数的缺省值。
_MAX_OPTIONS: Final = 2


@dataclass(frozen=True, slots=True)
class EnvSpec:
    """一个环境的写法；``#1`` 指它的第一个参数。"""

    signature: str = ""
    #: 里面套着的标准环境；标准环境自己为空。
    base: str = ""
    #: 方框或证明的标题。
    title: str = ""
    #: 每用一次就加一的计数器。
    counter: str = ""
    #: 定义写在内容前面的文字。
    lead: str = ""
    #: 第一个参数的缺省值。
    default: str = ""
    #: 标签的开头，后面接着写在第三个参数里的名字。
    prefix: str = ""


def spec_of(name: str, custom: Mapping[str, EnvSpec] | None = None) -> EnvSpec:
    r"""环境的写法；没见过的环境当作没有参数。

    期刊样式改写 ``table`` 一类标准环境时不声明参数，``[!ht]`` 交给里面的
    ``\@float`` 去读，所以仍按标准的参数形式算。
    """
    standard = _STARRED.get(name) or _SIGNATURES.get(name.rstrip("*"), "")
    found = custom.get(name) if custom else None
    if found is None:
        return EnvSpec(standard)
    return found if found.signature else replace(found, signature=standard)


def read_arguments(
    text: str, pos: int, signature: str
) -> tuple[list[Span | None], int]:
    """按参数形式读取 ``pos`` 处的参数，返回（各参数内容的区间，参数之后的位置）。

    缺了的参数为 ``None``；花括号参数缺失时就此停止。
    """
    spans: list[Span | None] = []
    for kind in signature:
        at = ws_skip(text, pos)
        opening, match = ("{", match_brace) if kind == "m" else ("[", match_bracket)
        here = text[at : at + 1] == opening and (
            kind != "l" or "\n" not in text[pos:at]
        )
        end = match(text, at) if here else None
        spans.append((at + 1, end - 1) if end else None)
        if end is None and kind == "m":
            break
        pos = end or pos
    spans += [None] * (len(signature) - len(spans))
    return spans, pos


def option_value(text: str, span: Span, key: str) -> Span | None:
    """``[…, key={内容}, …]`` 里某一项取值的区间，花括号不算在内。"""
    match = re.search(rf"(?:^|,)\s*{key}\s*=\s*", text[slice(*span)])
    return _value(text, span[0] + match.end(), span[1]) if match else None


def _value(text: str, pos: int, stop: int) -> Span:
    if text[pos : pos + 1] == "{" and (end := match_brace(text, pos)):
        return pos + 1, end - 1
    depth = 0
    for at in range(pos, stop):
        depth += (text[at] in "{[") - (text[at] in "}]")
        if text[at] == "," and depth == 0:
            return pos, at
    return pos, stop


# -------------------------------------------------------------- 论文自己的定义


def read_environments(view: str) -> dict[str, EnvSpec]:
    """读取论文自己定义的环境；``view`` 须已去掉注释。"""
    out: dict[str, EnvSpec] = {}
    for match in _DEFINE.finditer(view):
        found = _READERS.get(match["cmd"].removeprefix("re"), _document)(
            view, match.end()
        )
        if found:
            out[found[0]] = found[1]
    return out


type _Found = tuple[str, EnvSpec] | None


def _group(view: str, pos: int) -> tuple[str, int] | None:
    pos = ws_skip(view, pos)
    end = match_brace(view, pos) if view[pos : pos + 1] == "{" else None
    return (view[pos + 1 : end - 1], end) if end else None


def _options(view: str, pos: int, limit: int = _MAX_OPTIONS) -> tuple[list[str], int]:
    """连续的方括号参数，至多 ``limit`` 个。"""
    out: list[str] = []
    while len(out) < limit and view[(at := ws_skip(view, pos)) : at + 1] == "[":
        end = match_bracket(view, at)
        if end is None:
            break
        out.append(view[at + 1 : end - 1])
        pos = end
    return out, pos


def _signature(options: list[str]) -> str:
    """``[2][缺省值]`` → ``om``。"""
    count = argument_count(options)
    optional = len(options) > 1 and count > 0
    return "o" * optional + "m" * (count - optional)


def _wrapped(begin: str) -> str:
    """定义的开头部分真正套着的环境；排在最里面的最能说明用途。"""
    names = [name or command for name, command in _INNER.findall(begin)]
    known = [n for n in names if kind_of(n) or n == "list"]
    if not known:
        return ""
    return "quote" if known[-1] in {"list", "trivlist"} else known[-1]


def _classic(view: str, pos: int) -> _Found:
    r"""``\newenvironment{名字}[个数][缺省值]{开头}{结尾}``。"""
    name = _group(view, pos)
    if name is None:
        return None
    options, pos = _options(view, name[1])
    spec = _around(_signature(options), _group(view, pos))
    return name[0].strip(), replace(spec, default="".join(options[1:]))


def _around(signature: str, begin: tuple[str, int] | None) -> EnvSpec:
    """由定义的开头部分得到套着的环境、标题，以及写在内容前面的文字。"""
    if begin is None:
        return EnvSpec(signature)
    text, end = begin[0], 0
    base = _wrapped(text)
    title = _title(text) if base in BOXES else ""
    for match in _BEGIN.finditer(text):
        spans, end = read_arguments(text, match.end(), spec_of(match[1]).signature)
        if base == match[1] == "proof" and spans[0]:
            title = text[slice(*spans[0])]
    return EnvSpec(signature, base, title, _stepped(text), text[end:].strip())


def _stepped(begin: str) -> str:
    """定义的开头部分给哪个计数器加一。"""
    match = _STEP.search(begin)
    return match["name"] or match["added"] if match else ""


def _title(options: str) -> str:
    """方框选项里 ``title=`` 的取值。"""
    match = _TITLE.search(options)
    if match is None:
        return ""
    return options[slice(*_value(options, match.end(), len(options)))].strip()


def _document(view: str, pos: int) -> _Found:
    r"""``\NewDocumentEnvironment{名字}{参数形式}{开头}{结尾}``。"""
    name = _group(view, pos)
    spec = _group(view, name[1]) if name else None
    begin = _group(view, spec[1]) if spec else None
    if name is None or spec is None:
        return None
    signature = re.sub(r"\{[^{}]*\}|\s", "", spec[0]).replace("O", "o")
    return name[0].strip(), _around(re.sub(r"[^om]", "", signature), begin)


def _colored_box(view: str, pos: int, base: str = "tcolorbox") -> _Found:
    r"""``\newtcolorbox[计数器设置]{名字}[个数][缺省值]{选项}``，装代码的也是这种写法。"""
    counting, pos = _options(view, pos, 1)
    name = _group(view, pos)
    if name is None:
        return None
    options, pos = _options(view, name[1])
    settings, _ = _group(view, pos) or ("", pos)
    used = _USED.search("".join(counting))
    counter = (used[1] or name[0]).strip() if used else _stepped(settings)
    spec = EnvSpec(_signature(options), base, _title(settings), counter)
    return name[0].strip(), replace(spec, default="".join(options[1:]))


def _listing(view: str, pos: int) -> _Found:
    r"""``\lstnewenvironment{名字}[个数][缺省值]{开头}{结尾}``。"""
    name = _group(view, pos)
    if name is None:
        return None
    options, _ = _options(view, name[1])
    return name[0].strip(), EnvSpec(_signature(options), "lstlisting")


def _framed(view: str, pos: int) -> _Found:
    r"""``\newmdenv[选项]{名字}``。"""
    options, pos = _options(view, pos, 1)
    name = _group(view, pos)
    if name is None:
        return None
    title = _title(options[0]) if options else ""
    return name[0].strip(), EnvSpec("o", "mdframed", title)


def _numbered_box(view: str, pos: int) -> _Found:
    r"""``\newtcbtheorem[…]{名字}{叫法}{选项}{前缀}``；使用时写标题和标签两个参数。"""
    _, pos = _options(view, pos, 1)
    groups: list[str] = []
    while len(groups) < _BOX_GROUPS and (found := _group(view, pos)):
        groups.append(found[0].strip())
        pos = found[1]
    if len(groups) < _BOX_GROUPS:
        return None
    return groups[0], EnvSpec("omm", "tcolorbox", "#2", prefix=f"{groups[-1]}:")


def _list(view: str, pos: int) -> _Found:
    r"""``\newlist{名字}{itemize|enumerate|description}{层数}``。"""
    name = _group(view, pos)
    base = _group(view, name[1]) if name else None
    if name is None or base is None:
        return None
    return name[0].strip(), EnvSpec("o", base[0].strip().rstrip("*"))


_READERS: Final = {
    "newenvironment": _classic,
    "newtcolorbox": _colored_box,
    "newtcblisting": partial(_colored_box, base="tcblisting"),
    "lstnewenvironment": _listing,
    "newmdenv": _framed,
    "newtcbtheorem": _numbered_box,
    "newlist": _list,
}


# -------------------------------------------------------------- 用途


_KINDS: Final[Mapping[str, str]] = {
    **dict.fromkeys(LISTS, "list"),
    **dict.fromkeys(QUOTES, "quote"),
    **dict.fromkeys(BOXES, "box"),
    **dict.fromkeys(TABULARS, "tabular"),
    **dict.fromkeys(PSEUDOCODE, "pseudocode"),
    **dict.fromkeys(CODE, "code"),
    **dict.fromkeys(KEYWORDS, "keywords"),
    "abstract": "abstract",
    "proof": "proof",
    "thebibliography": "bibliography",
}


def kind_of(name: str, custom: Mapping[str, EnvSpec] | None = None) -> str:
    """环境的用途；浮动体与定理由骨架另行识别，其余只管版面的环境为空串。"""
    return _KINDS.get(standard_name(name, custom), "")


def standard_name(name: str, custom: Mapping[str, EnvSpec] | None = None) -> str:
    """去掉星号的标准环境名；论文改写过的标准环境仍按原来的名字算。"""
    if name.rstrip("*") in _KINDS or not custom or name not in custom:
        return name.rstrip("*")
    return custom[name].base.rstrip("*")


def list_style(name: str, custom: Mapping[str, EnvSpec] | None = None) -> str:
    """列表的样式：bullet、ordered 或 described。"""
    return LISTS.get(standard_name(name, custom), "bullet")
