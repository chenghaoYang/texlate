r"""论文骨架：环境树、章节、题注与各类编号。

编号按 LaTeX 的计数规则重新数一遍，得到「图 3」「式 (7)」这类引用文字。规则只覆盖
论文里真正常见的写法：章节重置、``\appendix``、``\setcounter``、``\renewcommand``
改写的编号格式，以及 ``\numberwithin`` 一族。
"""

from __future__ import annotations

import re
from bisect import bisect_left
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Final

from texlate.latex.chars import ws_skip
from texlate.server.reading.brackets import match_brace, match_bracket
from texlate.server.reading.classes import class_rules
from texlate.server.reading.counters import Count, Counters
from texlate.server.reading.environments import (
    kind_of,
    list_style,
    option_value,
    read_arguments,
    spec_of,
    standard_name,
)
from texlate.server.reading.limits import check
from texlate.server.reading.listmarks import LEVELS, list_formats, list_setting
from texlate.server.reading.mathrows import NUMBERED, ROW_NUMBERED, split_rows
from texlate.server.reading.naming import Label

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping

    from texlate.server.reading.environments import EnvSpec, Span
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
#: 会自己分页的长表：一开始就占一个编号，不论里面有没有题注、有几条。
_LONG_TABLES: Final = frozenset(
    {"longtable", "xltabular", "longtabu", "longtblr", "talltblr"}
)
TABLE_ENVS: Final = _LONG_TABLES | {
    *("table", "wraptable", "SCtable", "sidewaystable", "margintable"),
    *("supertabular", "xtabular"),
}
SUBFIGURE_ENVS: Final = frozenset({"subfigure", "subcaptionblock", "subtable"})
_ALGORITHM_ENVS: Final = frozenset({"algorithm", "algorithm2e"})
#: LaTeX 里的题注类型 → 题注种类；论文自己添的类型不在其中，见 ``_typed``。
_CAPTION_OF: Final = {
    **{kind: kind for kind in ("figure", "table", "algorithm", "listing", "sub")},
    "algocf": "algorithm",
    "lstlisting": "listing",
    "subfigure": "sub",
    "subtable": "sub",
}
#: 印出题注叫法的命令 → 题注种类。
_NAME_OF: Final = {
    "figurename": "figure",
    "tablename": "table",
    "algorithmcfname": "algorithm",
    "ALG@name": "algorithm",
    "lstlistingname": "listing",
    "listingscaption": "listing",
}
#: 只是换了写法的叫法，还按原来的种类叫「图」「Table」。
_USUAL: Final = re.compile(
    r"(?:fig(?:ure)?|tab(?:le)?|alg(?:orithm)?|listing|图|表|算法|代码)s?\.?",
    re.IGNORECASE,
)

