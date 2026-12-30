"""「成本/时延增益从9×/1.6× 升至728×/320×」：一句话成对说几个量，拆开来一次只说一个。

四个数挤在一句里，读的人得自己拆开再对上。讲其中一个数的故事只留它那一份，别处则说完
一个量再说下一个。斜杠连着的若是几个规模或几档设置（「1B/4B/12B」），说的还是同一个量，
不拆。
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Final

#: 常见的量。中文没有词界，认得它们才知道「成本/时延增益」里成对的是哪两个词
MEASURE: Final = (
    "(?:准确率|精确率|召回率|通过率|成功率|命中率|胜率|精度|加速比|速度|吞吐量|吞吐|成本|花费"
    "|费用|开销|价格|时延|延迟|耗时|时间|显存|内存|能耗|参数量|计算量)"
)
_UNIT: Final = r"(?:×|[xX](?![A-Za-z])|%|倍|个百分点|毫秒|秒|ms|GB|美元)"
_NUMBER: Final = r"[+−-]?\d[\d,]*(?:\.\d+)?"
_NAMES = re.compile(rf"{MEASURE}(?:/{MEASURE})+")
#: 最后一个数后面要有单位，别的可以省；「B=24/48」「温度0/1」是设置，不是结果
_NUMBERS = re.compile(rf"(?:{_NUMBER}\s?{_UNIT}?\s?/\s?)+{_NUMBER}\s?{_UNIT}")
_ENDING = re.compile(rf"{_UNIT}$")
_SENTENCE = re.compile(r"[^。；]+[。；]?")
_CLAUSE_END = re.compile(r"[，。；]|$")


@dataclass(frozen=True, slots=True)
class Strand:
    """成对着说的几个量里的一个：叫什么，排在第几，一共几个。"""

    name: str
    nth: int
    of: int


def strands(text: str) -> list[Strand]:
    """一段话里成对着说的几个量；没有这样说的为空。"""
    for sentence in _SENTENCE.findall(text):
        sizes = {len(_figures(found)) for found in _NUMBERS.findall(sentence)}
        for found in _NAMES.findall(sentence):
            names = found.split("/")
            if len(names) in sizes:
                return [Strand(name, n, len(names)) for n, name in enumerate(names)]
    return []


def alone(text: str, strand: Strand | None) -> str:
    """一段话里只说这一个量；没有把几个量成对着说的地方照旧。"""
    if strand is None:
        return text
    return "".join(_only(sentence, strand) for sentence in _SENTENCE.findall(text))


def apart(text: str) -> str:
    """说完一个量再说下一个；前面说过谁在先，后面没写名字的几个数各自注明。"""
    return "".join(_taken_apart(x, strands(text)) for x in _SENTENCE.findall(text))


def _only(sentence: str, strand: Strand) -> str:
    listed = [names for names in _listed(sentence) if len(names) == strand.of]
    mine = next((names for names in listed if strand.name in names), None)
    if listed and mine is None:
        return sentence
    # 没写名字的，次序和前文一样。
    nth = mine.index(strand.name) if mine else strand.nth
    kept = _NAMES.sub(lambda m: _nth(m[0].split("/"), nth, strand.of) or m[0], sentence)
    kept = _NUMBERS.sub(lambda m: _nth(_figures(m[0]), nth, strand.of) or m[0], kept)
    return kept if kept == sentence else kept.replace("分别", "")


def _taken_apart(sentence: str, known: list[Strand]) -> str:
    found = _NAMES.search(sentence)
    if found is None:
        return _NUMBERS.sub(lambda m: _named(_figures(m[0]), known) or m[0], sentence)
    names = found[0].split("/")
    end = _CLAUSE_END.search(sentence, found.end())
    until = end.start() if end else len(sentence)
    said = sentence[found.end() : until]
    if not any(len(_figures(x)) == len(names) for x in _NUMBERS.findall(said)):
        return sentence
    each = [
        _only(f"{name}{said}", Strand(name, n, len(names)))
        for n, name in enumerate(names)
    ]
    return sentence[: found.start()] + "，".join(each) + sentence[until:]


def _listed(sentence: str) -> list[list[str]]:
    return [found.split("/") for found in _NAMES.findall(sentence)]


def _figures(text: str) -> list[str]:
    """斜杠连着的几个数，省略了单位的补上。"""
    parts = [part.strip() for part in text.split("/")]
    unit = _ENDING.search(parts[-1])
    shared = unit[0] if unit else ""
    return [part if _ENDING.search(part) else f"{part}{shared}" for part in parts]


def _nth(parts: list[str], nth: int, of: int) -> str:
    return parts[nth] if len(parts) == of else ""


def _named(figures: list[str], known: list[Strand]) -> str:
    if len(figures) != len(known):
        return ""
    return "、".join(
        f"{figure}（{strand.name}）"
        for figure, strand in zip(figures, known, strict=True)
    )


__all__ = ["MEASURE", "Strand", "alone", "apart", "strands"]
