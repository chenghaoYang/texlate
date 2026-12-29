r"""正文引用一篇文献时说的那句话：星图拿它说明两篇论文是什么关系。

说的都是作者的原话，中文界面用译文，不作改写。只取单独拿出来也读得通的句子；
表格、图注里的，一句引了好几篇的，都说明不了两篇之间的关系，不取。
"""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass
from functools import lru_cache
from typing import TYPE_CHECKING, Any, Final

from texlate.server.explore.passages import (
    BARE_COMMAND,
    MARK,
    hide_names,
    read_chunks,
    read_passages,
    readable,
)
from texlate.server.explore.references import cited_keys

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping
    from pathlib import Path

    from texlate.server.explore.corpus import Corpus

#: 一句话里最多引用几篇
_TOGETHER: Final = 3
#: 原文片段至少这么长，才够在 PDF 里认出是哪一句
_TRACEABLE: Final = 24
_HOLE = re.compile(r"(\[\[[A-Z]+_\d+\]\])")
#: 方法名的写法：大小写混排、连着大写或带数字，例如 ``AutoGaze``、``SPIN``、``Mem0``
_NAMED = re.compile(r"(?=.*[A-Z])(?=.*(?:[a-z][A-Z]|[A-Z]{2}|\d))[A-Za-z][\w.+-]+\w")
#: ``APIs``、``GANs`` 是一类东西，不是哪一篇的名字
_KIND = re.compile(r"[A-Z]{2,}s")
#: 两种语言里写法一样的东西：数字、名字
_FACT = re.compile(r"\d+(?:\.\d+)?|[A-Za-z]{3,}")
#: 指向图表、公式编号，或带着整行公式
_POINTER = re.compile(r"\[\[(?:REF|DMATH)_")
#: 英文的句号；``et al.``、``vs.`` 一类缩写不算
_STOP = r"(?<!\bal)(?<!\bvs)(?<!\bcf)(?<!\be\.g)(?<!\bi\.e)(?<!\bFig)(?<!\bEq)[.!?]"
#: 段首与正文连写的小标题，例如 ``\\textbf{Latent Reasoning.}``
_HEADING = re.compile(r"^(?:\\[a-zA-Z]+\*?\s*)+\{[^{}]*[.:：]\s*\}[~\s]*")


@dataclass(frozen=True, slots=True)
class _Style:
    """一种语言里怎样断句，哪些句子离开上文读不懂，哪些最能说明关系。

    ``low``、``high`` 是适合展示的字数，``entire`` 只认写到句号的整句。``missing`` 指引用
    本身充当了人名或方法名，去掉之后句子缺成分。``vague`` 指开头的词要靠上文才知道说的
    是谁，``back`` 是句中任何一处指着前一句说的话。
    """

    side: str
    sentence: re.Pattern[str]
    entire: re.Pattern[str]
    low: int
    high: int
    missing: re.Pattern[str]
    vague: re.Pattern[str]
    back: re.Pattern[str]
    telling: re.Pattern[str]


