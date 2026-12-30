r"""译本里的段落：原文与译文对照，带所在小节和原文页码。

``dual.json`` 用 ``[[CITE_3]]``、``[[MATH_7]]`` 一类占位符代替 TeX 命令，这里还原成
能读的文字。作者常给自己的方法定义一条命令（``\ours{}``），它印出来是什么要到源码里
查。页码是原文 PDF 的，取自阅读器的定位缓存；没有定位的段落沿用同一文件里的上一段。
"""

from __future__ import annotations

import json
import re
from contextlib import suppress
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import TYPE_CHECKING, Any, Final

from texlate.server.reading.fragments import understands
from texlate.server.reading.inline import InlineReader, plain
from texlate.server.reading.limits import TooComplexError, time_limit
from texlate.server.reading.paper import own_macros
from texlate.server.reading.source import load_source

if TYPE_CHECKING:
    from collections.abc import Mapping

MARK = re.compile(r"\[\[([A-Z]+)_\d+\]\]")
#: 不带参数的自定义命令，例如作者给方法起名用的 ``\\ours{}``
BARE_COMMAND = re.compile(r"\\([a-zA-Z]+)\s*(?:\{\})?\s*")
_COMMAND = re.compile(r"\\([a-zA-Z]+)\*?\s*")
_FRACTION = re.compile(r"\\(?:[dtc]|nice)?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}")
#: 参数不是正文的命令，连参数一起去掉
_SILENT = re.compile(
    r"\\(?:begin|end|label|(?:text|page)?color|href|url|[hv]space|input|(?:eq|page)?ref)"
    r"\*?\s*\{[^{}]*\}"
)
#: 其余带参数的命令只留参数：多半是字体或作者自定义的小标题
_WRAPPER = re.compile(r"\\[a-zA-Z]+\*?\s*\{")
#: 作者常用 ``\vz``、``\vtheta`` 一类命令写粗体向量
_VECTOR = re.compile(r"\\v([a-zA-Z]|alpha|beta|theta|phi|mu|sigma|epsilon)(?![a-zA-Z])")

#: 常见数学命令的可读写法；其余命令直接去掉反斜杠
_NOTATION = """times=× cdot=· pm=± approx=≈ sim=~ simeq=≃ equiv=≡ propto=∝ ast=* star=*
le=≤ leq=≤ leqslant=≤ ge=≥ geq=≥ geqslant=≥ lesssim=≲ gtrsim=≳ ll=≪ gg=≫
neq=≠ ne=≠ to=→ rightarrow=→ leftarrow=← uparrow=↑ downarrow=↓ mapsto=↦
Rightarrow=⇒ implies=⇒ Longrightarrow=⇒ infty=∞ in=∈ notin=∉ subset=⊂
subseteq=⊆ cup=∪ cap=∩ emptyset=∅ varnothing=∅ setminus=∖ sum=Σ prod=Π
int=∫ sqrt=√ partial=∂ nabla=∇ circ=∘ odot=⊙ oplus=⊕ otimes=⊗ mid=|
Vert=‖ langle=⟨ rangle=⟩ lfloor=⌊ rfloor=⌋ lceil=⌈ rceil=⌉ neg=¬ land=∧
lor=∨ forall=∀ exists=∃ triangleq=≜ coloneqq=≔ top=ᵀ dagger=† ddagger=‡ eg=e.g. ie=i.e.
ldots=… dots=… cdots=… ell=ℓ alpha=α beta=β gamma=γ delta=δ epsilon=ε
varepsilon=ε zeta=ζ eta=η theta=θ vartheta=θ kappa=κ lambda=λ mu=μ nu=ν
xi=ξ pi=π rho=ρ sigma=σ tau=τ phi=φ varphi=φ chi=χ psi=ψ omega=ω Gamma=Γ
Delta=Δ Theta=Θ Lambda=Λ Xi=Ξ Pi=Π Sigma=Σ Phi=Φ Psi=Ψ Omega=Ω"""
_SYMBOLS: Final = {
    name: shown
    for name, _, shown in (pair.partition("=") for pair in _NOTATION.split())
}
_LAYOUT = """left right middle big Big bigg Bigg bigl bigr Bigl Bigr biggl biggr mathrm
mathbf mathcal mathbb mathit mathsf mathtt mathbin mathrel mathop text textrm textbf
textit textsc texttt emph operatorname boldsymbol bm bar hat tilde vec dot ddot widehat
widetilde overline underline underbrace substack quad qquad displaystyle limits nolimits
noindent paragraph small footnotesize scriptsize centering raggedright nonumber newline
xspace"""
_DROPPED = frozenset(_LAYOUT.split())
_KNOWN = _DROPPED | _SYMBOLS.keys()
_OWN = re.compile(r"\\([a-zA-Z]+)(?:\{\})?(?![a-zA-Z]|\s*(?:\{|\[(?!\[)))")
_CJK = re.compile(r"[一-鿿]")
#: 数学里要显示出来的花括号先换成这两个字符，免得与 TeX 的分组括号混淆
_BRACES: Final = {r"\{": "\ue000", r"\}": "\ue001"}
#: 一条命令印出来的名字最多这么长；含有公式、花括号的不是名字
_LONGEST_NAME: Final = 60
_NOT_A_NAME = re.compile(r"[$\\{}]")


