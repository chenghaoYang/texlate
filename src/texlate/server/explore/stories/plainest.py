"""从一篇论文的几种说法里，挑没读过它的人也看得懂的一句。

精读的结论有判断，却常常夹着术语；摘要和一句话总结好懂些，又常常只在讲背景。这里按
说清了什么、夹了多少外文来比。
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import width
from texlate.server.explore.numerals import numerals
from texlate.server.explore.stories.retelling import MADE, retold
from texlate.server.explore.stories.sentences import (
    deed,
    ended,
    lang_of,
    sentences,
    split,
    stands_alone,
)

if TYPE_CHECKING:
    from collections.abc import Collection, Iterator, Sequence

_WORD: Final = r"[A-Za-z][A-Za-z0-9.+-]+"
_BRACKETS = re.compile(r"（[^（）]*）|\([^()]*\)")
#: 不必解释的缩写
_COMMON: Final = frozenset(
    ("ai", "ml", "rl", "llm", "llms", "gpu", "cpu", "api", "sql", "3d", "2d")
)
#: 夹在中文里的外文词各有多难懂：专名、普通英文词、没解释的缩写
_PROPER, _ENGLISH, _ACRONYM = 1, 2, 3
#: 同样好懂时先说测到了多少，再是有数字的结论、它是什么、比谁强，最后是没有数字的结论
_RESULT, _VERDICT, _DEED, _BETTER, _ADVICE = 0, 1, 1, 1, 2
#: 只有寥寥几个字的介绍等于没说；只提了个问题，或者还在讲背景的，也不如说做了什么的
_THIN, _EMPTY, _ASKED = 24, 2, 1
_ASKS = re.compile(r"如何|能否|是否|怎样")
#: 一条结果、一句介绍最多这么宽，以汉字计
_RESULT_WIDTH, _DEED_WIDTH = 48, 72
#: 结果句：说了提高或降低多少，或者比谁强
_MEASURED = re.compile(
    r"(?:提[高升]|增[加至]|降[低至到]|减少|下降|缩短|节省|高出|快)[^，]{0,12}?"
    r"(?:\d|百分之|[一两三]个数量级|一半)"
)
_WINS = re.compile(r"优于|胜过|媲美|超过")
#: 「实验表明，」「值得注意的是，」不说也行
_LEAD_IN = re.compile(
    r"^(?:.{0,60}?(?:实验|结果|研究|评估|分析)(?:结果)?(?:表明|显示|证明|发现)"
    r"|值得注意的是|具体而言|具体来说|总体而言|综合来看)，"
)
#: 接在后面的另一条结果可以不说；转折和代价不能不说
_TURNS = re.compile(r"^(?:但|不过|然而|却|而|只是|代价|除|尽管|虽然)")
_ANOTHER = re.compile(r"^(?:并且|而且|同时|并|且)")
#: 「既……，又……」「不仅……，还……」要说就说全
_PAIRED = re.compile(r"既|不仅|不但|不只|一方面")
#: 离开上文就不知道指什么；一条条列出来的，单拿一条也说不清
_POINTS_BACK = re.compile(
    r"这[一两几]?[条种个些项类]|这一|上述|二者|两者|前者|后者|其中|[（(]\d[)）]"
)
_ITSELF = re.compile(r"该(?:方法|框架|系统|模型|智能体|工作)")
_NAMELESS: Final = "文中的办法"
_FORMULA = re.compile(r"[$\\]")


def plainest(told: str, texts: Sequence[str], title: str, name: str) -> str:
    """说清一篇论文的一句中文，没读过它的人也看得懂。

    ``told`` 是精读的结论，有判断，却常常夹着术语，或者只说谁该读它；``texts`` 是手头的
    几段中文介绍。都有时取好懂的。``name`` 是论文给自己起的名字，没有时为空。
    """
    texts = [text for text in texts if text and lang_of(text) == "zh"]
    own = {word.lower() for word in re.findall(_WORD, title)}
    named = rf"{MADE}\s?({_WORD})"
    own |= {word.lower() for text in texts for word in re.findall(named, text)}
    options = [option for text in texts for option in _results(text, title, name, own)]
    options += [(_VERDICT, told)] if numerals(told) else []
    options += [option for text in texts for option in _deeds(text, title, own)]
    options += [(_ADVICE, told)] if told else []

    def hardness(option: tuple[int, str]) -> tuple[int, int]:
        rank, line = option
        return rank + jargon(line, own), rank

    return min(options, key=hardness)[1] if options else ""


def jargon(text: str, own: Collection[str] = ()) -> int:
    """一句中文里夹了多少外文术语；括号里的补充和论文自己的名字 ``own`` 不算。"""
    total = 0
    for word in set(re.findall(_WORD, _BRACKETS.sub("", text))):
        if word.lower().strip(".-") in _COMMON or word.lower() in own:
            continue
        letters = re.sub(r"[^A-Za-z]", "", word)
        total += (
            _ENGLISH
            if letters.islower()
            else _ACRONYM
            if letters.isupper()
            else _PROPER
        )
    return total


def _deeds(text: str, title: str, own: Collection[str]) -> Iterator[tuple[int, str]]:
    """介绍里说做了什么的那一句，和开头一句：开头可能还在讲背景，或者只提了个问题。"""
    did = deed(text)
    for sentence in dict.fromkeys(filter(None, (did, next(iter(sentences(text)), "")))):
        line = _shortened(retold(sentence))
        if not line:
            continue
        clear = sentence == did or _mentions(line, title, own)
        rank = _DEED if clear and not _ASKS.search(line) else _DEED + _ASKED
        yield rank + (_EMPTY if width(line) < _THIN else 0), line


def _results(
    text: str, title: str, name: str, own: Collection[str]
) -> Iterator[tuple[int, str]]:
    """介绍里说测到了什么、单独拿出来也知道在说谁的句子，一句只留一条结果。"""
    before, main = "", deed(text)
    for sentence in sentences(text):
        # 「该方法」指的是上一句刚提出的那个，或者论文起了名字的那个。
        known = bool(name) or before == main
        before = sentence
        for part in split(sentence.replace("——", "；"), "；。"):
            line, itself = _LEAD_IN.sub("", part), False
            if known and _ITSELF.search(line):
                line, itself = _ITSELF.sub(name or _NAMELESS, line, count=1), True
            line = _one_result(line)
            if (
                line
                and stands_alone(line)
                and not _POINTS_BACK.search(line)
                and not _FORMULA.search(line)
                and (itself or _mentions(line, title, own))
            ):
                yield (
                    _RESULT if _MEASURED.search(line) else _BETTER,
                    ended(retold(line)),
                )


def _one_result(line: str) -> str:
    """只留头一条结果，后面并列的几条去掉；说的不是结果、或者去不得时为空。"""
    clauses = split(line, "，")
    said = _MEASURED if _MEASURED.search(line) else _WINS
    first = next((i for i, clause in enumerate(clauses) if said.search(clause)), None)
    if first is None:
        return ""
    keep = first + 1
    while keep < len(clauses) and not _ANOTHER.match(clauses[keep]):
        if width("，".join(clauses[: keep + 1])) > _RESULT_WIDTH:
            break
        keep += 1
    kept, dropped = "，".join(clauses[:keep]), clauses[keep:]
    halved = dropped and _PAIRED.search(kept)
    if width(kept) > _RESULT_WIDTH or halved or any(map(_TURNS.match, dropped)):
        return ""
    return kept


def _mentions(line: str, title: str, own: Collection[str]) -> bool:
    """点了论文的名：它自己起的名字，或者中文题目里连着的四个字。"""
    if any(word.lower() in own for word in re.findall(_WORD, line)):
        return True
    runs = re.findall(r"[一-鿿]{4,}", title)
    return any(run[i : i + 4] in line for run in runs for i in range(len(run) - 3))


def _shortened(line: str) -> str:
    """太长的介绍只留开头几个分句；剩不下、一开头就指着上文或夹着公式的不要。"""
    head = line.partition("，")[0]
    if not line or _POINTS_BACK.search(head) or _FORMULA.search(line):
        return ""
    if width(line) <= _DEED_WIDTH:
        return line
    kept = ""
    for part in split(line.rstrip("。"), "，"):
        longer = f"{kept}，{part}" if kept else part
        if width(longer) > _DEED_WIDTH:
            break
        kept = longer
    # 「甲是一种乙」已经说完了，后面的分句可以不要；别的句子去掉半截就变了意思。
    return ended(kept) if "是一" in kept or "是首" in kept else ""


__all__ = ["jargon", "plainest"]
