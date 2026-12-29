r"""论文骨架：环境树、章节、题注与各类编号。

编号按 LaTeX 的计数规则重新数一遍，得到「图 3」「式 (7)」这类引用文字。规则只覆盖
论文里真正常见的写法：章节重置、``\appendix``、``\setcounter``、``\renewcommand``
改写的编号格式，以及 ``\numberwithin`` 一族。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Final

from texlate.latex.chars import match_brace, match_bracket, ws_skip
from texlate.server.reading.counters import Counters
from texlate.server.reading.mathrows import ONE_NUMBERED, ROW_NUMBERED, split_rows
from texlate.server.reading.naming import Label

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.reading.source import PaperSource

SECTIONS: Final = {
    "part": 0,
    "chapter": 0,
    "section": 1,
    "subsection": 2,
    "subsubsection": 3,
    "paragraph": 4,
    "subparagraph": 5,
}
FIGURE_ENVS: Final = frozenset(
    """
    figure wrapfigure SCfigure sidewaysfigure floatingfigure marginfigure
    teaserfigure cutwin turnfigure
    """.split()  # noqa: SIM905 -- 词表字面量
)
TABLE_ENVS: Final = frozenset(
    """
    table wraptable SCtable sidewaystable margintable longtable supertabular
    """.split()  # noqa: SIM905 -- 词表字面量
)
#: 带编号的最深一级标题。
_NUMBERED_LEVEL: Final = 3
SUBFIGURE_ENVS: Final = frozenset({"subfigure", "subcaptionblock", "subtable"})
_ALGORITHM_ENVS: Final = frozenset({"algorithm", "algorithm2e"})
#: 题注写在可选参数里的代码环境。
LISTING_ENVS: Final = frozenset({"lstlisting", "minted", "tcblisting"})

_TOKEN: Final = re.compile(
    r"\\(?:(?P<edge>begin|end)\s*\{(?P<env>[^{}]*)\}"
    rf"|(?P<section>{'|'.join(SECTIONS)})(?P<star>\*?)(?![A-Za-z@])"
    r"|(?P<caption>caption|subcaption|captionof)(?P<capstar>\*?)(?![A-Za-z@])"
    r"|(?P<label>label)\s*\{(?P<key>[^{}]*)\}"
    r"|(?P<appendix>appendix|appendices)(?![A-Za-z@])"
    r"|(?P<count>setcounter|addtocounter)\s*\{(?P<counter>[^{}]*)\}\s*\{(?P<amount>[^{}]*)\}"
    r"|(?P<within>counterwithin|numberwithin)\*?\s*\{(?P<child>[^{}]*)\}\s*\{(?P<parent>[^{}]*)\}"
    r"|(?P<format>renewcommand|def|gdef)\s*\{?\s*\\the(?P<which>[a-z]+)\s*\}?\s*(?=\{)"
    r"|(?P<subfloat>subfloat|subfigure|phantomsubcaption)(?![A-Za-z@*])"
    r"|(?:captionsetup\s*\{[^{}]*?\btype\s*=\s*|def\s*\\@captype\s*\{)(?P<captype>[a-z]+))"
)
#: 每种记号由同名的 ``_on_…`` 方法处理；导言区里只有计数器设置和首页大图起作用。
_KINDS: Final = (
    *("edge", "section", "caption", "subfloat", "label", "captype", "appendix"),
    *("count", "within", "format"),
)
_PREAMBLE_KINDS: Final = frozenset({"count", "within", "format"})
#: 导言区里的标签离题注这么近，才认作那张首页大图的标签。
_NEAR: Final = 200
_NEW_ENV: Final = re.compile(r"\\(?:re)?newenvironment\*?\s*\{(?P<name>[^{}]*)\}")
#: 自定义环境里能说明题注种类的写法。
_WRAPS: Final = re.compile(
    r"\\(?:begin\s*\{|@captype\s*\{?|refstepcounter\s*\{|@float\s*\{)([a-z]+)"
)
_NEW_THEOREM: Final = re.compile(
    r"\\(?:newtheorem|spnewtheorem|declaretheorem)(\*?)\s*(\[[^\]]*\])?\s*\{([^{}]*)\}"
    r"\s*(?:\[([^\]]*)\])?\s*(?:\{([^{}]*)\})?\s*(?:\[([^\]]*)\])?"
)


@dataclass(slots=True, eq=False)
class Env:
    r"""一个环境。``start``、``end`` 含 ``\begin`` 与 ``\end``，``inner`` 不含。"""

    name: str
    start: int
    inner: int
    inner_end: int
    end: int
    parent: Env | None = None
    children: list[Env] = field(default_factory=list)
    number: str = ""
    #: 其中题注的种类：figure、table、algorithm 或 sub；空串表示随外层。
    caption: str = ""

    @property
    def base(self) -> str:
        """去掉星号的环境名。"""
        return self.name.rstrip("*")

    def ancestors(self) -> Iterator[Env]:
        """由近及远的外层环境，含自身。"""
        env: Env | None = self
        while env is not None:
            yield env
            env = env.parent

    def walk(self) -> Iterator[Env]:
        """先序遍历自身与内层环境。"""
        yield self
        for child in self.children:
            yield from child.walk()


@dataclass(frozen=True, slots=True)
class Heading:
    """章节标题；``start``、``end`` 是标题文字的区间。"""

    level: int
    number: str
    at: int
    start: int
    end: int


@dataclass(frozen=True, slots=True)
class Caption:
    """题注；``kind`` 为 figure、table、algorithm 或 sub。"""

    kind: str
    number: str
    at: int
    start: int
    end: int
    env: Env


@dataclass(slots=True)
class Outline:
    """``read_outline`` 的结果。"""

    root: Env
    headings: list[Heading] = field(default_factory=list)
    captions: list[Caption] = field(default_factory=list)
    labels: dict[str, Label] = field(default_factory=dict)
    #: 公式环境起点 → 各编号行的编号。
    equations: dict[int, list[str]] = field(default_factory=dict)
    #: 定理类环境名 → 显示名。
    theorems: dict[str, str] = field(default_factory=dict)


def read_outline(source: PaperSource) -> Outline:
    """扫描全文一遍，得到环境树、章节、题注、标签与编号。"""
    return _Walker(source).run()


class _Walker:
    def __init__(self, source: PaperSource) -> None:
        self.view = source.view
        self.source = source
        root = Env("document", source.body, source.body, source.end, source.end)
        self.out = Outline(root)
        self.env: Env = root
        self.counters = Counters()
        #: 当前可被 ``\label`` 指向的对象，随环境结束恢复。
        self.current = Label("section", "", source.body)
        self.saved: list[Label] = []
        self.shared: dict[str, str] = {}
        self.kinds = _caption_kinds(self.view)

    def run(self) -> Outline:
        self._theorems()
        for match in _TOKEN.finditer(self.view, 0, self.source.end):
            kind = next(name for name in _KINDS if match[name])
            if (
                match.start() >= self.source.body
                or kind in _PREAMBLE_KINDS
                or self._teaser(match)
            ):
                getattr(self, f"_on_{kind}")(match)
        while (outer := self.env.parent) is not None:
            self.env.inner_end = self.env.end = self.source.end
            self.env = outer
        return self.out

    def _teaser(self, match: re.Match[str]) -> bool:
        r"""导言区里改写 ``\maketitle`` 时放进去的首页大图：它的题注与标签。

        带 ``#1`` 的是自定义命令的定义，不是真的题注。
        """
        if match["label"]:
            last = self.out.captions[-1] if self.out.captions else None
            return last is not None and match.start() - last.end < _NEAR
        end = self.view.find("\n\n", match.end())
        return (
            match["caption"] == "captionof"
            and "#"
            not in self.view[match.start() : end if end > 0 else self.source.body]
        )

    # ---------------------------------------------------------- 计数器

    def _on_count(self, match: re.Match[str]) -> None:
        amount = re.sub(r"\\value\s*\{([^{}]*)\}?", "0", match["amount"]).strip()
        if not re.fullmatch(r"[-+]?\d+", amount):
            return
        name = match["counter"].strip()
        base = self.counters.values.get(name, 0) if match["count"][0] == "a" else 0
        self.counters.values[name] = base + int(amount)

    def _on_within(self, match: re.Match[str]) -> None:
        self.counters.within(match["child"].strip(), match["parent"].strip())

    def _on_format(self, match: re.Match[str]) -> None:
        if end := match_brace(self.view, match.end()):
            body = self.view[match.end() + 1 : end - 1]
            self.counters.formats[match["which"]] = body

    def _on_appendix(self, _match: re.Match[str]) -> None:
        self._appendix()

    def _appendix(self) -> None:
        self.counters.values["section"] = 0
        self.counters.formats["section"] = r"\Alph{section}"

    def _theorems(self) -> None:
        for match in _NEW_THEOREM.finditer(self.view):
            star, _, name, shared, title, parent = match.groups()
            name = name.strip()
            self.out.theorems[name] = (title or name).strip()
            if star:
                self.shared[name] = ""
            elif shared:
                self.shared[name] = self.shared.get(shared.strip(), shared.strip())
            else:
                self.shared[name] = name
                if parent:
                    self.counters.within(name, parent.strip())

    # ---------------------------------------------------------- 环境

    def _on_edge(self, match: re.Match[str]) -> None:
        if match["edge"] == "begin":
            self._begin(match)
        else:
            self._end(match)

    def _on_captype(self, match: re.Match[str]) -> None:
        self.env.caption = match["captype"]

    def _begin(self, match: re.Match[str]) -> None:
        name = match["env"].strip()
        env = Env(name, match.start(), match.end(), match.end(), match.end(), self.env)
        env.caption = self.kinds.get(env.base, "")
        self.env.children.append(env)
        self.env = env
        self.saved.append(self.current)
        if env.base in FIGURE_ENVS | TABLE_ENVS:
            self.counters.values.update(subfigure=0, subtable=0)
        elif name in LISTING_ENVS:
            self._listing(env)
        elif name == "appendices":
            self._appendix()
        elif self.shared.get(name):
            env.number = self.counters.step(self.shared[name])
            title = self.out.theorems[name]
            self.current = Label("theorem", env.number, match.start(), title)
        elif name == "subequations":
            number = self.counters.step("equation")
            env.number = number
            self.counters.values["parentequation"] = self.counters.values["equation"]
            self.counters.values["equation"] = 0
            self.counters.formats["equation#outer"] = self.counters.formats.get(
                "equation", r"\arabic{equation}"
            )
            self.counters.formats["equation"] = f"{number}\\alph{{equation}}"

    def _listing(self, env: Env) -> None:
        """代码环境的题注与标签写在 ``[caption={…},label=…]`` 里。"""
        end = match_bracket(self.view, env.inner)
        if end is None:
            return
        options = self.view[env.inner : end]
        title = re.search(r"\bcaption\s*=\s*(?=\{)", options)
        close = match_brace(options, title.end()) if title else None
        if title is None or close is None:
            return
        number = self.counters.step("listing")
        self.current = Label("listing", number, env.start)
        span = env.inner + title.end() + 1, env.inner + close - 1
        self.out.captions.append(Caption("listing", number, env.start, *span, env))
        if label := re.search(r"\blabel\s*=\s*\{?([^,{}\]]+)", options):
            self.out.labels.setdefault(label[1].strip(), self.current)

    def _end(self, match: re.Match[str]) -> None:
        name = match["env"].strip()
        if not any(env.name == name for env in self.env.ancestors()):
            return
        while (outer := self.env.parent) is not None:
            env, self.env = self.env, outer
            env.inner_end, env.end = match.start(), match.end()
            self.current = self.saved.pop()
            if env.name == name:
                self._closed(env)
                return

    def _closed(self, env: Env) -> None:
        if env.name == "subequations":
            values = self.counters.values
            values["equation"] = values.get("parentequation", 0)
            self.counters.formats["equation"] = self.counters.formats.pop(
                "equation#outer"
            )
        elif env.name in ONE_NUMBERED or env.name in ROW_NUMBERED:
            self._equation(env)

    def _equation(self, env: Env) -> None:
        """给一个公式环境编号，并把行内的标签指到对应编号。"""
        rows = (
            split_rows(self.view, env.inner, env.inner_end)
            if env.name in ROW_NUMBERED
            else [(env.inner, env.inner_end)]
        )
        numbers: list[str] = []
        for start, end in rows:
            row = self.view[start:end]
            if not row.strip():
                continue
            tag = re.search(r"\\tag\*?\s*\{([^{}]*)\}", row)
            if tag:
                number = tag[1].replace("$", "").strip()
            elif re.search(r"\\(?:nonumber|notag)(?![A-Za-z@])", row):
                number = ""
            else:
                number = self.counters.step("equation")
            numbers.append(number)
            for label in re.finditer(r"\\label\s*\{([^{}]*)\}", row):
                self.out.labels[label[1].strip()] = Label("equation", number, env.start)
        self.out.equations[env.start] = numbers

    # ---------------------------------------------------------- 标题与题注

    def _argument(self, pos: int) -> tuple[int, int] | None:
        """跳过可选参数，返回必选参数内容的区间。"""
        pos = ws_skip(self.view, pos)
        while self.view[pos : pos + 1] == "[":
            end = match_bracket(self.view, pos)
            if end is None:
                return None
            pos = ws_skip(self.view, end)
        end = match_brace(self.view, pos)
        return (pos + 1, end - 1) if end else None

    def _on_label(self, match: re.Match[str]) -> None:
        self.out.labels.setdefault(match["key"].strip(), self.current)

    def _on_section(self, match: re.Match[str]) -> None:
        span = self._argument(match.end())
        if span is None:
            return
        name = match["section"]
        level = SECTIONS[name]
        numbered = level <= _NUMBERED_LEVEL and not match["star"]
        number = self.counters.step(name) if numbered else ""
        if numbered:
            self.current = Label("section", number, match.start())
        elif level > _NUMBERED_LEVEL:
            self.current = Label("section", self.current.number, match.start())
        self.out.headings.append(Heading(level, number, match.start(), *span))

    def _on_caption(self, match: re.Match[str]) -> None:
        pos = match.end()
        kind = _caption_kind(self.env)
        if match["caption"] == "captionof":
            named = self._argument(pos)
            if named is None:
                return
            kind = self.view[named[0] : named[1]].strip()
            pos = named[1] + 1
        elif match["caption"] == "subcaption":
            kind = "sub"
        span = self._argument(pos)
        if span is None:
            return
        if kind == "sub":
            number = self._next_panel(match.start())
        elif match["capstar"]:
            number = ""
        else:
            number = self.counters.step(kind)
            self.current = Label(kind, number, match.start())
        self.out.captions.append(Caption(kind, number, match.start(), *span, self.env))

    def _on_subfloat(self, match: re.Match[str]) -> None:
        r"""``\subfloat[题注]{…}``、旧式 ``\subfigure[题注]{…}`` 与只占编号的子图。"""
        letter = self._next_panel(match.start())
        at = ws_skip(self.view, match.end())
        end = match_bracket(self.view, at) if self.view[at : at + 1] == "[" else None
        if end:
            self.out.captions.append(
                Caption("sub", letter, match.start(), at + 1, end - 1, self.env)
            )

    def _next_panel(self, at: int) -> str:
        """给下一张子图编号。引用写作「3a」；主图编号要到题注才增加，这里先取将得到的值。"""
        kinds = (e.caption for e in self.env.ancestors() if e.caption != "sub")
        main = "table" if next(filter(None, kinds), "") == "table" else "figure"
        letter = self.counters.step(f"sub{main}")
        self.current = Label("sub", f"{self.counters.peek(main)}{letter}", at)
        return letter


def _caption_kind(env: Env) -> str:
    return next((e.caption for e in env.ancestors() if e.caption), "figure")


def _caption_kinds(view: str) -> dict[str, str]:
    """环境名 → 其中题注的种类，包括论文自己用 ``figure`` 等包装出来的环境。"""
    kinds = {
        **dict.fromkeys(FIGURE_ENVS, "figure"),
        **dict.fromkeys(TABLE_ENVS, "table"),
        **dict.fromkeys(_ALGORITHM_ENVS, "algorithm"),
        "listing": "listing",
        **dict.fromkeys(SUBFIGURE_ENVS, "sub"),
    }
    for match in _NEW_ENV.finditer(view):
        end = match_brace(view, view.find("{", match.end()))
        body = view[match.end() : end] if end else ""
        wrapped = (kinds.get(name) for name in _WRAPS.findall(body))
        if kind := next(filter(None, wrapped), ""):
            kinds[match["name"].strip().rstrip("*")] = kind
    return kinds