@dataclass(frozen=True, slots=True)
class Translation:
    """一篇论文已发布的译本，连同它的 LaTeX 源码。

    ``rev`` 是修订号，重新发布后按旧译本读出的结果不再使用。没有源码的论文 ``main``
    为空。
    """

    dual: Path
    rev: int = 0
    base: Path = Path()
    main: str = ""


@dataclass(frozen=True, slots=True)
class Passage:
    """译本里的一段。``section`` 是所在小节的译名，``page`` 是原文页码。"""

    seq: int
    kind: str
    section: str
    en: str
    zh: str
    page: int | None = None


def read_passages(translation: Translation) -> list[Passage]:
    """按译本顺序读出全部段落；译本缺失或损坏时为空。"""
    out: list[Passage] = []
    section = ""
    for chunk in read_chunks(translation):
        marks = chunk.get("ph") or {}
        en, zh = readable(chunk.get("en"), marks), readable(chunk.get("zh"), marks)
        if chunk["kind"] == "section_title":
            section = zh or en
        out.append(Passage(chunk["seq"], chunk["kind"], section, en, zh, chunk["page"]))
    return out


def read_chunks(translation: Translation) -> list[dict[str, Any]]:
    """译本的原始段落，``page`` 是原文页码；译本缺失或损坏时为空，一时读不出来照常报错。

    占位符未还原，但作者自定义的名字已经换成它在论文里印出来的文字。
    """
    try:
        rows = [*json.loads(translation.dual.read_text(encoding="utf-8"))["chunks"]]
    except (FileNotFoundError, ValueError, KeyError, TypeError):
        return []
    names, pages = _own_names(translation), _pages(translation.dual)
    out, source, page = [], "", None
    for row in rows:
        if row["src_file"] != source:
            source, page = row["src_file"], None
        page = pages.get(str(row["seq"]), page)
        marks = row.get("ph") or {}
        texts = {
            side: _spell_out(row[side], marks, names)
            for side in ("en", "zh")
            if row.get(side)
        }
        out.append(row | texts | {"page": page})
    return out


@lru_cache(maxsize=512)
def _own_names(translation: Translation) -> Mapping[str, str]:
    r"""作者自定义的无参命令各印成什么，例如 ``\ours`` → ``ToolGrad``。

    命令里夹着公式、画图或条件判断的读不出名字，不在其中；源码读不完时一个也没有。
    """
    if not translation.main:
        return {}
    base = translation.base.resolve()
    with suppress(TooComplexError), time_limit((base, translation.main)):
        return _printed_names(base, translation.main)
    return {}