_TOKEN: Final = re.compile(
    r"\\(?:(?P<edge>begin|end)\s*\{(?P<env>[^{}]*)\}"
    rf"|(?P<section>{'|'.join(SECTIONS)})(?P<star>\*?)(?![A-Za-z@])"
    r"|(?P<caption>caption|subcaption|captionof)(?P<capstar>\*?)(?![A-Za-z@])"
    r"|(?P<label>label)\s*\{(?P<key>[^{}]*)\}|(?P<item>item)(?![A-Za-z@])"
    r"|(?P<appendix>appendix|appendices)(?![A-Za-z@])"
    r"|(?P<count>setcounter|addtocounter)\s*\{(?P<counter>[^{}]*)\}"
    r"\s*\{(?P<amount>[^{}]*(?:\{[^{}]*\})?)\}"
    r"|(?P<step>(?:ref)?stepcounter)\s*\{(?P<stepped>[^{}]*)\}"
    r"|(?P<within>numberwithin|counterwith(?:in|out)\*?|@addtoreset|@removefromreset)"
    r"\s*\{(?P<child>[^{}]*)\}\s*\{(?P<parent>[^{}]*)\}"
    r"|(?P<format>renewcommand\*?|def|gdef)\s*\{?\s*\\(?:the|(?=labelenum))(?P<which>[A-Za-z]+)"
    r"\s*\}?\s*(?=\{)"
    r"|(?P<subfloat>subfloat|subfigure|phantomsubcaption)(?![A-Za-z@*])"
    r"|(?:captionsetup\s*\{[^{}]*?\btype\s*=\s*|def\s*\\@captype\s*\{)(?P<captype>[a-z]+)"
    rf"|(?P<rename>(?:renewcommand\*?|def|gdef)\s*\{{?\s*\\(?P<called>{'|'.join(_NAME_OF)})"
    r"\s*\}?\s*\{(?P<name>[^{}]*)\}"
    r"|captionsetup\s*(?:\[(?P<type>[^\]]*)\])?\s*\{(?:[^{}]|\{[^{}]*\})*?"
    r"\bname\s*=\s*\{?(?P<given>[^,{}]*)))"
)
#: 每种记号由同名的 ``_on_…`` 方法处理；导言区里只有计数器设置和首页大图起作用。
_KINDS: Final = (
    *("edge", "section", "caption", "subfloat", "label", "captype", "appendix"),
    *("item", "count", "step", "within", "format", "rename"),
)
_PREAMBLE_KINDS: Final = frozenset({"count", "within", "format", "rename"})
#: 长表写明不编号的两种写法：选项里的一项，以及 pandoc 写在它前面的定义。
_UNNUMBERED: Final = re.compile(r"\blabel\s*=\s*\{?none\b")
_UNCOUNTED: Final = r"\def\LTcaptype{none}"
#: 导言区里的标签离题注这么近，才认作那张首页大图的标签。
_NEAR: Final = 200
_TEASER: Final = re.compile(r"\\teaser\s*(?=\{)")
_NEW_ENV: Final = re.compile(r"\\(?:re)?newenvironment\*?\s*\{(?P<name>[^{}]*)\}")
#: 自定义环境里能说明题注种类的写法。
_WRAPS: Final = re.compile(
    r"\\(?:begin\s*\{|@captype\s*\{?|refstepcounter\s*\{|@float\s*\{)([a-z]+)"
)
#: 论文自己添的一类浮动体，例如 ``\newfloat{prompt}``；叫法可以写在前后的方括号里。
_NEW_FLOAT: Final = re.compile(
    r"\\(?:newfloat|DeclareCaptionType|DeclareFloatingEnvironment)\s*"
    r"(?:\[(?P<options>[^\]]*)\]\s*)?\{(?P<name>[^{}]*)\}\s*(?:\[(?P<shown>[^\]]*)\])?"
)
_FLOAT_NAME: Final = re.compile(
    r"\\(?:floatname\s*\{(?P<name>[^{}]*)\}|SetAlgorithmName)\s*\{(?P<shown>[^{}]*)\}"
)
#: 论文自己添的计数器，方括号里是让它清零的那个；方框的 ``auto counter`` 建一个与它同名的。
_NEW_COUNTER: Final = re.compile(
    r"\\newcounter\s*\{(?P<name>[^{}]*)\}\s*(?:\[(?P<parent>[^\]]*)\])?"
    r"|\\(?:re)?newtc(?:olorbox|blisting)\s*\[(?P<options>[^\]]*)\]\s*\{(?P<box>[^{}]*)\}"
)
_NEW_THEOREM: Final = re.compile(
    r"\\(?:sp)?newtheorem(?P<star>\*?)\s*\{(?P<name>[^{}]*)\}\s*(?:\[(?P<shared>[^\]]*)\])?"
    r"\s*\{(?P<title>[^{}]*)\}\s*(?:\[(?P<parent>[^\]]*)\])?"
    r"|\\declaretheorem\s*(?:\[(?P<options>[^\]]*)\])?\s*\{(?P<declared>[^{}]*)\}"
    r"|\\newtcbtheorem\s*(?:\[(?P<counting>[^\]]*)\])?\s*\{(?P<box>[^{}]*)\}"
    r"\s*\{(?P<shown>[^{}]*)\}"
)
#: ``\declaretheorem`` 与 ``\newtcbtheorem`` 的选项 → 含义；同一含义有几种写法。
_THEOREM_OPTIONS: Final = {
    **dict.fromkeys(("numberwithin", "within", "parent", "number within"), "parent"),
    **dict.fromkeys(("sibling", "numberlike", "sharenumber"), "shared"),
    **dict.fromkeys(("use counter", "use counter*", "use counter from"), "shared"),
    **dict.fromkeys(("name", "title", "heading"), "title"),
    "numbered": "numbered",
}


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
    #: 按哪种定理编号；``restatable`` 是它转述的那一种。
    theorem: str = ""
    #: 其中题注的种类：figure、table、algorithm、listing 或 sub；空串表示随外层。
    caption: str = ""
    #: 里面的题注或条目用哪个计数器；题注的只在论文自己添的类型里与种类不同。
    counter: str = ""

    @property
    def base(self) -> str:
        """去掉星号的环境名。"""
        return self.name.rstrip("*")

    @property
    def is_float(self) -> bool:
        """是不是一个浮动体：里面的题注自己编号，不是谁的子图。"""
        return self.caption not in {"", "sub"}

    @property
    def in_float(self) -> bool:
        """是不是套在一个浮动体里面，自己不算。"""
        return any(env.is_float for env in self.ancestors() if env is not self)

    def holds(self, start: int, end: int) -> bool:
        """这一段整个在环境里面，又不就是环境自己。"""
        inside = self.start <= start and end <= self.end
        return inside and (start, end) != (self.start, self.end)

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
    """题注；``kind`` 为 figure、table、algorithm、listing 或 sub。

    论文自己起了叫法的，叫法与编号记在 ``label``；自己添的一类 ``number`` 为空，免得
    被当成第几张图。
    """

    kind: str
    number: str
    at: int
    start: int
    end: int
    env: Env
    label: Label | None = None

    @property
    def in_options(self) -> bool:
        """写在环境的选项里，随环境一起排出。"""
        return self.at == self.env.start


