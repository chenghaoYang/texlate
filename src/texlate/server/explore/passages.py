r"""译本里的段落：供提问检索与选页，也供星图说明一篇为什么引用另一篇。

``dual.json`` 用 ``[[CITE_3]]``、``[[MATH_7]]`` 一类占位符代替 TeX 命令，这里还原成
能读的文字。页码是原文 PDF 的，取自阅读器的定位缓存；没有定位的段落沿用同一文件里
的上一段。
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache
from typing import TYPE_CHECKING, Any, Final

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping
    from pathlib import Path

_MARK = re.compile(r"\[\[([A-Z]+)_\d+\]\]")
_CITE = re.compile(
    r"\\[a-z]*cite[a-z]*\*?\s*(?:\[[^\]]*\]\s*)*\{([^}]*)\}", re.IGNORECASE
)
#: 不带参数的自定义命令，例如作者给方法起名用的 ``\\ours{}``
_NAME = re.compile(r"\\[a-zA-Z]+\s*(?:\{\})?\s*")
_COMMAND = re.compile(r"\\([a-zA-Z]+)\*?\s*")
_SENTENCE = re.compile(r"[^。！？；]+[。！？；]?")
#: 展示用的一句话：太短说不清，太长读不完
_SHORT, _LONG = 14, 88

#: 常见数学命令的可读写法；其余命令直接去掉反斜杠
_SYMBOLS: Final = {
    "times": "×",
    "cdot": "·",
    "pm": "±",
    "approx": "≈",
    "sim": "~",
    "le": "≤",
    "leq": "≤",
    "ge": "≥",
    "geq": "≥",
    "neq": "≠",
    "ne": "≠",
    "to": "→",
    "rightarrow": "→",
    "infty": "∞",
    "in": "∈",
    "sum": "Σ",
    "prod": "Π",
    "partial": "∂",
    "nabla": "∇",
    "ldots": "…",
    "dots": "…",
    "cdots": "…",
    "alpha": "α",
    "beta": "β",
    "gamma": "γ",
    "delta": "δ",
    "Delta": "Δ",
    "epsilon": "ε",
    "varepsilon": "ε",
    "eta": "η",
    "theta": "θ",
    "lambda": "λ",
    "mu": "μ",
    "pi": "π",
    "rho": "ρ",
    "sigma": "σ",
    "tau": "τ",
    "phi": "φ",
    "varphi": "φ",
    "omega": "ω",
    "Omega": "Ω",
}
_LAYOUT = """left right big Big bigl bigr mathrm mathbf mathcal mathbb mathit mathsf
text textrm textbf textit textsc texttt emph operatorname boldsymbol bm quad qquad
displaystyle limits underline noindent paragraph small xspace"""
_DROPPED = frozenset(_LAYOUT.split())


@dataclass(frozen=True, slots=True)
class Passage:
    """译本里的一段。``section`` 是所在小节的译名，``page`` 是原文页码。"""

    seq: int
    kind: str
    section: str
    en: str
    zh: str
    page: int | None = None


def read_passages(dual: Path) -> list[Passage]:
    """按译本顺序读出全部段落；译本缺失或损坏时为空。"""
    pages = _pages(dual)
    out: list[Passage] = []
    source, section, page = "", "", None
    for chunk in _chunks(dual):
        if chunk["src_file"] != source:
            source, page = chunk["src_file"], None
        marks = chunk.get("ph") or {}
        en, zh = readable(chunk.get("en"), marks), readable(chunk.get("zh"), marks)
        page = pages.get(str(chunk["seq"]), page)
        if chunk["kind"] == "section_title":
            section = zh or en
        out.append(Passage(chunk["seq"], chunk["kind"], section, en, zh, page))
    return out


@lru_cache(maxsize=512)
def citing_sentences(dual: Path, _version: int) -> Mapping[str, str]:
    r"""正文引用每篇文献时说的那句话，键为小写的 ``\cite`` 键名。

    同一篇被引用多次时，取引用最专一、长短合适的一句。``_version`` 是译本修订号，
    重新发布后不再使用旧结果。
    """
    best: dict[str, tuple[float, str]] = {}
    for chunk in _chunks(dual):
        if chunk["kind"] != "para":
            continue
        for keys, score, text in _citations(chunk):
            for key in keys:
                if key not in best or score > best[key][0]:
                    best[key] = (score, text)
    return {key: text for key, (_, text) in best.items()}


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


def _chunks(dual: Path) -> list[dict[str, Any]]:
    try:
        return list(json.loads(dual.read_text(encoding="utf-8"))["chunks"])
    except (OSError, ValueError, KeyError, TypeError):
        return []


def _citations(chunk: dict[str, Any]) -> Iterator[tuple[list[str], float, str]]:
    marks = chunk.get("ph") or {}
    for match in _SENTENCE.finditer(chunk.get("zh") or ""):
        raw = match[0]
        cited = [
            key.strip().lower()
            for tag in _MARK.finditer(raw)
            for found in _CITE.finditer(marks.get(tag[0], ""))
            for key in found[1].split(",")
        ]
        if not cited:
            continue
        text = readable(raw, marks)
        if len(text) > _LONG:
            text = readable(_clause(raw), marks)
        text = text.rstrip("，；：")
        if _SHORT <= len(text) <= _LONG and _reads_alone(raw, text, marks):
            vague = text[0] in "其该这它此并且而但也还则(（"
            yield cited, len(text) / _LONG - len(set(cited)) - vague, text


def _reads_alone(raw: str, text: str, marks: Mapping[str, str]) -> bool:
    """单独拿出来也读得通：不指向图表，括号成对，去掉命令后不缺成分。"""
    # 自定义命令多半是方法名；「沿用 Smith 等人的做法」里的人名也是一处引用。
    names = any(
        tag[1] in {"CMD", "MACRO"} and _NAME.fullmatch(marks.get(tag[0], ""))
        for tag in _MARK.finditer(raw)
    )
    people = re.search(r"[由与和在以为对将从如按]~?\s*\[\[CITE_\d+\]\]\s*[一-鿿]", raw)
    return not (
        names or people or "[[REF_" in raw or text.count("（") != text.count("）")
    )


def _clause(raw: str) -> str:
    """长句只留引用所在的分句及其前后，凑到合适的长度为止。"""
    parts = re.split(r"(?<=[，：])", raw)
    at = next((i for i, part in enumerate(parts) if "[[CITE_" in part), len(parts) // 2)
    low = high = at
    size = len(_MARK.sub("", parts[at]))
    while True:
        after = high + 1 < len(parts)
        step = high + 1 if after else low - 1
        if step < 0 or size + len(_MARK.sub("", parts[step])) > _LONG - 8:
            return "".join(parts[low : high + 1]).rstrip("，：")
        size += len(_MARK.sub("", parts[step]))
        low, high = min(low, step), max(high, step)


def readable(text: str | None, marks: Mapping[str, str]) -> str:
    """把占位符与 TeX 命令换成能读的文字；引用、编号和注释直接去掉。"""
    if not text:
        return ""

    def fill(match: re.Match[str]) -> str:
        value = marks.get(match[0], "")
        shown = {"MATH", "DMATH", "VERB", "CMD"}
        return "" if match[1] not in shown or _NAME.fullmatch(value) else _plain(value)

    text = _plain(_MARK.sub(fill, text))
    text = re.sub(r"[(（]\s*[;；,，]*\s*[)）]", "", text)
    text = re.sub(r"\s+(?=[，。；：、！？）])|(?<=[一-鿿])\s+(?=[一-鿿])", "", text)
    return " ".join(text.split())


def _plain(text: str) -> str:
    text = re.sub(r"\\([%&#$_{}])", r"\1", text)
    text = _COMMAND.sub(
        lambda m: "" if m[1] in _DROPPED else _SYMBOLS.get(m[1], m[1] + " "), text
    )
    text = re.sub(r"\\[ ,;:!\\]?", " ", text)
    return text.replace("---", "——").translate(_SYNTAX)


_SYNTAX: Final = str.maketrans({"~": " ", "$": None, "{": None, "}": None})

__all__ = ["Passage", "citing_sentences", "read_passages", "readable"]