def _printed_names(base: Path, main: str) -> dict[str, str]:
    source = load_source(base, main)
    if source is None:
        return {}
    macros = own_macros(source)
    reader = InlineReader(macros)
    shown = {
        name: plain(reader.read(rf"\{name}{{}}"))
        for name, macro in macros.items()
        if not macro.args and not understands(name)
    }
    return {
        name: text
        for name, text in shown.items()
        if 0 < len(text) <= _LONGEST_NAME and not _NOT_A_NAME.search(text)
    }


def _spell_out(text: str, marks: Mapping[str, str], names: Mapping[str, str]) -> str:
    """把一段话里作者自定义的名字换成印出来的文字，占位符里的也算；认不出的不动。"""

    def fill(match: re.Match[str]) -> str:
        value = marks.get(match[0], "")
        command = BARE_COMMAND.fullmatch(value)
        name = names.get(command[1]) if command else None
        return match[0] if name is None else name + " " * value[-1:].isspace()

    if not names:
        return text
    return _OWN.sub(lambda m: names.get(m[1], m[0]), MARK.sub(fill, text))


def _pages(dual: Path) -> dict[str, int]:
    """各段在原文 PDF 里的页码。缺了就算没有：译文 PDF 的页码对不上，不能顶替。"""
    try:
        cached = json.loads(dual.with_name("seqpos.json").read_text(encoding="utf-8"))
        return {
            seq: int(entry["o"]["page"])
            for seq, entry in cached["seqpos"].items()
            if entry.get("o")
        }
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return {}


def readable(text: str | None, marks: Mapping[str, str]) -> str:
    """把占位符与 TeX 命令换成能读的文字；引用、编号和注释直接去掉。"""
    if not text:
        return ""

    def fill(match: re.Match[str]) -> str:
        value = marks.get(match[0], "")
        shown = {"MATH", "DMATH", "VERB", "CMD"}
        return (
            ""
            if match[1] not in shown or BARE_COMMAND.fullmatch(value)
            else _plain(value)
        )

    text = _plain(MARK.sub(fill, text))
    text = re.sub(r"[(（]\s*[;；,，]*\s*[)）]", "", text)
    text = re.sub(r"\s+(?=[，。；：、！？）]|[.,;:!?)](?:\s|$))", "", text)
    text = re.sub(r"(?<=[一-鿿])\s+(?=[一-鿿])", "", text)
    for command, stand_in in _BRACES.items():
        text = text.replace(stand_in, command[1])
    return " ".join(text.split())


def _plain(text: str) -> str:
    for command, stand_in in _BRACES.items():
        text = text.replace(command, stand_in)
    text = re.sub(r"\\([%&#$_])", r"\1", text)
    text = _VECTOR.sub(lambda m: m[1] if len(m[1]) == 1 else f"\\{m[1]} ", text)
    text = _FRACTION.sub(r"\1/\2", _SILENT.sub(" ", text))
    text = _COMMAND.sub(lambda m: _SYMBOLS.get(m[1], m[0]), text)
    text = _WRAPPER.sub("{", text)
    text = _COMMAND.sub(lambda m: "" if m[1] in _DROPPED else m[1] + " ", text)
    text = re.sub(r"\\[ ,;:!\\]?", " ", text)
    dash = "——" if _CJK.search(text) else "—"
    for mark, shown in (("---", dash), ("--", "–"), ("``", "“"), ("''", "”")):
        text = text.replace(mark, shown)
    return text.translate(_SYNTAX)


def hide_names(text: str) -> str:
    """把认不出的无参命令换成占位符：多半是方法名，少了它一句话就缺成分。"""
    return _OWN.sub(lambda m: m[0] if m[1] in _KNOWN else "[[OWN_0]]", text)


_SYNTAX: Final = str.maketrans({"~": " ", "$": None, "{": None, "}": None})

__all__ = [
    "BARE_COMMAND",
    "MARK",
    "Passage",
    "Translation",
    "hide_names",
    "read_chunks",
    "read_passages",
    "readable",
]
