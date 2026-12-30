"""编号对象的叫法：「图 3」「Figure 3」「第 2 节」「引理 4」，以及引用处显示的文字。"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Final, Literal

if TYPE_CHECKING:
    from collections.abc import Sequence

type Lang = Literal["en", "zh"]


@dataclass(frozen=True, slots=True)
class Label:
    """可被引用的位置。

    ``kind`` 为 section、equation、figure、table、algorithm、listing、sub、item 或
    theorem；定理类对象，以及论文自己添的浮动体，具体叫法（Lemma、Prompt……）记在
    ``name``。
    """

    kind: str
    number: str
    at: int
    name: str = ""


_NAMES: Final = {
    "figure": ("Figure", "图"),
    "sub": ("Figure", "图"),
    "table": ("Table", "表"),
    "algorithm": ("Algorithm", "算法"),
    "listing": ("Listing", "代码"),
    "equation": ("Eq.", "式"),
    "section": ("Section", "第…节"),
    "item": ("Item", "第…项"),
    "appendix": ("Appendix", "附录"),
}
_THEOREMS_ZH: Final = {
    "theorem": "定理",
    "lemma": "引理",
    "proposition": "命题",
    "corollary": "推论",
    "definition": "定义",
    "remark": "注记",
    "assumption": "假设",
    "example": "例",
    "claim": "断言",
    "conjecture": "猜想",
    "observation": "观察",
    "property": "性质",
    "fact": "事实",
    "hypothesis": "假说",
    "condition": "条件",
    "problem": "问题",
    "question": "问题",
    "notation": "记号",
    "note": "注",
    "principle": "原则",
    "finding": "发现",
    "takeaway": "要点",
    "exercise": "练习",
    "proof": "证明",
}
#: 只显示编号的引用命令；其余（``\cref``、``\autoref`` 等）连同叫法一起显示。
_BARE: Final = frozenset({"ref", "subref", "labelcref", "pageref", "cpageref", "vref"})


def theorem_name(title: str, lang: Lang) -> str:
    """定理类环境的显示名；没有通用译名的保留原文。"""
    return _THEOREMS_ZH.get(title.strip().lower(), title) if lang == "zh" else title


def kind_name(kind: str, lang: Lang) -> str:
    """图、表、算法等的叫法。"""
    return _NAMES[kind][lang == "zh"]


def _name(label: Label, lang: Lang) -> str:
    if label.kind == "theorem":
        return theorem_name(label.name, lang)
    lettered = label.kind == "section" and label.number[:1].isalpha()
    return kind_name("appendix" if lettered else label.kind, lang)


def ref_text(style: str, labels: Sequence[Label | None], lang: Lang) -> tuple[str, str]:
    r"""引用处显示的（叫法，编号）；``\ref`` 一类只显示编号的命令，叫法为空。"""
    # 几个标签里只有个别找不到时略去它们，全找不到才写问号
    shown = []
    for label in [label for label in labels if label] or labels:
        number = label.number if label else ""
        equation = label is not None and label.kind == "equation"
        bracket = number and (style == "eqref" or (equation and style not in _BARE))
        shown.append(f"({number})" if bracket else number or "?")
    numbers = ("、" if lang == "zh" else ", ").join(shown)
    first = next((label for label in labels if label), None)
    if first is None or style in _BARE or style == "eqref":
        return "", numbers
    return _name(first, lang), numbers


def named(name: str, numbers: str) -> str:
    """拼出「图 3」「Figure 3」「第 3 节」。"""
    before, _, after = name.partition("…")
    return f"{before} {numbers} {after}".strip()