@dataclass(slots=True)
class Outline:
    """``read_outline`` 的结果。"""

    root: Env
    headings: list[Heading] = field(default_factory=list)
    captions: list[Caption] = field(default_factory=list)
    #: 长表的续页表头里重复的题注，不必再排。
    repeated: list[tuple[int, int]] = field(default_factory=list)
    labels: dict[str, Label] = field(default_factory=dict)
    #: 公式环境起点 → 各编号行的编号。
    equations: dict[int, list[str]] = field(default_factory=dict)
    #: 有序列表的 ``\\item`` → 它的标记，例如 ``(a)``；自己写了标记的不在其中。
    marks: dict[int, str] = field(default_factory=dict)
    #: 定理类环境名 → 显示名。
    theorems: dict[str, str] = field(default_factory=dict)
    #: 附录从这里开始；没有附录时为 ``None``。
    appendix: int | None = None
    #: 章节和论文自己添的计数器 → 先后的取值，以及各从哪里算起。
    counts: dict[str, list[tuple[int, Count]]] = field(
        default_factory=lambda: {name: [] for name in SECTIONS}
    )

    def counts_at(self, pos: int) -> dict[str, Count]:
        """正文里会写到的计数器到 ``pos`` 之前的取值，例如第几条「发现」。"""
        out: dict[str, Count] = {}
        for name, steps in self.counts.items():
            index = bisect_left(steps, pos, key=_since)
            out[name] = steps[index - 1][1] if index else Count(0, "0")
        return out

    @property
    def top_level(self) -> int:
        r"""最高一级标题的 ``level``。

        只给附录套一层 ``\part`` 的论文很多，正文的各节不在它下面，不能因此都降一级；
        为了排目录写的 ``\part{}`` 没有标题，也不算。
        """
        levels = [each.level for each in self.headings if each.start < each.end]
        return min((level for level in levels if level or not levels[0]), default=1)


def _since(step: tuple[int, Count]) -> int:
    return step[0]


def read_outline(
    source: PaperSource, custom: Mapping[str, EnvSpec] | None = None
) -> Outline:
    """扫描全文一遍，得到环境树、章节、题注、标签与编号；``custom`` 是论文自己定义的环境。"""
    return _Walker(source, custom).run()


