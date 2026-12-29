"""拆句子，再从一段介绍里挑哪一句。"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Final, Literal

from texlate.server.explore.text import tokens

if TYPE_CHECKING:
    from collections.abc import Sequence

    type Lang = Literal["zh", "en"]

_HAN: Final = re.compile(r"[一-鿿]")
_SENTENCES: Final = {
    "zh": re.compile(r"[^。！？]+[。！？]?"),
    "en": re.compile(
        r"\S.*?(?:(?<!\be\.g)(?<!\bi\.e)(?<!\bvs)(?<!\bal)(?<!\bcf)(?<!\bFig)(?<!\bSec)"
        r"[.!?](?=\s+[A-Z\"“])|$)",
        re.DOTALL,
    ),
}
#: 说自己做了什么的句子：提出了什么的优先，其次是发现了什么
_WHO: Final = {
    "zh": r"(?:我们|作者|论文|本文|本研究|该(?:方法|框架|研究|工作)|研究(?:人员|者|团队))"
    r".{0,24}?",
    "en": r"\b(?:we|this (?:paper|work|study|report|article))\b.{0,50}?\b",
}
_DID: Final = {
    "zh": (
        re.compile(_WHO["zh"] + r"(?:提出|介绍|开发|设计|构建|推出|引入)"),
        re.compile(_WHO["zh"] + r"(?:发现|证明|展示|分析|研究了|表明)"),
    ),
    "en": (
        re.compile(
            _WHO["en"] + r"(?:propos|present|introduc|develop|design|releas|build)",
            re.IGNORECASE,
        ),
        re.compile(
            _WHO["en"] + r"(?:show|find|stud[iy]|describ|investigat|demonstrat|report"
            r"|argu|ask|analy|explor|evaluat|formali[sz]|establish|reveal|identif)",
            re.IGNORECASE,
        ),
    ),
}
#: 接着上文往下说的句子，和一开头就指着上文的句子，单独拿出来都读不懂
_CONTINUES = re.compile(
    r"^(?:此外|另外|因此|然而|不过|接下来|最后|同时|also|and|but|moreover|furthermore"
    r"|additionally|in addition|however|finally|thus|therefore|hence|then|second)",
    re.IGNORECASE,
)
_POINTS = re.compile(
    r"^(?:[这该其它此并而但也还则却]|我们[又还也]|上述|(?:this|these|those|such|it|they"
    r"|its|their)\b)",
    re.IGNORECASE,
)
#: 简介最多这么长，只取完整的句子
_BRIEF: Final = {"zh": 130, "en": 320}
#: 至少有这么多相同的词，才算在讲同一件事
_RELATED: Final = 3


def lang_of(text: str) -> Lang:
    """一段文字是中文还是英文写的。"""
    return "zh" if _HAN.search(text) else "en"


def sentences(text: str) -> list[str]:
    """逐句拆开，各句带着自己的句号。"""
    whole = " ".join(text.split())
    return [match[0].strip() for match in _SENTENCES[lang_of(text)].finditer(whole)]


def split(text: str, stops: str) -> list[str]:
    """在这几种标点处断开，括号里的不断。"""
    parts, depth = [""], 0
    for ch in text:
        depth += (ch in "（(") - (ch in "）)")
        if ch in stops and depth <= 0:
            parts.append("")
        else:
            parts[-1] += ch
    return [part.strip() for part in parts if part.strip()]


def opening(text: str, limit: int = 0) -> str:
    """开头几个完整的句子，合起来不超过限度；第一句就超了的只取第一句。"""
    lang, out = lang_of(text), ""
    for sentence in sentences(text):
        if out and len(out) + len(sentence) > (limit or _BRIEF[lang]):
            break
        out += ("" if lang == "zh" or not out else " ") + sentence
    return ended(out) if lang == "zh" else out


def stands_alone(sentence: str) -> bool:
    """一句话单独拿出来也读得懂。"""
    return not (_CONTINUES.match(sentence) or _POINTS.match(sentence))


def deed(text: str) -> str:
    """一段介绍里说自己做了什么的那一句，摘要开头常常只是背景；没有这样的句子时为空。"""
    alone = [each for each in sentences(text) if not _CONTINUES.match(each)]
    found = (x for pattern in _DID[lang_of(text)] for x in alone if pattern.search(x))
    return next(found, "")


def main_sentence(text: str) -> str:
    """最能代表一段介绍的一句：说做了什么的，没有就取第一句。"""
    return deed(text) or next(iter(sentences(text)), "")


def ended(text: str) -> str:
    """补上句号。"""
    return text if text[-1] in "。！？" else f"{text}。"


def closest(about: str, texts: Sequence[str]) -> str:
    """几段话里和 ``about`` 讲同一件事的一段：相同的词最多，又不能太少。"""
    words = set(tokens(about))
    shared = {text: len(words & set(tokens(text))) for text in texts}
    best = max(shared, key=lambda text: shared[text], default="")
    return best if shared.get(best, 0) >= _RELATED else ""


__all__ = [
    "closest",
    "deed",
    "ended",
    "lang_of",
    "main_sentence",
    "opening",
    "sentences",
    "split",
    "stands_alone",
]
