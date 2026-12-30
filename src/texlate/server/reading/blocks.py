r"""论文正文 → 按阅读顺序排列的内容块：标题、段落、列表、定理、方框、代码与浮动体。

TeX 里浮动体可以写在一段话的中间。这里让段落保持完整，浮动体紧跟在它所在的段落
之后，与印刷版「就近放置」的效果一致。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field, replace
from textwrap import dedent
from typing import TYPE_CHECKING, Any, Final

from texlate.server.reading.counters import fill
from texlate.server.reading.environments import (
    kind_of,
    list_style,
    option_value,
    read_arguments,
    spec_of,
    standard_name,
)
from texlate.server.reading.floats import FloatReader
from texlate.server.reading.fragments import understands
from texlate.server.reading.limits import check
from texlate.server.reading.mathrows import MATH_ENVS
from texlate.server.reading.naming import theorem_name
from texlate.server.reading.texts import Text, TextReader, has_marks, has_words

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator, Mapping

    from texlate.server.reading.environments import Span
    from texlate.server.reading.floats import Pictures
    from texlate.server.reading.outline import Env, Heading
    from texlate.server.reading.paper import Paper, PlacedChunk

type Block = dict[str, Any]

#: 空行或 ``\par`` 分段。
_BREAK: Final = re.compile(r"\n[ \t]*\n\s*|\\par(?![A-Za-z@])")
_ITEM: Final = re.compile(r"\\item(?![A-Za-z@])")
_REFERENCES: Final = re.compile(
    r"\\(?:bibliography\s*\{[^{}]*\}|printbibliography(?:\s*\[[^\]]*\])?)"
)
#: 花括号前面是命令，说明里面是它的参数；其余花括号只管字体等的作用范围。
_ARGUMENT: Final = re.compile(
    r"\\[A-Za-z@]+\*?\s*(?:\[[^\]]*\]\s*)*(?:\{[^{}]*\}\s*)*$"
)
_COMMAND: Final = re.compile(r"\\([A-Za-z@]+)")
#: 这一级以下的标题不单独成行，排在段落开头。
_RUN_IN_LEVEL: Final = 4


@dataclass(frozen=True, slots=True)
class _Cut:
    """正文里打断文字的一处：``emit`` 给出放在这里的内容块。"""

    start: int
    end: int
    emit: Callable[[], list[Block]]
    #: 浮动体不打断段落，排在段落之后。
    floating: bool = False
    heading: Heading | None = None


@dataclass(slots=True)
class _Paragraph:
    """正在收集的一段文字。"""

    start: int
    #: 并进段首的标题，以及它在哪里。
    lead: Text | None = None
    lead_at: int = 0
    #: 紧接在列表或引文之后、没有另起一段。
    continued: bool = False
    holes: list[Span] = field(default_factory=list)
    waiting: list[_Cut] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class _Item:
    r"""列表的一项：``\item`` 的位置、自带标记的区间、内容的起止。"""

    at: int
    label: Span | None
    start: int
    end: int
    #: 直接装着它的环境：列表自己，或列表里分栏一类只管版面的环境。
    owner: Env


class BlockReader:
    """把源码区间读成内容块。每块带 ``at``，即它在源码里的起点。"""

    def __init__(
        self, paper: Paper, rows: Mapping[int, Mapping[str, Any]], pictures: Pictures
    ) -> None:
        """``pictures`` 是能显示的原图。"""
        self.paper = paper
        self.view = paper.source.view
        self.texts = TextReader(paper, rows)
        self.floats = FloatReader(paper, self.texts, pictures, self.flow)
        #: 首页信息到这里为止；在它之前没有译块的文字是作者栏的残余，不显示。
        self.front_end = 0
        self._headings = self._by_environment()
        self._restated = self._restatements()
        self._handlers: dict[str, Callable[[Env], list[Block]]] = {
            "abstract": self.abstract,
            "bibliography": lambda env: [_references(env.start)],
            "box": self._box,
            "code": self._code,
            "keywords": self._keywords,
            "list": self._list,
            "proof": self._proof,
            "pseudocode": self.floats.pseudocode,
            "quote": self._quote,
            "tabular": self._tabular,
        }

    def flow(
        self, env: Env, start: int, end: int, lead: Text | None = None
    ) -> list[Block]:
        """读取 ``env`` 里的一段区间，内层环境各自成块；``lead`` 放在第一段的段首。"""
        out: list[Block] = []
        para = _Paragraph(start, lead, env.start)
        for cut in self._cuts(env, start, end):
            check()
            stop = self._split(para, cut.start, out)
            if cut.heading:
                self._flush(para, stop, out)
                para = self._headed(cut, para, out)
            elif cut.floating and self._text(para, stop):
                para.holes.append((cut.start, cut.end))
                para.waiting.append(cut)
            else:
                self._flush(para, stop, out)
                blocks = cut.emit()
                if blocks and not cut.floating:
                    self._stranded(para, out)
                out.extend(blocks)
                para = replace(para, start=cut.end, continued=bool(blocks))
        self._flush(para, self._split(para, end, out), out)
        self._stranded(para, out)
        return out

    # ---------------------------------------------------------- 分段

    def _split(self, para: _Paragraph, end: int, out: list[Block]) -> int:
        """在空行处收尾，让 ``para`` 指向 ``end`` 之前的最后一段；返回 ``end``。"""
        pos = max([para.start, *(b for _, b in para.holes)])
        for match in _BREAK.finditer(self.view, pos, end):
            if (
                self.paper.chunk_at(match.start())
                or self.paper.source.defined(match.start())
                or self._in_argument(para.start, match.start())
            ):
                continue
            self._flush(para, match.start(), out)
            para.start, para.continued = match.end(), False
        return end

    def _in_argument(self, start: int, at: int) -> bool:
        """``at`` 是否在某条命令没有结束的参数里，例如分成几段的脚注。"""
        openings: list[int] = []
        pos = start
        while pos < at:
            char = self.view[pos]
            if char == "\\":
                pos += 1
            elif char == "{":
                openings.append(pos)
            elif char == "}" and openings:
                openings.pop()
            pos += 1
        return any(_ARGUMENT.search(self.view[start:brace]) for brace in openings)

    def _text(self, para: _Paragraph, end: int) -> bool:
        """``para`` 到 ``end`` 为止有没有写过字。"""
        tex = self.texts.compose(para.start, end, para.holes)
        return has_marks(tex)

    def _flush(self, para: _Paragraph, end: int, out: list[Block]) -> None:
        """收尾一段：先放文字，再放写在它中间的浮动体。"""
        text = self.texts.pair(para.start, end, para.holes)
        worded = para.start >= self.front_end and text and has_words(text["en"])
        if text and (text["seq"] is not None or worded):
            block: Block = {"type": "para", "at": para.start, "text": text}
            if para.lead:
                block["lead"], para.lead = para.lead, None
            if para.continued:
                block["continued"] = True
            out.append(block)
        for cut in para.waiting:
            out.extend(cut.emit())
        para.holes, para.waiting = [], []
        para.start = end

    def _headed(self, cut: _Cut, para: _Paragraph, out: list[Block]) -> _Paragraph:
        """标题之后重新起段；最低两级标题并进段落开头。"""
        heading = cut.heading
        text = self.texts.pair(heading.start, heading.end) if heading else None
        if heading is None or text is None:
            return replace(para, start=cut.end)
        self._stranded(para, out)
        if heading.level >= _RUN_IN_LEVEL:
            return _Paragraph(cut.end, text, heading.at)
        appendix = self.paper.outline.appendix
        out.append(
            {
                "type": "heading",
                "at": heading.at,
                "level": heading.level,
                "number": heading.number,
                "appendix": appendix is not None and heading.at >= appendix,
                "text": text,
            }
        )
        return _Paragraph(cut.end)

    def _stranded(self, para: _Paragraph, out: list[Block]) -> None:
        """段首标题后面没有接着文字，而是列表、定理或别的标题时，它自己成一段。"""
        if para.lead:
            out.append({"type": "para", "at": para.lead_at, "lead": para.lead})
            para.lead = None

    # ---------------------------------------------------------- 打断文字的地方

    def _cuts(self, env: Env, start: int, end: int) -> list[_Cut]:
        """区间里直接属于 ``env`` 的标题、内层环境、散落的图与参考文献。"""
        cuts = [
            _Cut(heading.at, heading.end + 1, list, heading=heading)
            for heading in self._headings.get(id(env), ())
        ]
        children = [child for child in env.children if not self._inline(child)]
        loose = [
            (a, b, emit)
            for a, b, emit in self.floats.loose(start, end)
            if not any(child.holds(a, b) for child in children)  # 读到内层时再排
        ]
        cuts += [
            _Cut(a, b, lambda f=emit: f(env), floating=True) for a, b, emit in loose
        ]
        for child in children:
            if any(a <= child.start < b for a, b, _ in loose):
                continue
            whole, floating = self._whole(child) or child, child.is_float
            at = whole.start, whole.end
            if chunk := self._around_file(child):
                at, floating = (chunk.end - 1, chunk.end), True
            cuts.append(_Cut(*at, lambda e=child: self._environment(e), floating))
        for match in _REFERENCES.finditer(self.view, start, end):
            at = match.start()
            if not any(c.start <= at < c.end for c in env.children):
                cuts.append(_Cut(at, match.end(), lambda a=at: [_references(a)]))
        for a, b, original in self._restated:
            if a >= start and not any(c.start <= a < c.end for c in env.children):
                cuts.append(_Cut(a, b, lambda e=original: [self._theorem(e)]))
        return sorted(
            (cut for cut in cuts if start <= cut.start < end), key=lambda c: c.start
        )

    def _inline(self, env: Env) -> bool:
        """公式环境与译块内部的环境随文字一起解析。"""
        if env.base in MATH_ENVS:
            return True
        chunk = self.paper.chunk_at(env.start)
        if chunk is None or env.end > chunk.end or self._around_file(env):
            return False
        return not self._whole(env)

    def _around_file(self, env: Env) -> PlacedChunk | None:
        """一段话里写着的代码是从文件读来的时，这段话的译块；里面没有代码，排在它之后。"""
        code = kind_of(env.name, self.paper.environments) == "code"
        read_in = code and self.paper.source.inserted(env.start)
        return self.paper.chunk_at(env.start) if read_in else None

    def _by_environment(self) -> dict[int, list[Heading]]:
        """标题归到最内层的环境。"""
        out: dict[int, list[Heading]] = {}
        for heading in self.paper.outline.headings:
            env = self.paper.outline.root
            while inner := next(
                (c for c in env.children if c.start <= heading.at < c.end), None
            ):
                env = inner
            out.setdefault(id(env), []).append(heading)
        return out

    def _restatements(self) -> list[tuple[int, int, Env]]:
        r"""``restatable`` 定理再次写出的位置，例如附录证明之前的 ``\MainTheorem*``。"""
        originals: dict[str, Env] = {}
        for env in self.paper.outline.root.walk():
            if env.base == "restatable":
                spans, _ = read_arguments(
                    self.view, env.inner, spec_of(env.name).signature
                )
                if spans[2]:
                    originals[self.view[slice(*spans[2])].strip()] = env
        if not originals:
            return []
        calls = re.compile(rf"\\({'|'.join(map(re.escape, originals))})(?:\*|\b)")
        source = self.paper.source
        return [
            (match.start(), match.end(), originals[match[1]])
            for match in calls.finditer(self.view, source.body, source.end)
        ]

    # ---------------------------------------------------------- 环境

    def _environment(self, env: Env) -> list[Block]:
        if chunk := self._whole(env):
            return self._wrapped(env, chunk)
        if env.theorem:
            return [self._theorem(env)]
        if env.is_float:
            return self.floats.read(env)
        handler = self._handlers.get(kind_of(env.name, self.paper.environments))
        if handler is None and self._has_items(env):
            handler = self._list
        return handler(env) if handler else self._inside(env)

    def _has_items(self, env: Env) -> bool:
        r"""里面直接写着 ``\item``：没见过的环境也当作列表，否则命令会照原样印出来。"""
        items = _ITEM.finditer(self.view, env.inner, env.inner_end)
        return any(self._owner(env, match.start()) is env for match in items)

    def _whole(self, env: Env) -> PlacedChunk | None:
        """恰好装着整个环境的译块，两端没有可见内容的命令与空白不算。"""
        chunk = self.paper.chunk_at(env.start)
        if chunk is None or chunk.end < env.end:
            return None
        around = self.view[chunk.start : env.start] + self.view[env.end : chunk.end]
        if around.strip() and self.paper.reader.read(around):
            return None
        return chunk

    def _wrapped(self, env: Env, chunk: PlacedChunk) -> list[Block]:
        """整个环境就是一个译块：译块里已经写着环境，外面只补上样式。"""
        text = self.texts.pair(chunk.start, chunk.end)
        inner: list[Block] = (
            [{"type": "para", "at": env.start, "text": text}] if text else []
        )
        kind = kind_of(env.name, self.paper.environments)
        if inner and kind in {"quote", "box"}:
            return [{"type": kind, "at": env.start, "blocks": inner}]
        return inner

    def _inside(self, env: Env) -> list[Block]:
        """环境的内容，段首放上论文在定义里写好的文字，例如「Finding 1.」。

        那里有一条命令看不懂就不放，免得把一串排版设置当成文字印出来。
        """
        lead = self._counted(env, spec_of(env.name, self.paper.environments).lead)
        names = _COMMAND.findall(lead)
        known = all(understands(name) or name in self.paper.macros for name in names)
        text = self._defined(env, lead) if known else None
        return self.flow(env, self._content(env), env.inner_end, text)

    def _counted(self, env: Env, tex: str) -> str:
        """环境定义里的一段，编号写成这一处的取值。"""
        counts = self.paper.outline.counts_at(env.inner)
        counter = spec_of(env.name, self.paper.environments).counter
        if counter in counts:  # 方框里不论用的是哪个计数器，都可以写成这个名字
            counts["tcbcounter"] = counts[counter]
        return fill(tex, counts)

    def _defined(self, env: Env, tex: str) -> Text | None:
        """环境定义里的一段文字，换上这一处的参数；没有可见内容时为 ``None``。"""
        spec = spec_of(env.name, self.paper.environments)
        spans = self._arguments(env)

        def given(match: re.Match[str]) -> str:
            index = int(match[1]) - 1
            if index < len(spans) and (span := spans[index]):
                return self.texts.argument(span)
            return "" if index else spec.default

        text = self.texts.read(re.sub(r"#([1-9])", given, tex))
        return text if text and has_words(text["en"]) else None

    def _content(self, env: Env) -> int:
        """环境参数之后、内容开始的位置。"""
        signature = spec_of(env.name, self.paper.environments).signature
        _, end = read_arguments(self.view, env.inner, signature)
        return min(self.texts.after(env.inner, end), env.inner_end)

    def _arguments(self, env: Env) -> list[Span | None]:
        signature = spec_of(env.name, self.paper.environments).signature
        return read_arguments(self.view, env.inner, signature)[0]

    def _theorem(self, env: Env) -> Block:
        title = self.paper.outline.theorems[env.theorem]
        spans = self._arguments(env)
        if env.base == "restatable":
            span, start = spans[0] or spans[3], self._content(env)
        elif spec_of(env.name, self.paper.environments).prefix:
            span, start = spans[1], self._content(env)
        else:
            (span,), end = read_arguments(self.view, env.inner, "o")
            start = self.texts.after(env.inner, end)
        block: Block = {
            "type": "theorem",
            "at": env.start,
            "name": {"en": title, "zh": theorem_name(title, "zh")},
            "number": env.number,
        }
        if text := self._title(span):
            block["title"] = text
        block["blocks"] = self.flow(env, start, env.inner_end)
        return block

    def _proof(self, env: Env) -> list[Block]:
        (span,), end = read_arguments(self.view, env.inner, "o")
        block: Block = {"type": "proof", "at": env.start}
        if text := self._title(span) or self._own_title(env):
            block["title"] = text
        if span:
            start = self.texts.after(env.inner, end)
            block["blocks"] = self.flow(env, start, env.inner_end)
        else:
            block["blocks"] = self._inside(env)
        return [block]

    def _title(self, span: Span | None) -> Text | None:
        """写在参数里的标题。"""
        return self.texts.read(self.texts.argument(span)) if span else None

    def abstract(self, env: Env) -> list[Block]:
        """摘要。"""
        blocks = self.flow(env, self._content(env), env.inner_end)
        if not blocks:
            return []
        return [{"type": "abstract", "at": env.start, "blocks": blocks}]

    def _quote(self, env: Env) -> list[Block]:
        blocks = self._inside(env)
        return [{"type": "quote", "at": env.start, "blocks": blocks}] if blocks else []

    def _box(self, env: Env) -> list[Block]:
        block: Block = {"type": "box", "at": env.start}
        if title := self._box_title(env):
            block["title"] = title
        block["blocks"] = self._inside(env)
        return [block] if block["blocks"] or title else []

    def _box_title(self, env: Env) -> Text | None:
        """方框标题：写在这一处的选项里，或由论文自己定义的样式带出。"""
        options = self._options(env)
        if options and (span := option_value(self.view, options, "title")):
            return self.texts.option(span)
        return self._own_title(env)

    def _options(self, env: Env) -> Span | None:
        """一项项写着设置的那个参数：最前面的方括号；``tcblisting`` 写在花括号里。"""
        signature = spec_of(env.name, self.paper.environments).signature
        settings = signature[:1] in {"l", "o"} or env.base == "tcblisting"
        return self._arguments(env)[0] if settings else None

    def _own_title(self, env: Env) -> Text | None:
        """论文在环境的定义里写好的标题。"""
        title = spec_of(env.name, self.paper.environments).title
        return self._defined(env, self._counted(env, title))

    def _tabular(self, env: Env) -> list[Block]:
        """表格；格子里放着带题注的图表时它只管排版，里面的内容依次读出。"""
        if any(inner.is_float for inner in env.walk()):
            return self.flow(env, self._content(env), env.inner_end)
        return self.floats.tabular(env)

    def _keywords(self, env: Env) -> list[Block]:
        text = self.texts.pair(self._content(env), env.inner_end)
        if text is None or env.base == "CCSXML":
            return []
        lead = {"seq": None, "en": ["Keywords"], "zh": ["关键词"]}
        return [{"type": "para", "at": env.start, "lead": lead, "text": text}]

    def _code(self, env: Env) -> list[Block]:
        """代码照原样排。论文自己定义的代码环境会被当成正文分出译块，这里不再排一遍。"""
        spec = spec_of(env.name, self.paper.environments)
        spans, start = read_arguments(self.view, env.inner, spec.signature)
        code = self.paper.source.text[start : env.inner_end]
        self.floats.done.append((env.start, env.end))
        block: Block = {
            "type": "code",
            "at": env.start,
            "code": dedent(code.expandtabs(4)).strip("\n").rstrip(),
        }
        options = self._options(env)
        language = option_value(self.view, options, "language") if options else None
        if env.base == "minted":
            language = spans[-1]
        if language:
            block["language"] = self.view[slice(*language)].strip().lower()
        boxed = standard_name(env.name, self.paper.environments) == "tcblisting"
        if boxed and (title := self._box_title(env)):
            box = {"type": "box", "at": env.start, "title": title, "blocks": [block]}
            return [box]
        return self.floats.captioned(env, [block] if block["code"] else [])

    # ---------------------------------------------------------- 列表

    def _list(self, env: Env) -> list[Block]:
        start = self._content(env)
        items = list(self._items(env, start))
        if not items:  # 写在环境的定义里，或者全注释掉了
            return self.flow(env, start, env.inner_end)
        # 第一项之前通常只有间距设置，有译块才说明那里写了字
        first = _before(items[0].at, items[0].owner, start)
        out = self.flow(env, start, first) if self.paper.chunks_in(start, first) else []
        style = list_style(env.name, self.paper.environments)
        entries: list[Block] = []
        for item in items:
            entry: Block = {"type": "item", "at": item.at}
            if text := self._title(item.label):
                entry["label"] = text
            elif mark := self.paper.outline.marks.get(item.at):
                entry["mark"] = mark
            entry["blocks"] = self._item(item)
            if entry["blocks"] or "label" in entry:
                entries.append(entry)
        if entries:
            out.append(
                {"type": "list", "at": env.start, "style": style, "items": entries}
            )
        return out

    def _items(self, env: Env, start: int) -> Iterator[_Item]:
        """列表的各项，不含内层列表的。"""
        marks = [
            (match, owner)
            for match in _ITEM.finditer(self.view, start, env.inner_end)
            if (owner := self._owner(env, match.start()))
        ]
        for index, (match, owner) in enumerate(marks):
            end = env.inner_end
            if index + 1 < len(marks):
                following, holder = marks[index + 1]
                end = _before(following.start(), holder, match.start())
            (label,), pos = read_arguments(self.view, match.end(), "o")
            begin = self.texts.after(match.end(), pos)
            yield _Item(match.start(), label, begin, end, owner)

    def _owner(self, env: Env, at: int) -> Env | None:
        """列表里 ``at`` 处的条目直接写在哪个环境里；属于内层列表时为 ``None``。"""
        check()
        while inner := next((c for c in env.children if c.start <= at < c.end), None):
            if kind_of(inner.name, self.paper.environments) == "list":
                return None
            env = inner
        return env

    def _item(self, item: _Item) -> list[Block]:
        """一项的内容；它写在内层环境里时，读完内层再接着读外层余下的。"""
        env, start = item.owner, item.start
        out = self.flow(env, start, min(item.end, env.inner_end))
        while item.end > env.end and env.parent:
            start, env = env.end, env.parent
            out += self.flow(env, start, min(item.end, env.inner_end))
        return out


def _before(at: int, owner: Env, after: int) -> int:
    """``at`` 处的条目之前到哪里为止：装着它、又在 ``after`` 之后才开始的环境也不要。"""
    return min([at, *(env.start for env in owner.ancestors() if env.start >= after)])


def _references(at: int) -> Block:
    return {"type": "references", "at": at}