class _Walker:
    def __init__(
        self, source: PaperSource, custom: Mapping[str, EnvSpec] | None
    ) -> None:
        self.view = source.view
        self.source = source
        self.custom = custom
        root = Env("document", source.body, source.body, source.end, source.end)
        self.out = Outline(root)
        self.env: Env = root
        self.counters = Counters()
        #: 当前可被 ``\label`` 指向的对象。
        self.current = Label("section", "", source.body)
        #: 各层环境开始之前的 ``current``、计数器格式与题注叫法，环境结束时恢复。
        self.saved: list[tuple[Label, dict[str, str], dict[str, str]]] = []
        #: 各层最近一个有序列表在选项里写的样式。
        self.styles: dict[str, dict[str, str]] = {}
        self.shared: dict[str, str] = {}
        #: 上一张子图在哪里。
        self.panel = -1
        #: 题注写在子图上面的环境（按起点）→ 它的编号。
        self.above: dict[int, str] = {}
        self.types = _caption_types(self.view, source.packages)
        #: 题注类型 → 论文自己起的叫法。
        self.names = _caption_names(self.view, source.packages)
        self.teasers = [
            (match.end(), match_brace(self.view, match.end()) or match.end())
            for match in _TEASER.finditer(self.view, 0, source.body)
        ]

    def run(self) -> Outline:
        rules = class_rules(self.view[: self.source.body])
        self._theorems(rules)
        self._own_counters()
        for match in _TOKEN.finditer(rules):
            getattr(self, f"_on_{_kind(match)}")(match)
        for match in _TOKEN.finditer(self.view, 0, self.source.end):
            check()
            if self._applies(match):
                getattr(self, f"_on_{_kind(match)}")(match)
        while (outer := self.env.parent) is not None:
            self.env.inner_end = self.env.end = self.source.end
            self.env = outer
        return self.out

    def _applies(self, match: re.Match[str]) -> bool:
        """写在定义里的要等用到时才起作用；导言区里只看编号设置和首页大图。"""
        if match.start() < self.source.body and _kind(match) not in _PREAMBLE_KINDS:
            return self._teaser(match)
        return not self.source.defined(match.start())

    def _teaser(self, match: re.Match[str]) -> bool:
        r"""导言区里的首页大图：它的题注与标签。

        有的写在改过的 ``\maketitle`` 里，有的写在模板给的 ``\teaser{…}`` 里。带 ``#1`` 的
        是自定义命令的定义，不是真的题注。
        """
        if match["label"]:
            last = self.out.captions[-1] if self.out.captions else None
            return last is not None and match.start() - last.end < _NEAR
        if match["caption"] == "caption":
            return any(a < match.start() < b for a, b in self.teasers)
        end = self.view.find("\n\n", match.end())
        return (
            match["caption"] == "captionof"
            and "#"
            not in self.view[match.start() : end if end > 0 else self.source.body]
        )

    # ---------------------------------------------------------- 计数器

    def _on_count(self, match: re.Match[str]) -> None:
        values, amount = self.counters.values, match["amount"].strip()
        if other := re.fullmatch(r"\\value\s*\{([^{}]*)\}", amount):
            amount = str(values.get(other[1].strip(), ""))
        if not re.fullmatch(r"[-+]?\d{1,9}", amount):
            return
        name = match["counter"].strip()
        base = values.get(name, 0) if match["count"][0] == "a" else 0
        values[name] = base + int(amount)
        self._counted(name, match.start())

    def _on_step(self, match: re.Match[str]) -> None:
        r"""手工加一；``\refstepcounter`` 之后的标签指向它。"""
        name = match["stepped"].strip()
        number = self.counters.step(name)
        self._counted(name, match.start())
        if match["step"] == "refstepcounter":
            self.current = _numbered(name, number, match.start())

    def _counted(self, name: str, at: int) -> None:
        """记下计数器从 ``at`` 起的取值，正文里可能会写到它。"""
        if name in self.out.counts:
            value = self.counters.values.get(name, 0)
            self.out.counts[name].append((at, Count(value, self.counters.show(name))))

    def _on_within(self, match: re.Match[str]) -> None:
        r"""计数器随不随另一个清零；带星号的和 ``\@…`` 只管清零，不改编号的写法。"""
        command = match["within"]
        child, parent = match["child"].strip(), match["parent"].strip()
        if command in {"numberwithin", "counterwithin"}:
            self.counters.within(child, parent)
            return
        resets = command in {"counterwithin*", "@addtoreset"}
        self.counters.follow(child, parent, resets=resets)
        if command == "counterwithout":
            self.counters.formats[child] = rf"\arabic{{{child}}}"

    def _on_format(self, match: re.Match[str]) -> None:
        if end := match_brace(match.string, match.end()):
            body = match.string[match.end() + 1 : end - 1]
            self.counters.formats[match["which"]] = body

    @property
    def top(self) -> str:
        """最高一级带编号的标题，附录里改用字母：带章的类是章，其余是节。"""
        chapters = "section" in self.counters.children.get("chapter", ())
        return "chapter" if chapters else "section"

    def _on_appendix(self, match: re.Match[str]) -> None:
        self._appendix(match.start())

    def _appendix(self, at: int) -> None:
        if self.out.appendix is None:
            self.out.appendix = at
        self.counters.values |= {"chapter": 0, "section": 0}
        self.counters.formats[self.top] = rf"\Alph{{{self.top}}}"

    def _own_counters(self) -> None:
        for match in _NEW_COUNTER.finditer(f"{self.source.packages}\n{self.view}"):
            options = match["options"] or ""
            if match["box"] and not re.search(r"\bauto counter\b", options):
                continue
            name = (match["name"] or match["box"] or "").strip()
            self.out.counts[name] = []
            if match["parent"]:
                self.counters.follow(name, match["parent"].strip(), resets=True)
            elif within := re.search(r"\bnumber within\s*=\s*([A-Za-z]+)", options):
                self.counters.within(name, within[1])

    def _theorems(self, rules: str) -> None:
        text = f"{rules}\n{self.source.packages}\n{self.view}"
        for match in _NEW_THEOREM.finditer(text):
            name = (match["name"] or match["declared"] or match["box"] or "").strip()
            found = _theorem_options(match["options"] or match["counting"] or "")
            title = match["title"] or match["shown"] or found.get("title")
            shared = (match["shared"] or found.get("shared") or "").strip()
            parent = (match["parent"] or found.get("parent") or "").strip()
            self.out.theorems[name] = (title or name.capitalize()).strip()
            if match["star"] or found.get("numbered") == "no":
                self.shared[name] = ""
            elif shared:
                self.shared[name] = self.shared.get(shared, shared)
            else:
                self.shared[name] = name
                if parent:
                    self.counters.within(name, parent)

    # ---------------------------------------------------------- 环境

    def _on_edge(self, match: re.Match[str]) -> None:
        if match["edge"] == "begin":
            self._begin(match)
        else:
            self._end(match)

    def _on_captype(self, match: re.Match[str]) -> None:
        self.env.caption, self.env.counter = _typed(match["captype"])

    def _begin(self, match: re.Match[str]) -> None:
        name = match["env"].strip()
        env = Env(name, match.start(), match.end(), match.end(), match.end(), self.env)
        if env.base in self.types:
            env.caption, env.counter = _typed(self.types[env.base])
        self.env.children.append(env)
        self.env = env
        formats, names = self.counters.formats.copy(), self.names.copy()
        self.saved.append((self.current, formats, names))
        if env.base in _LONG_TABLES:
            self._long_table(env)
        elif env.base in FIGURE_ENVS | TABLE_ENVS:
            self.counters.values.update(subfigure=0, subtable=0)
        elif standard_name(name, self.custom) == "lstlisting":
            self._titled(env, "listing")
        elif name == "appendices":
            values = self.counters.values
            values["before appendices"] = values.get(self.top, 0)
            self._appendix(env.start)
        elif list_style(name, self.custom) == "ordered":
            self._ordered(env)
        elif theorem := self._theorem(env):
            env.theorem = theorem
            counter = self.shared[theorem]
            env.number = self.counters.step(counter) if counter else ""
            title = self.out.theorems[theorem]
            self.current = Label("theorem", env.number, match.start(), title)
            self._boxed(env)
        elif name == "subequations":
            number = self.counters.step("equation")
            self.current = Label("equation", number, env.start)
            self.counters.values["parentequation"] = self.counters.values["equation"]
            self.counters.values["equation"] = 0
            self.counters.formats["equation"] = f"{number}\\alph{{equation}}"
        elif (counter := spec_of(name, self.custom).counter) in self.out.counts:
            number = self.counters.step(counter)
            self._counted(counter, env.start)
            self.current = _numbered(name, number, env.start)
            end = match_bracket(self.view, env.inner) or env.inner + 1
            self._labelled((env.inner + 1, end - 1))

    def _theorem(self, env: Env) -> str:
        r"""定理类环境名；``restatable`` 取它参数里写的那一种，其余环境为空。"""
        if env.base != "restatable":
            return env.name if env.name in self.out.theorems else ""
        spans, _ = read_arguments(self.view, env.inner, spec_of(env.name).signature)
        name = self.view[slice(*spans[1])].strip() if spans[1] else ""
        return name if name in self.out.theorems else ""

    def _boxed(self, env: Env) -> None:
        r"""``\newtcbtheorem`` 的定理把标签写在第三个参数里。"""
        spec = spec_of(env.name, self.custom)
        if not spec.prefix:
            return
        spans, _ = read_arguments(self.view, env.inner, spec.signature)
        if spans[2] and (key := self.view[slice(*spans[2])].strip()):
            self.out.labels[spec.prefix + key] = self.current

    def _long_table(self, env: Env) -> None:
        """跨页长表；带星号的和写明不编号的不占编号。"""
        end = match_bracket(self.view, env.inner) or env.inner
        if not (
            env.name != env.base
            or _UNNUMBERED.search(self.view, env.inner, end)
            or self.view[: env.start].rstrip().endswith(_UNCOUNTED)
        ):
            env.number = self.counters.step("table")
            self.current = Label("table", env.number, env.start)
        self._titled(env, "table")

    def _titled(self, env: Env, kind: str) -> None:
        """题注与标签写在 ``[caption={…},label=…]`` 里的环境。

        代码写了 ``caption`` 才有编号；只写 ``title`` 的照样印出来，标签跟着前文。
        """
        end = match_bracket(self.view, env.inner)
        if end is None:
            return
        options, number = (env.inner + 1, end - 1), ""
        span = option_value(self.view, options, "caption")
        if span:
            number = env.number if kind == "table" else self.counters.step(kind)
            self.current = Label(kind, number, env.start, self.names.get(kind, ""))
        elif kind == "listing":
            span = option_value(self.view, options, "title")
        if span:
            start = match_bracket(self.view, span[0]) or span[0]  # 目录里用的短题注
            stop = start + len(self.view[start : span[1]].rstrip())
            label = self.current if number and self.current.name else None
            found = Caption(kind, number, env.start, start, stop, env, label)
            self.out.captions.append(found)
        self._labelled(options)

    def _labelled(self, options: Span) -> None:
        """选项里的 ``label=``。"""
        span = option_value(self.view, options, "label")
        if span and (key := self.view[slice(*span)].strip()):
            self.out.labels[key] = self.current

    def _end(self, match: re.Match[str]) -> None:
        name = match["env"].strip()
        if not any(env.name == name for env in self.env.ancestors()):
            return
        while (outer := self.env.parent) is not None:
            env, self.env = self.env, outer
            env.inner_end, env.end = match.start(), match.end()
            self.current, self.counters.formats, self.names = self.saved.pop()
            if env.name == name:
                self._closed(env)
                return

    def _closed(self, env: Env) -> None:
        values = self.counters.values
        if env.name == "subequations":
            values["equation"] = values.get("parentequation", 0)
        elif env.name == "appendices":
            values[self.top] = values["before appendices"]
        elif env.base in _LONG_TABLES:
            self._continued(env)
        elif env.name in NUMBERED:
            self._equation(env)

    # ---------------------------------------------------------- 有序列表

    def _ordered(self, env: Env) -> None:
        """有序列表按层数取计数器，从头数起；写了 ``resume`` 的接着同一层的上一个数。"""
        depth = sum(
            list_style(outer.name, self.custom) == "ordered"
            for outer in env.ancestors()
        )
        env.counter = counter = LEVELS[min(depth, len(LEVELS)) - 1]
        signature = spec_of(env.name, self.custom).signature
        spans, _ = read_arguments(self.view, env.inner, signature)
        options = self.view[slice(*spans[0])] if spans and spans[0] else ""
        formats = list_formats(options, counter)
        resumed = re.search(r"(?:^|,)\s*resume(\*?)", options)
        if resumed and resumed[1]:
            formats = self.styles.get(counter, {}) | formats
        elif not resumed:
            first = re.fullmatch(r"\d{1,9}", list_setting(options, "start") or "")
            self.counters.values[counter] = int(first[0]) - 1 if first else 0
        self.styles[counter] = formats
        self.counters.formats |= formats

    def _on_item(self, match: re.Match[str]) -> None:
        r"""有序列表的一项，后面的 ``\label`` 指向它；自己写了标记的不占编号。"""
        owner = next(
            (e for e in self.env.ancestors() if kind_of(e.name, self.custom) == "list"),
            None,
        )
        (own,), _ = read_arguments(self.view, match.end(), "o")
        if owner is None or not owner.counter or own:
            return
        self.counters.step(owner.counter)
        self.out.marks[match.start()] = self.counters.show(f"label{owner.counter}")
        number = self.counters.show(f"ref{owner.counter}")
        self.current = Label("item", number, match.start())

    # ---------------------------------------------------------- 长表与公式

    def _continued(self, env: Env) -> None:
        """长表每一页的表头都能写题注：留下首页的那条，其余只是重复。"""
        own = [c for c in self.out.captions if c.env is env and c.kind == "table"]
        first = self.view.find("\\endfirsthead", env.inner, env.inner_end)
        kept = next((c for c in reversed(own) if c.at < first), next(iter(own), None))
        for caption in own:
            if caption is not kept:
                self.out.captions.remove(caption)
                self.out.repeated.append((caption.at, caption.end + 1))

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
        if key := match["key"].strip():  # 重名的标签，LaTeX 认最后一个
            self.out.labels[key] = self.current

    def _on_section(self, match: re.Match[str]) -> None:
        span = self._argument(match.end())
        if span is None:
            return
        name = match["section"]
        level = SECTIONS[name]
        deepest = self.counters.values["secnumdepth"]
        numbered = level <= deepest and not match["star"]
        number = self.counters.step(name) if numbered else ""
        self._counted(name, match.start())
        if numbered or level > deepest:
            shown = number if numbered else self.current.number
            # 编号以字母开头的是附录，罗马数字除外
            roman = r"\Roman" in self.counters.formats.get(self.top, "")
            if shown[:1].isalpha() and not roman and name != "part":
                called = "Appendix"
            else:
                called = "" if level else name.capitalize()
            self.current = Label("section", shown, match.start(), called)
        self.out.headings.append(Heading(level, number, match.start(), *span))

    def _on_rename(self, match: re.Match[str]) -> None:
        """从这里起给一类题注换个叫法；只是换了写法的不算。"""
        inside = next((e.counter for e in self.env.ancestors() if e.caption), "")
        kind = _NAME_OF.get(match["called"]) or match["type"] or inside
        name = (match["name"] or match["given"] or "").strip()
        if not kind or "\\" in name:
            return
        kind = _CAPTION_OF.get(kind, kind)
        if name and not _USUAL.fullmatch(name):
            self.names[kind] = name
        else:
            self.names.pop(kind, None)

    def _on_caption(self, match: re.Match[str]) -> None:
        pos = match.end()
        kind, counter = next(
            ((e.caption, e.counter) for e in self.env.ancestors() if e.caption),
            ("figure", "figure"),
        )
        if match["caption"] == "captionof":
            named = self._argument(pos)
            if named is None:
                return
            kind, counter = _typed(self.view[slice(*named)].strip())
            pos = named[1] + 1
        elif match["caption"] == "subcaption":
            kind = "sub"
        span = self._argument(pos)
        if span is None:
            return
        label = None
        if kind == "sub":
            number = self._next_panel(match.start())
        elif match["capstar"]:
            number = ""
        else:
            long = self.env.base in _LONG_TABLES and match["caption"] == "caption"
            number = self.env.number if long else self.counters.step(counter)
            if self.panel < self.env.start or self.env.start in self.above:
                self.above[self.env.start] = number
            own = counter != kind
            name = self.names.get(counter, counter.capitalize() if own else "")
            self.current = Label(kind, number, match.start(), name)
            if own:
                self.current = replace(self.current, kind="theorem")
            label = self.current if name else None
            number = "" if own else number
        found = Caption(kind, number, match.start(), *span, self.env, label)
        self.out.captions.append(found)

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
        """给下一张子图编号，引用写作「3a」。

        图或表的编号到题注那里才增加：题注写在子图上面的已经有了，写在下面的先取将得到的值。
        """
        kinds = (e.caption for e in self.env.ancestors() if e.caption != "sub")
        main = "table" if next(filter(None, kinds), "") == "table" else "figure"
        letter, number = self.counters.step(f"sub{main}"), self.counters.peek(main)
        for env in self.env.ancestors():
            if env.start in self.above or env.is_float:
                number = self.above.get(env.start, number)
                break
        self.panel = at
        name = self.names.get(main, "")
        self.current = Label(main, f"{number}{letter}", at, name, letter)
        return letter


