r"""源码区间 → 双语文字：译块用译文，译块之间的零散文字照原文显示。

一段正文常被脚注切成几个译块。这里先把区间写成译块、公式与原文交替的一行文字，再
一起解析，脚注和强调才能套对层次。
"""

from __future__ import annotations

import re
from string import ascii_uppercase
from typing import TYPE_CHECKING, Any, Final

from texlate.core.models import PH_RX
from texlate.latex.chars import ws_skip
from texlate.server.reading.brackets import match_brace, match_bracket
from texlate.server.reading.counters import fill
from texlate.server.reading.fragments import Chunk, Inline
from texlate.server.reading.inline import trim, unmask
from texlate.server.reading.limits import check
from texlate.server.reading.mathrows import numbered_in

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping, Sequence

    from texlate.server.reading.environments import Span
    from texlate.server.reading.naming import Lang
    from texlate.server.reading.paper import Paper

type Text = dict[str, Any]

_ENVIRONMENT: Final = re.compile(r"\s*\\begin\s*\{([a-z]+)\}")
_MARK: Final = re.compile(r"\[\[TEXLATE_(CHUNK|ARG[A-I]|EQ)_(\d{1,9})\]\]")
_BRACKETS: Final = {"[": match_bracket, "{": match_brace}
#: 一条命令或一个环境最多有这么多个参数。
_MAX_ARGUMENTS: Final = 9


class TextReader:
    """按源码区间取双语文字，并记下用过哪些译块。

    结果写作 ``{"seq", "en", "zh"}``：``seq`` 是第一个译块的序号，没有译块时为
    ``None``；没有译文时 ``zh`` 为 ``None``。
    """

    def __init__(self, paper: Paper, rows: Mapping[int, Mapping[str, Any]]) -> None:
        """``rows`` 是译本里的双语译块。"""
        self.paper = paper
        self.rows = rows
        self.used: set[int] = set()
        #: 从参数里开始的译块 → 开头有几组括号是参数，不算正文。
        self._arguments: dict[int, int] = {}
        #: 不随正文显示的区间，例如题注与作者栏；读取它们内部时不受影响。
        self.hidden: list[Span] = []
        #: 带编号的公式：起点 → （终点，各行编号）。
        self.equations = {
            at: (_environment_end(paper.source.view, at), rows)
            for at, rows in sorted(paper.outline.equations.items())
        }

    def pair(self, start: int, end: int, skip: Iterable[Span] = ()) -> Text | None:
        """区间里的文字；``skip`` 中的部分不要。没有可见内容时为 ``None``。"""
        return self.read(self.compose(start, end, skip))

    def compose(self, start: int, end: int, skip: Iterable[Span] = ()) -> str:
        """区间 → 一行 LaTeX，译块与带编号的公式写成记号，供 ``read`` 解析。

        译块归它起点所在的区间，超出区间末尾的部分也一起取走。
        """
        check()
        holes = sorted([*skip, *(h for h in self.hidden if _hides(h, (start, end)))])
        before = self.paper.chunks_in(0, start)
        pos = max(start, before[-1].end if before else start)
        parts: list[str] = []
        for chunk in self.paper.chunks_in(pos, end):
            if chunk.start < pos or any(a <= chunk.start < b for a, b in holes):
                continue
            parts += (self._between(pos, chunk.start, holes), mark("CHUNK", chunk.seq))
            pos = chunk.end
        parts.append(self._between(pos, end, holes))
        return "".join(parts)

    def option(self, span: Span) -> Text | None:
        """写在环境选项里的文字；从更早处开始的译块把它包在里面时，只有原文。"""
        return self.pair(*span) or self.read(self.paper.source.shown[slice(*span)])

    def argument(self, span: Span) -> str:
        """参数里的文字，写法同 ``compose``；``span`` 不含两端的括号。

        它在一个写到正文里去的译块开头时，只取它那组括号，见 ``after``。
        """
        opening = span[0] - 1
        if chunk := self.paper.chunk_at(opening):
            before = self.paper.source.shown[chunk.start : opening]
            groups, rest = _split_groups(before, _MAX_ARGUMENTS - 1)
            if not rest.strip():
                return mark(f"ARG{ascii_uppercase[len(groups)]}", chunk.seq)
        return self.compose(*span)

    def after(self, start: int, end: int) -> int:
        """参数占着 ``start`` 到 ``end``，返回正文从哪里读起。

        译块常从参数的括号开始、一直写到正文，例如定理的 ``[标题]`` 后面接着内容。
        这时从译块读起，它开头那几组括号不算正文。
        """
        for chunk in self.paper.chunks_in(start, end):
            arguments = self.paper.source.shown[chunk.start : end]
            self._arguments[chunk.seq] = len(
                _split_groups(arguments, _MAX_ARGUMENTS)[0]
            )
            if chunk.end > end:
                return chunk.start
        return end

    def read(self, tex: str) -> Text | None:
        """解析 ``compose`` 写出的文字。"""
        found = [(kind, seq) for kind, seq in self._marks(tex) if kind != "EQ"]
        seqs = [seq for _, seq in found]
        self.used.update(seq for kind, seq in found if kind == "CHUNK")
        english = self._side(tex, "en")
        if not english:
            return None
        translated = any(map(self._translated, seqs))
        chinese = self._side(tex, "zh") if translated else None
        return {
            "seq": seqs[0] if seqs else None,
            "en": _unwrap(english),
            "zh": _unwrap(chinese) if chinese else None,
        }

    def _between(self, start: int, end: int, holes: Sequence[Span]) -> str:
        """两个译块之间的原文，去掉命令定义与 ``holes``，公式换成记号。"""
        if start >= end:
            return ""
        source = self.paper.source
        cuts = [(a, b, " ") for a, b in holes if a < end and b > start]
        cuts += [(a, b, "") for a, b in source.definitions(start, end)]
        cuts += [
            (at, stop, mark("EQ", at))
            for at, (stop, _) in self.equations.items()
            if start <= at < end
        ]
        parts: list[str] = []
        pos = start
        for a, b, shown in sorted(cuts):
            if b > pos:
                parts += (source.shown[pos : max(a, pos)], shown)
                pos = b
        parts.append(source.shown[pos:end])
        return fill("".join(parts), self.paper.outline.counts_at(end))

    def _marks(self, tex: str) -> list[tuple[str, int]]:
        """``compose`` 写进 ``tex`` 的记号，按先后给出种类与序号（或公式的起点）。"""
        return [
            (kind, int(at))
            for kind, at in _MARK.findall(tex)
            if int(at) in (self.equations if kind == "EQ" else self.paper.placed)
        ]

    def _side(self, tex: str, lang: Lang) -> list[Inline]:
        """一种语言的完整文字。"""
        reader, shown = self.paper.reader, self.paper.source.shown
        chunks: dict[str, Chunk] = {}
        table: dict[str, str] = {}
        numbers: dict[str, Sequence[str]] = {}
        for kind, at in self._marks(tex):
            key = mark(kind, at)
            if kind == "EQ":
                end, numbers[key] = self.equations[at]
                table[key] = shown[at:end]
            else:
                chunks[key] = Chunk(at, self._chunk(kind, at, lang))
        return reader.finish(reader.parse(tex, table, numbers, chunks), lang)

    def _chunk(self, kind: str, seq: int, lang: Lang) -> list[Inline]:
        """一个译块在某种语言下的内容；译本里没有它时取源码。"""
        placed = self.paper.placed[seq]
        row = self.rows.get(seq, {})
        original = self.paper.source.shown[placed.start : placed.end]
        text = str(row.get(lang) or row.get("en") or original)
        if kind == "CHUNK":
            _, text = _split_groups(text, self._arguments.get(seq, 0))
        else:
            index = ascii_uppercase.index(kind[-1])
            groups, _ = _split_groups(text, index + 1)
            text = "".join(groups[index:])
        numbers = self._chunk_equations(seq, row)
        counts = self.paper.outline.counts_at(placed.end)
        return self.paper.reader.parse(text, row.get("ph"), numbers, counts=counts)

    def _chunk_equations(
        self, seq: int, row: Mapping[str, Any]
    ) -> dict[str, Sequence[str]]:
        """译块里公式占位符各行的编号：按原文先后与源码里带编号的公式环境一一对应。"""
        table: Mapping[str, str] = row.get("ph") or {}
        blocks = {
            key: numbered_in(self.paper.reader.formula(tex))
            for key, tex in table.items()
            if key.startswith("[[DMATH")
        }
        if not blocks:
            return {}
        chunk = self.paper.placed[seq]
        numbers = iter(
            [
                r
                for at, (_, r) in self.equations.items()
                if chunk.start <= at < chunk.end
            ]
        )
        order = PH_RX.findall(unmask(str(row.get("en") or ""), table, blocks))
        return {
            key: [n for _ in range(blocks[key]) for n in next(numbers, ())]
            for key in order
            if key in blocks
        }

    def _translated(self, seq: int) -> bool:
        row = self.rows.get(seq) or {}
        zh = str(row.get("zh") or "").strip()
        return bool(zh) and zh != str(row.get("en") or "").strip()