_STYLES: Final = {
    "zh": _Style(
        "zh",
        re.compile(r"[^。！？；]+[。！？；]?"),
        re.compile(r"[^。！？]+[。！？]"),
        14,
        88,
        re.compile(
            r"(?:^|[，：；由与和在以为对将从如按于循用鉴照])~?\s*\[\[CITE_\d+\]\]\s*[一-鿿]"
        ),
        re.compile(r"[其该这它此并且而但也还则(（]"),
        re.compile(r"这一|这种|这些|这使|这表明|上述|二者|前者|后者"),
        re.compile(
            r"沿用|遵循|按照|采用|借鉴|启发|基于|扩展|改进|不同于|不同的是|相比|优于"
            r"|超过|基线|局限"
        ),
    ),
    "en": _Style(
        "en",
        re.compile(rf"\S.*?(?:{_STOP}(?=\s+[A-Z\[])|$)", re.DOTALL),
        re.compile(rf"\S.*?{_STOP}(?=\s+[A-Z\[]|\s*$)", re.DOTALL),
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
        re.compile(r"\b(?:this|these|the (?:former|latter))\b", re.IGNORECASE),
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

    ``text`` 放得进一行，长句只留引用所在的几个分句。照录原话时用 ``whole``，它是界面
    语言里没有截短的整句，``original`` 是原文里同样的一句；有一边读不全时两者都为空。
    ``trace`` 是原文中足以在 PDF 里认出它的一段，``page`` 是大致所在的页；没有这样一段时
    ``trace`` 为空。``called`` 是紧挨着角标、写法像方法名的词，可能是对那篇文献的称呼，
    也可能只是 ``RLHF`` 这样的通称。``weight`` 是这句话多能说明两篇的关系，越大越好；
    ``alone`` 表示这句话只引用了这一篇。
    """

    text: str
    whole: str = ""
    original: str = ""
    trace: str = ""
    page: int | None = None
    called: str = ""
    weight: float = 0
    alone: bool = True


def citing_sentences(dual: Path, version: int, lang: str = "zh") -> Mapping[str, str]:
    r"""每篇文献各取一句，键为小写的 ``\cite`` 键名；没有合适句子的文献不在其中。"""
    return {key: said[0].text for key, said in mentions(dual, version, lang).items()}


@lru_cache(maxsize=512)
def mentions(dual: Path, _version: int, lang: str) -> Mapping[str, tuple[Said, ...]]:
    r"""正文引用每篇文献时说的各句话，键为小写的 ``\cite`` 键名。

    引用最专一、最能说明关系的一句在前。``_version`` 是译本修订号，重新发布后不再使用
    旧结果。
    """
    style = _STYLES[lang]
    pages = {passage.seq: passage.page for passage in read_passages(dual)}
    found: dict[str, list[Said]] = defaultdict(list)
    for chunk in read_chunks(dual):
        if chunk["kind"] != "para":
            continue
        for tags, score, text in _citations(chunk, style):
            alone = len({key for keys in tags.values() for key in keys}) == 1
            for tag, keys in tags.items():
                original, whole = _entire(tag, chunk, lang)
                trace, called = _trace(tag, chunk)
                page = pages.get(chunk["seq"])
                said = Said(
                    text, whole, original, trace, page, called, score, alone=alone
                )
                for key in keys:
                    found[key].append(said)
    return {
        key: tuple(sorted(said, key=lambda one: -one.weight))
        for key, said in found.items()
    }


def everything_about(corpus: Corpus, key: str, ref: str) -> list[Said]:
    """库内论文 ``key`` 引用文献 ``ref`` 时说的各句话，按界面语言，最能说明关系的在前。

    首次读一篇译本约需几十毫秒，在工作线程里用。
    """
    paper, entry = corpus.papers[key], corpus.references_of(key).get(ref)
    if paper.dual is None or entry is None:
        return []
    said = mentions(paper.dual, int(paper.row["published_rev"]), corpus.lang)
    # 同一篇文献可能以两个键名各引一次。
    found = {one for cite in entry.cite_keys for one in said.get(cite.lower(), ())}
    return sorted(found, key=lambda one: (-one.weight, one.text))


def said_about(corpus: Corpus, key: str, ref: str) -> Said | None:
    """库内论文 ``key`` 引用文献 ``ref`` 时最能说明关系的那句话；没有合适的为空。"""
    return next(iter(everything_about(corpus, key, ref)), None)


def _entire(tag: str, chunk: dict[str, Any], lang: str) -> tuple[str, str]:
    """带着这个角标的整句，原文的和界面语言的；有一边读不全就都为空。

    指着前一句说的（「这一得分超过了……」）连前一句一起取。
    """
    marks, styles = chunk.get("ph") or {}, [_STYLES["en"], _STYLES[lang]]
    rows = [_sentence_with(tag, chunk, style) for style in styles]
    if any(style.back.search(row[-1]) for style, row in zip(styles, rows, strict=True)):
        # 两种语言断句不一定相同，前一句里有同样的数字或名字才是同一句。
        shared = [{*_FACT.findall(row[0])} for row in rows]
        if not shared[0] & shared[1]:
            return "", ""
    else:
        rows = [row[-1:] for row in rows]
    said = []
    for style, row in zip(styles, rows, strict=True):
        if row[0][:1].islower() or not all(
            raw and _reads_alone(raw, marks, style) for raw in row
        ):
            return "", ""
        space = "" if style.side == "zh" else " "
        said.append(space.join(readable(raw, marks) for raw in row))
    return said[0], said[1]


def _sentence_with(tag: str, chunk: dict[str, Any], style: _Style) -> list[str]:
    """带着这个角标的整句和它的前一句；没有的为空。"""
    marks, text = chunk.get("ph") or {}, hide_names(chunk.get(style.side) or "")
    rows = ["", *style.entire.findall(text)]
    at = next((i for i, raw in enumerate(rows) if tag in raw), 0)
    found = [rows[at - 1], rows[at]] if at else ["", ""]
    return [_without_heading(raw.strip(), marks) for raw in found]


def _trace(tag: str, chunk: dict[str, Any]) -> tuple[str, str]:
    """原文里带着同一个角标的那句话，其中说它做了什么的一段，和对它的称呼。

    角标和公式在 PDF 里是另一种写法，一段话在它们那里断开。角标跟在名字后面时
    （``SPC [1] trains …``），说的事在角标之后，否则在角标之前。
    """
    marks, text = chunk.get("ph") or {}, hide_names(chunk.get("en") or "")
    sentences = (m[0] for m in _STYLES["en"].sentence.finditer(text))
    raw = _without_heading(next((x for x in sentences if tag in x), "").strip(), marks)
    parts = _HOLE.split(raw)
    if tag not in parts:
        return "", ""
    texts = [readable(part, {}).strip(" ,;:()") for part in parts]
    at = parts.index(tag)
    before, after = texts[at - 1], texts[at + 1]
    last = before[before.rfind(" ") + 1 :].strip("()")
    beside = (after, before) if last[:1].isupper() else (before, after)
    rest = sorted(texts[::2], key=len, reverse=True)
    trace = next((x for x in (*beside, *rest) if len(x) >= _TRACEABLE), "")
    named = _NAMED.fullmatch(last) and not _KIND.fullmatch(last)
    return trace, last if named else ""


def _citations(
    chunk: dict[str, Any], style: _Style
) -> Iterator[tuple[dict[str, list[str]], float, str]]:
    """一段里引用了文献、又能单独拿出来的句子：各角标引用了谁，分数，和文字。"""
    marks, told = chunk.get("ph") or {}, hide_names(chunk.get(style.side) or "")
    for match in style.sentence.finditer(told):
        raw = _without_heading(match[0].strip(), marks)
        tags = {
            tag[0]: keys
            for tag in MARK.finditer(raw)
            if (keys := cited_keys(marks.get(tag[0], "")))
        }
        cited = {key for keys in tags.values() for key in keys}
        if not 0 < len(cited) <= _TOGETHER or not _reads_alone(raw, marks, style):
            continue
        text = readable(raw, marks)
        if len(text) > style.high:
            text = readable(_clause(raw, style.high), marks)
        text = text.rstrip("，；：")
        if style.side == "zh" and text[-1:] not in "。！？":
            text += "。"
        if style.low <= len(text) <= style.high and _balanced(text):
            score = len(text) / style.high - len(cited)
            score += bool(style.telling.search(text)) / 2
            # 带公式的句子离开上文多半读不懂。
            score -= ("[[MATH_" in raw) / 2
            yield tags, score - bool(style.vague.match(text)), text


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
        tag[1] == "OWN"
        or (
            tag[1] in {"CMD", "MACRO"} and BARE_COMMAND.fullmatch(marks.get(tag[0], ""))
        )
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


__all__ = ["Said", "citing_sentences", "everything_about", "mentions", "said_about"]