def _numbered(counter: str, number: str, at: int) -> Label:
    """计数器手工加一之后标签指向的对象；论文自己添的，叫法就是计数器的名字。"""
    kind = "section" if counter in SECTIONS else _CAPTION_OF.get(counter, counter)
    if kind in {"section", "equation", "figure", "table", "algorithm", "listing"}:
        return Label(kind, number, at)
    return Label("theorem", number, at, counter.title())


def _kind(match: re.Match[str]) -> str:
    return next(name for name in _KINDS if match[name])


def _theorem_options(text: str) -> dict[str, str]:
    """定理的方括号选项 → 上级计数器、共用计数器、叫法。"""
    pairs = (part.partition("=") for part in text.split(","))
    return {
        _THEOREM_OPTIONS[key.strip()]: value.strip().strip("{}")
        for key, _, value in pairs
        if key.strip() in _THEOREM_OPTIONS
    }


def _typed(name: str) -> tuple[str, str]:
    """题注类型 → 种类与计数器；论文自己添的类型当作图，但不占图的编号。"""
    kind = _CAPTION_OF.get(name)
    return (kind, kind) if kind else ("figure", name)


def _caption_names(view: str, packages: str) -> dict[str, str]:
    """题注类型 → 论文自己起的叫法；没有写明的不在其中。"""
    names: dict[str, str] = {}
    text = f"{packages}\n{view}"
    for match in _NEW_FLOAT.finditer(text):
        option = re.search(r"\bname\s*=\s*\{?([^,{}]*)", match["options"] or "")
        names[match["name"].strip()] = match["shown"] or (option[1] if option else "")
    for match in _FLOAT_NAME.finditer(text):
        names[(match["name"] or "algorithm").strip()] = match["shown"]
    return {
        kind: name.strip()
        for kind, name in names.items()
        if name.strip()
        and "\\" not in name
        and not (kind in _CAPTION_OF and _USUAL.fullmatch(name.strip()))
    }


def _caption_types(view: str, packages: str) -> dict[str, str]:
    """环境名 → 其中题注的类型，包括论文自己添的和用 ``figure`` 等包装出来的环境。"""
    types = {
        **dict.fromkeys(FIGURE_ENVS, "figure"),
        **dict.fromkeys(TABLE_ENVS, "table"),
        **dict.fromkeys(_ALGORITHM_ENVS, "algorithm"),
        "listing": "listing",
        **dict.fromkeys(SUBFIGURE_ENVS, "sub"),
    }
    for match in _NEW_FLOAT.finditer(f"{packages}\n{view}"):
        name = match["name"].strip()
        types.setdefault(name, name)
    for match in _NEW_ENV.finditer(view):
        end = match_brace(view, view.find("{", match.end()))
        body = view[match.end() : end] if end else ""
        wrapped = (types.get(name) for name in _WRAPS.findall(body))
        if found := next(filter(None, wrapped), ""):
            types[match["name"].strip().rstrip("*")] = found
    return types