def mark(kind: str, at: int) -> str:
    """``compose`` 里的记号：译块 ``CHUNK``，它开头的括号 ``ARGA``、``ARGB``……，公式 ``EQ``。

    名字带上程序名，论文里写着 ``[[CHUNK_1]]`` 这样的字才不会认错。
    """
    return f"[[TEXLATE_{kind}_{at}]]"


def has_marks(tex: str) -> bool:
    """``compose`` 写出的文字里有没有译块或公式。"""
    return bool(_MARK.search(tex))


def _hides(hidden: Span, span: Span) -> bool:
    """``hidden`` 与 ``span`` 有重叠，而且 ``span`` 不是它里面的一部分。"""
    return (hidden[0] < span[1] and span[0] < hidden[1]) and (
        hidden == span or hidden[0] > span[0] or hidden[1] < span[1]
    )


def _environment_end(view: str, at: int) -> int:
    match = _ENVIRONMENT.match(view, at)
    close = f"\\end{{{match[1] if match else ''}}}"
    end = view.find(close, at)
    return end + len(close) if end >= 0 else at


def _split_groups(text: str, count: int) -> tuple[list[str], str]:
    """拆出开头连着的至多 ``count`` 组括号，返回（各组的内容，余下的文字）。"""
    groups: list[str] = []
    while len(groups) < count:
        at = ws_skip(text, 0)
        match = None if PH_RX.match(text, at) else _BRACKETS.get(text[at : at + 1])
        end = match(text, at) if match else None
        if end is None:
            break
        groups.append(text[at + 1 : end - 1])
        text = text[end:]
    return groups, text


def _unwrap(parts: list[Inline]) -> list[Inline]:
    """整段就是一个译块时去掉外面那层标记。"""
    match parts:
        case [{"type": "chunk", "children": list(children)}]:
            return trim(children)
    return parts


def has_words(parts: Iterable[Inline]) -> bool:
    """有没有值得单独成段的内容；只剩标点或排版命令时没有。"""
    return any(
        any(map(str.isalnum, part))
        if isinstance(part, str)
        else part["type"] in {"math", "display", "chunk", "link"}
        or has_words(part.get("children", ()))
        for part in parts
    )
