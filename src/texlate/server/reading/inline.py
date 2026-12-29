r"""行内 LaTeX → 片段树：文字、强调、公式、引用、脚注，前端据此排版。

片段是字符串或 ``{"type": …}`` 字典。译块里的 ``[[TYPE_n]]`` 占位符在这里还原，
交叉引用换成「图 3」这样的文字，中文里没有意义的空格也在这里去掉。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Final

from texlate.core.nets import PH_RX
from texlate.server.reading.fragments import LITERAL, Cursor, Inline, parse
from texlate.server.reading.macros import Macro, expand
from texlate.server.reading.naming import Label, Lang, named, ref_text

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator, Mapping, Sequence

#: 紧挨在引用前面的叫法，以及「第 3 节」「(4)」的后一半。
_KIND_WORD: Final = re.compile(
    r"(?:(?<![A-Za-z])(?:fig(?:ure)?s?|tab(?:le)?s?|sec(?:tion)?s?|eq(?:uatio)?ns?|eqs?"
    r"|alg(?:orithm)?s?|app(?:endix|endices)?|theorems?|lemmas?|propositions?"
    r"|corollar(?:y|ies)|definitions?|remarks?|assumptions?|observations?|claims?"
    r"|lines?|steps?)\.?|图|表|公式|方程|等式|式|算法|附录|定理|引理|命题|推论|定义"
    r"|注记|假设|观察|断言|第|§+)[ \u00a0]*[(（]?$",
    re.IGNORECASE,
)
_AFTER_NUMBER: Final = re.compile(r"[ \u00a0]*(?:[)）]|小?节|章|部分)")
_WIDE: Final = (
    r"\u2e80-\u2fdf\u3005-\u3007\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff"
    r"\U00020000-\U0003ffff，。、；：？！（）【】《》〈〉「」『』〔〕"
)
#: 汉字与全角标点两侧的空格；中英文之间的间隙由前端样式给出。
_LOOSE: Final = re.compile(rf"(?<=[{_WIDE}])[ \u00a0]+|[ \u00a0]+(?=[{_WIDE}])")
_STARTS_WIDE: Final = re.compile(rf"[{_WIDE}]")
#: 占位符互相嵌套的最大层数。
_NESTING: Final = 8


@dataclass(slots=True)
class InlineReader:
    """带着一篇论文的自定义命令表和标签表解析行内片段。"""

    macros: Mapping[str, Macro] = field(default_factory=dict)
    labels: Mapping[str, Label] = field(default_factory=dict)

    def read(
        self,
        tex: str,
        ph: Mapping[str, str] | None = None,
        lang: Lang = "en",
        equations: Mapping[str, Sequence[str]] | None = None,
    ) -> list[Inline]:
        """解析一段行内 LaTeX。

        ``ph`` 是译块自带的占位符表；``equations`` 给出公式占位符各行的编号，
        因为译文可以调换公式的先后，编号只能跟着占位符走。
        """
        table, numbered = dict(ph or {}), equations or {}
        for key in numbered:
            table[key] = expand(table[key], self.macros)
        text = expand(_unmask(tex, table, numbered), self.macros)
        out = _merge(parse(Cursor(text, table, self.labels, numbered)))
        self._name_refs(out, lang)
        if lang == "zh":
            _close_up(out)
        return _trim(out)

    def _name_refs(self, parts: list[Inline], lang: Lang) -> None:
        """写出引用处的文字；原文紧挨着的「图」「Table」等叫法并进引用，不与编号断开。"""
        for index, part in enumerate(parts):
            if isinstance(part, str):
                continue
            if part.get("children"):
                self._name_refs(part["children"], lang)
            if part["type"] != "ref":
                continue
            style, wanted = part.pop("style"), part["labels"]
            part["labels"] = [key for key in wanted if key in self.labels]
            if part.get("children"):
                continue
            name, numbers = ref_text(style, [self.labels.get(k) for k in wanted], lang)
            before, after = _around(parts, index)
            said = _KIND_WORD.search(before)
            if said is None:
                part["text"] = named(name, numbers)
                continue
            closing = _AFTER_NUMBER.match(after)
            tail = closing[0] if closing and _closes(said[0], closing[0]) else ""
            part["text"] = f"{said[0]}{numbers}{tail}"
            parts[index - 1] = before[: said.start()]
            if tail:
                parts[index + 1] = after[len(tail) :]


def _around(parts: list[Inline], index: int) -> tuple[str, str]:
    """前后紧邻的文字；相邻的不是文字时为空。"""
    before = parts[index - 1] if index else ""
    after = parts[index + 1] if index + 1 < len(parts) else ""
    return (
        before if isinstance(before, str) else "",
        after if isinstance(after, str) else "",
    )


def _closes(opening: str, closing: str) -> bool:
    """后面的「节」或右括号与前面的「第」或左括号成对，才并进引用。"""
    if closing.strip()[0] in ")）":
        return opening.rstrip()[-1:] in {"(", "（"}
    return opening.startswith("第")


def _unmask(tex: str, ph: Mapping[str, str], keep: Mapping[str, object]) -> str:
    """还原占位符；``keep`` 与逐字内容留给解析器单独处理，缺失的保持原样。"""

    def body(match: re.Match[str]) -> str:
        key = match[0]
        raw = ph.get(key, key)
        whole = key in keep or key.startswith("[[URL") or LITERAL.match(raw)
        return key if whole else raw

    for _ in range(_NESTING):
        out = PH_RX.sub(body, tex)
        if out == tex:
            break
        tex = out
    return tex


def _trim(parts: list[Inline]) -> list[Inline]:
    """去掉首尾空格与空片段。"""
    if parts and isinstance(parts[0], str):
        parts[0] = parts[0].lstrip(" ")
    if parts and isinstance(parts[-1], str):
        parts[-1] = parts[-1].rstrip(" ")
    return [part for part in parts if part]


def _close_up(parts: list[Inline]) -> None:
    """去掉汉字与全角标点两侧的空格，隔着强调等行内标记也一样。"""
    last: tuple[list[Inline], int] | None = None
    before = ""
    for owner, index in _leaves(parts):
        part = owner[index]
        if isinstance(part, dict):
            if "text" in part:
                part["text"] = _LOOSE.sub("", part["text"])
            before, last = str(part.get("text", ""))[-1:], None
            continue
        text = _LOOSE.sub("", part)
        if _STARTS_WIDE.match(before):
            text = text.lstrip(" ")
        if last and _STARTS_WIDE.match(text):
            holder, at = last
            holder[at] = str(holder[at]).rstrip(" ")
        owner[index] = text
        if text:
            before, last = text[-1], (owner, index)


def _leaves(parts: list[Inline]) -> Iterator[tuple[list[Inline], int]]:
    """按阅读顺序给出每个末级片段所在的位置；脚注不算在行文里。"""
    for index, part in enumerate(parts):
        if isinstance(part, str) or not part.get("children"):
            yield parts, index
        elif part["type"] != "note":
            yield from _leaves(part["children"])


def _merge(parts: list[Inline]) -> list[Inline]:
    """合并相邻文字并折叠空白，去掉没有内容的片段。"""
    out: list[Inline] = []
    for part in parts:
        if isinstance(part, dict):
            for side in part.keys() & {"before", "after"}:
                part[side] = _trim(_merge(part[side]))
            if "children" in part:
                part["children"] = _merge(part["children"])
                if not part["children"] and part["type"] != "ref":
                    continue
            out.append(part)
        elif part:
            before = out.pop() if out and isinstance(out[-1], str) else ""
            out.append(re.sub(r"[ \n\t]+", " ", f"{before}{part}"))
    return out


def plain(parts: Iterable[Inline]) -> str:
    """片段树 → 可读纯文字：公式写作 ``$…$``，引文与脚注略去。"""
    text = "".join(map(_plain, parts)).replace("\u00a0", " ")
    text = re.sub(r"\s*[(（\[]\s*[)）\]]", "", text)
    text = re.sub(r" +([,.;:!?)])", r"\1", text)
    return re.sub(r"\s+", " ", _LOOSE.sub("", text)).strip()


def _plain(part: Inline) -> str:
    if isinstance(part, str):
        return part
    match part:
        case {"type": "cite" | "note"}:
            return ""
        case {"tex": str(tex)}:
            return f"${tex}$"
        case {"rows": rows}:
            return " ".join(f"${row['tex']}$" for row in rows)
        case {"text": str(text)}:
            return text
    return "".join(map(_plain, part.get("children", " ")))
