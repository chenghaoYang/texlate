r"""正文引用一篇文献时说的那句话：星图拿它说明两篇论文是什么关系。

说的都是作者的原话，中文界面用译文，不作改写。只取单独拿出来也读得通的句子；
表格、图注里的，一句引了好几篇的，都说明不了两篇之间的关系，不取。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from typing import TYPE_CHECKING, Any, Final

from texlate.server.explore.corpus import cited_keys
from texlate.server.explore.passages import (
    BARE_COMMAND,
    MARK,
    read_chunks,
    read_passages,
    readable,
)

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping
    from pathlib import Path

    from texlate.server.explore.corpus import Corpus

#: 一句话里最多引用几篇
_TOGETHER: Final = 3
#: 原文片段至少这么长，才够在 PDF 里认出是哪一句
_TRACEABLE: Final = 24
_HOLE = re.compile(r"\[\[[A-Z]+_\d+\]\]")
#: 指向图表、公式编号，或带着整行公式
_POINTER = re.compile(r"\[\[(?:REF|DMATH)_")
#: 段首与正文连写的小标题，例如 ``\\textbf{Latent Reasoning.}``
_HEADING = re.compile(r"^(?:\\[a-zA-Z]+\*?\s*)+\{[^{}]*[.:：]\s*\}[~\s]*")


@dataclass(frozen=True, slots=True)
class _Style:
    """一种语言里怎样断句，哪些句子离开上文读不懂，哪些最能说明关系。

    ``low``、``high`` 是适合展示的字数。``missing`` 指引用本身充当了人名或方法名，
    去掉之后句子缺成分。``vague`` 指开头的词要靠上文才知道说的是谁。
    """

    side: str
    sentence: re.Pattern[str]
    low: int
    high: int
    missing: re.Pattern[str]
    vague: re.Pattern[str]
    telling: re.Pattern[str]


_STYLES: Final = {
    "zh": _Style(
        "zh",
        re.compile(r"[^。！？；]+[。！？；]?"),
        14,
        88,
        re.compile(r"[由与和在以为对将从如按]~?\s*\[\[CITE_\d+\]\]\s*[一-鿿]"),
        re.compile(r"[其该这它此并且而但也还则(（]"),
        re.compile(
            r"沿用|遵循|按照|采用|借鉴|启发|基于|扩展|改进|不同于|不同的是|相比|优于"
            r"|超过|基线|局限"
        ),
    ),
    "en": _Style(
        "en",
        re.compile(r"\S.*?(?:[.!?](?=\s+[A-Z\[])|$)", re.DOTALL),
        40,
        200,
        re.compile(
            r"(?:^|\b(?:by|in|of|from|to|with|and|or|see|following|than|as|like|for|on"
            r"|both|while|that)[~\s]*)\[\[CITE_\d+\]\]",
            re.IGNORECASE,
        ),
        re.compile(
            r"(?:this|these|those|they|it|its|their|such|here|however|moreover|also)\b"
            r"|\(",
            re.IGNORECASE,
        ),
        re.compile(
            r"follow|build(?:s|ing)? (?:up)?on|based on|inspired|adopt|extend|unlike"
            r"|in contrast|compared|outperform|baseline|limitation",
            re.IGNORECASE,
        ),
    ),
}


@dataclass(frozen=True, slots=True)
class Said:
    """引用一篇文献时说的一句话。

    ``original`` 是原文里对应的一段，``page`` 是它大致所在的页，供到 PDF 里核对；
    原文里找不到合适的一段时为空。
    """

    text: str
    original: str = ""
    page: int | None = None


def citing_sentences(dual: Path, version: int, lang: str = "zh") -> Mapping[str, str]:
    r"""每篇文献各取一句，键为小写的 ``\cite`` 键名；没有合适句子的文献不在其中。"""
    return {key: said.text for key, said in citations(dual, version, lang).items()}


@lru_cache(maxsize=512)
def citations(dual: Path, _version: int, lang: str) -> Mapping[str, Said]:
    r"""每篇文献各取一句，连同它在原文里的位置，键为小写的 ``\cite`` 键名。

    被引用多次时，取引用最专一、最能说明关系的一句。``_version`` 是译本修订号，
    重新发布后不再使用旧结果。
    """
    style = _STYLES[lang]
    best: dict[str, tuple[float, str, str, dict[str, Any]]] = {}
    for chunk in read_chunks(dual):
        if chunk["kind"] != "para":
            continue
        for keys, score, text, raw in _citations(chunk, style):
            for key in keys:
                if key not in best or score > best[key][0]:
                    best[key] = (score, text, raw, chunk)
    pages = {passage.seq: passage.page for passage in read_passages(dual)}
    return {
        key: Said(text, _original(raw, chunk), pages.get(chunk["seq"]))
        for key, (_, text, raw, chunk) in best.items()
    }


def said_about(corpus: Corpus, key: str, ref: str) -> Said | None:
    """库内论文 ``key`` 引用文献 ``ref`` 时的那句话，按界面语言；没有合适的为空。

    首次读一篇译本约需几十毫秒，在工作线程里用。
    """
    paper, entry = corpus.papers[key], corpus.references_of(key).get(ref)
    if paper.dual is None or entry is None:
        return None
    said = citations(paper.dual, int(paper.row["published_rev"]), corpus.lang)
    return next((said[k.lower()] for k in entry.cite_keys if k.lower() in said), None)


def _original(raw: str, chunk: dict[str, Any]) -> str:
    """原文里引用同一处的那句话，取其中最长的一段。

    角标和公式在 PDF 里是另一种写法，一段话在它们那里断开。
    """
    tags = [tag[0] for tag in MARK.finditer(raw) if tag[1] == "CITE"]
    sentences = (m[0] for m in _STYLES["en"].sentence.finditer(chunk.get("en") or ""))
    said = next((s for s in sentences if any(tag in s for tag in tags)), "")
    parts = (readable(part, {}).strip(" ,;:()") for part in _HOLE.split(said))
    longest = max(parts, key=len)
    return longest if len(longest) >= _TRACEABLE else ""


def _citations(
    chunk: dict[str, Any], style: _Style
) -> Iterator[tuple[set[str], float, str, str]]:
    marks = chunk.get("ph") or {}
    for match in style.sentence.finditer(chunk.get(style.side) or ""):
        raw = _without_heading(match[0].strip(), marks)
        cited = {
            key
            for tag in MARK.finditer(raw)
            for key in cited_keys(marks.get(tag[0], ""))
        }
        if not 0 < len(cited) <= _TOGETHER or not _reads_alone(raw, marks, style):
            continue
        text = readable(raw, marks)
        if len(text) > style.high:
            text = readable(_clause(raw, style.high), marks)
        text = text.rstrip("，；：")
        if style.low <= len(text) <= style.high and _balanced(text):
            score = len(text) / style.high - len(cited)
            score += bool(style.telling.search(text)) / 2
            # 带公式的句子离开上文多半读不懂。
            score -= ("[[MATH_" in raw) / 2
            yield cited, score - bool(style.vague.match(text)), text, raw


def _without_heading(raw: str, marks: Mapping[str, str]) -> str:
    """去掉与正文连写的小标题；作者自定义的标题命令也算。"""
    lead = MARK.match(raw)
    if lead and _HEADING.match(marks.get(lead[0], "")):
        return raw[lead.end() :].lstrip()
    return _HEADING.sub("", raw)


def _reads_alone(raw: str, marks: Mapping[str, str], style: _Style) -> bool:
    """不指向图表，去掉引用与自定义命令之后也不缺成分。"""
    # 不带参数的自定义命令多半是作者给方法起的名字，去掉就不知道说的是谁。
    names = any(
        tag[1] in {"CMD", "MACRO"} and BARE_COMMAND.fullmatch(marks.get(tag[0], ""))
        for tag in MARK.finditer(raw)
    )
    return not (names or _POINTER.search(raw) or style.missing.search(raw))


def _balanced(text: str) -> bool:
    return all(text.count(a) == text.count(b) for a, b in ("（）", "()", "“”"))


def _clause(raw: str, limit: int) -> str:
    """长句只留引用所在的分句及其前后，凑到合适的长度为止。"""
    parts = re.split(r"(?<=[，：])", raw)
    at = next((i for i, part in enumerate(parts) if "[[CITE_" in part), len(parts) // 2)
    low = high = at
    size = len(MARK.sub("", parts[at]))
    while True:
        step = high + 1 if high + 1 < len(parts) else low - 1
        if step < 0 or size + len(MARK.sub("", parts[step])) > limit - 8:
            return "".join(parts[low : high + 1]).rstrip("，：")
        size += len(MARK.sub("", parts[step]))
        low, high = min(low, step), max(high, step)


__all__ = ["Said", "citations", "citing_sentences", "said_about"]
