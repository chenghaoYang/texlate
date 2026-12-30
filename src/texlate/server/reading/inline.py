r"""行内 LaTeX → 片段树：文字、强调、公式、引用、脚注，前端据此排版。

片段是字符串或 ``{"type": …}`` 字典。译块里的 ``[[TYPE_n]]`` 占位符在这里还原，
交叉引用换成「图 3」这样的文字，中文里没有意义的空格也在这里去掉。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from itertools import groupby
from typing import TYPE_CHECKING, Final

from texlate.core.nets import PH_RX
from texlate.latex.chars import strip_brace_comments
from texlate.server.reading.fragments import (
    LITERAL,
    Chunk,
    Cursor,
    Inline,
    Known,
    parse,
)
from texlate.server.reading.macros import Macro, expand
from texlate.server.reading.naming import Label, Lang, named, ref_text

if TYPE_CHECKING:
    from collections.abc import Container, Iterable, Iterator, Mapping, Sequence

    from texlate.server.reading.environments import EnvSpec

#: 紧挨在引用前面的叫法，以及「第 3 节」「(4)」的后一半。
_KIND_WORD: Final = re.compile(
    r"(?:(?<![A-Za-z])(?:fig(?:ure)?s?|tab(?:le)?s?|sec(?:tion)?s?|eq(?:uatio)?ns?|eqs?"
    r"|alg(?:orithm)?s?|app(?:endix|endices)?|theorems?|lemmas?|propositions?"
    r"|corollar(?:y|ies)|definitions?|remarks?|assumptions?|observations?|claims?"
    r"|lines?|steps?)\.?|图|表|公式|方程|等式|式|算法|附录|定理|引理|命题|推论|定义"
    r"|注记|假设|观察|断言|第|§+)[ \u00a0]*[(（]?$",
    re.IGNORECASE,
)
#: 叫法的开头 → 它说的是哪一种对象；没列出的（定理、步骤……）不作判断。
_KIND_OF: Final = {
    "equation": ("公式", "方程", "等式", "式", "eq"),
    "figure": ("图", "fig"),
    "table": ("表", "tab"),
    "section": ("第", "§", "附录", "sec", "app"),
    "algorithm": ("算法", "alg"),
}
_AFTER_NUMBER: Final = re.compile(r"[ \u00a0]*(?:[)）]|小?节|章|部分)")
_WIDE: Final = (
    r"\u2e80-\u2fdf\u3005-\u3007\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff"
    r"\U00020000-\U0003ffff，。、；：？！（）【】《》〈〉「」『』〔〕"
)
#: 汉字与全角标点两侧的空格；中英文之间的间隙由前端样式给出。
_LOOSE: Final = re.compile(rf"(?<=[{_WIDE}])[ \u00a0]+|[ \u00a0]+(?=[{_WIDE}])")
_STARTS_WIDE: Final = re.compile(rf"[{_WIDE}]")
_BREAK: Final = {"type": "break"}
_BLANK: Final = " \u2002\u2003"
#: 占位符互相嵌套的最大层数。
_NESTING: Final = 8


@dataclass(slots=True)
class InlineReader:
    """带着一篇论文的自定义命令、环境和标签表解析行内片段。"""

    macros: Mapping[str, Macro] = field(default_factory=dict)
    labels: Mapping[str, Label] = field(default_factory=dict)
    environments: Mapping[str, EnvSpec] = field(default_factory=dict)
    cites_in_text: bool = False

    def read(
        self, tex: str, ph: Mapping[str, str] | None = None, lang: Lang = "en"
    ) -> list[Inline]:
        """解析一段独立的行内 LaTeX；``ph`` 是译块自带的占位符表。"""
        return self.finish(self.parse(tex, ph), lang)

    def parse(
        self,
        tex: str,
        ph: Mapping[str, str] | None = None,
        equations: Mapping[str, Sequence[str]] | None = None,
        chunks: Mapping[str, Chunk] | None = None,
        counts: Mapping[str, str] | None = None,
    ) -> list[Inline]:
        r"""只还原内容，不写引用文字，供拼进更大的一段后一起收尾。

        ``equations`` 给出公式占位符各行的编号，因为译文可以调换公式的先后，编号只能
        跟着占位符走；``chunks`` 是已经解析好的译块；``counts`` 是论文自己的计数器在
        这里的取值，用来写出 ``\thefinding``。
        """
        table, numbered = dict(ph or {}), equations or {}
        for key in numbered:
            table[key] = self.formula(table[key])
        text = expand(unmask(tex, table, numbered), self.macros)
        for name, value in (counts or {}).items():
            text = re.sub(rf"\\the{name}(?![A-Za-z@])", value, text)
        known = Known(
            table,
            self.labels,
            numbered,
            chunks or {},
            self.environments,
            self.cites_in_text,
        )
        return _merge(parse(Cursor(text, known)))

    def formula(self, tex: str) -> str:
        r"""公式占位符的内容，展开 ``\be … \ee`` 一类的简写，才看得出是哪种环境。

        注释一并去掉：里面的换行会让公式多出一行，编号跟着错位。
        """
        return expand(strip_brace_comments(tex), self.macros)

    def finish(self, parts: list[Inline], lang: Lang) -> list[Inline]:
        """写出引用文字，去掉中文里多余的空格与首尾空格。"""
        self._name_refs(parts, lang)
        if lang == "zh":
            _close_up(parts)
        return trim(parts)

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
            found = [self.labels.get(key) for key in wanted]
            name, numbers, others = ref_text(style, found, lang)
            before, after = _around(parts, index)
            said = _KIND_WORD.search(before)
            if said is None or not _fits(said[0], next(filter(None, found), None)):
                part["text"] = named(name, numbers) + others
                continue
            closing = _AFTER_NUMBER.match(after)
            tail = closing[0] if closing and _closes(said[0], closing[0]) else ""
            part["text"] = f"{said[0]}{numbers}{tail}{others}"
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


def _fits(word: str, label: Label | None) -> bool:
    """「提示格式（3）」末字碰巧也是叫法；与标签的种类对不上就不算叫法。"""
    start = word.lower()
    said = next((kind for kind, w in _KIND_OF.items() if start.startswith(w)), None)
    return label is None or said in {None, label.kind}


def _closes(opening: str, closing: str) -> bool:
    """后面的「节」或右括号与前面的「第」或左括号成对，才并进引用。"""
    if closing.strip()[0] in ")）":
        return opening.rstrip()[-1:] in {"(", "（"}
    return opening.startswith("第")


def unmask(tex: str, ph: Mapping[str, str], keep: Container[str]) -> str:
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


def trim(parts: list[Inline]) -> list[Inline]:
    """去掉首尾的空格、换行与空片段。"""
    parts = [part for part in parts if part]
    while parts and (parts[0] == _BREAK or not str(parts[0]).strip(_BLANK)):
        del parts[0]
    while parts and (parts[-1] == _BREAK or not str(parts[-1]).strip(_BLANK)):
        del parts[-1]
    if parts and isinstance(parts[0], str):
        parts[0] = parts[0].lstrip(_BLANK)
    if parts and isinstance(parts[-1], str):
        parts[-1] = parts[-1].rstrip(_BLANK)
    return parts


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
    kept = [part for part in parts if _merged(part)]
    for words, run in groupby(kept, key=lambda part: isinstance(part, str)):
        if words:  # 接好再折叠：每接一小段折一次，几万个小段的长文字要几分钟
            out.append(re.sub(r"[ \n\t]+", " ", "".join(map(str, run))))
        else:
            out.extend(run)
    return out


def _merged(part: Inline) -> bool:
    """合并片段里面的文字，返回它还有没有内容。"""
    if isinstance(part, str):
        return bool(part)
    for side in part.keys() & {"before", "after"}:
        part[side] = trim(_merge(part[side]))
    if "children" in part:
        part["children"] = _merge(part["children"])
        return bool(part["children"]) or part["type"] == "ref"
    return True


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
