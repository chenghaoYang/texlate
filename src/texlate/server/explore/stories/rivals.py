"""几项放在一起有没有可比的意思：各是一种做法，量的又是同一件事，才算得上对手。

拿不准的一律不算：把数据集、一个过程的几段、胜平负当成几种方法画在一起，每个数都是对的，
讲的却全是错的。
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Final

from texlate.server.explore.stories.derived import VARIANT
from texlate.server.explore.stories.naming import OURS
from texlate.server.explore.stories.sheets import METHODS, METRIC, THINGS

if TYPE_CHECKING:
    from collections.abc import Collection

    from texlate.server.explore.stories.naming import Own
    from texlate.server.explore.stories.sheets import Sheet

#: 行名自己就是一个量，或写着单位：几行量的不是同一件事
_MEASURED = re.compile(
    r"[(\[]\s*(?:%|ms|s|sec|min|h|GB|MB|[×x$]|tok(?:ens)?/s|fps)\s*[)\]]"
    r"|\b(?:latency|costs?|price|time|accuracy|acc|f1|recall|precision|throughput|speed"
    r"|memory|params?|parameters?|flops|size|rates?|ratio|share|percentage|counts?"
    r"|scores?|steps?|epochs?|layers?|heads?|dim(?:ension)?s?|length|depth|width|seeds?"
    r"|temperature)\W*$",
    re.IGNORECASE,
)
#: 一个过程里前后相接的几段：时间和花费是加起来的，不是比的
_PARTS = re.compile(
    r"\b(?:stages?|phases?|steps?|components?|modules?|operations?|parts?)\b",
    re.IGNORECASE,
)
#: 名字上方写着这些的，是拿来和论文自己的方法比的
_AGAINST = re.compile(
    r"\b(?:baselines?|opponents?|competitors?|against|versus|vs|compared)\b",
    re.IGNORECASE,
)
_WON = re.compile(
    r"\b(?:win|won|prefer|beat)|\b(?:vs|against|over|w\.?r\.?t|relative to)\b",
    re.IGNORECASE,
)
#: 表头只写着这些时，每一行各是一样东西的取值
_VALUE = re.compile(
    r"\W*(?:values?|defaults?|choice|amount|quantity)\W*", re.IGNORECASE
)
_SPLIT = re.compile(
    r"\b(?:train|dev|val(?:id(?:ation)?)?|test)\b(?![- ]time)", re.IGNORECASE
)
#: 「TreeDraft on MMLU」：同一个方法在几个数据集上；「trained on」不算
_PLACED = re.compile(r"(?<!ned )(?<!sed )(?<!ilt )\bon\b\s+\S", re.IGNORECASE)
_WORD = re.compile(r"[^\W\d_]{2}")
#: 一个名字拆在两行里写的后半截：「AIRA」下面一行是「-dojo」，「MARS」下面是「(ours)」
_BROKEN = re.compile(r"-[a-z]|\([^()]*\)$")
#: 题注这样说时，讲的多半是几种方法
_COMPARED = re.compile(
    r"\b(?:methods?|baselines?|approach(?:es)?|strateg(?:y|ies)|algorithms?|decoders?"
    r"|drafters?|optimizers?)\b",
    re.IGNORECASE,
)
#: 列名上方跨着几列写着这个，几列就是几种方法；「Our method」底下的几列则是别的
KINDS = re.compile(
    r"method|(?:[\w-]+ ){0,2}(?:methods|approaches|strategies|algorithms|baselines"
    r"|decoders|drafters|optimizers|systems|variants)",
    re.IGNORECASE,
)
_PLACES = re.compile(
    r"\b(?:data(?:sets?)?|corp(?:us|ora)|benchmarks?|tasks?|domains?|categor(?:y|ies)"
    r"|class(?:es)?|languages?|splits?|subsets?|scenes?|sequences?|subjects?"
    r"|environments?)\b",
    re.IGNORECASE,
)
_MEASURES: Final = re.compile(r"\W*|.*\b(?:metrics?|measures?)\b.*", re.IGNORECASE)


def rivals(
    sheet: Sheet, labels: Collection[str], over: Collection[str], head: str, own: Own
) -> bool:
    """各项是可以相比的做法：表头这么说，或其中有这篇论文自己的方法。

    ``over`` 是这些名字上方的表头，``head`` 是要比的那一格的表头。
    """
    if not (all(map(_is_name, labels)) and _in_one_place(labels)):
        return False
    mine, above = any(map(own.owns, labels)), " ".join(over)
    if not mine and (_AGAINST.search(above) or _WON.search(head)):
        # 各行是和谁比；胜率是论文自己的方法对它的，不是它的。
        return False
    if sheet.across:
        return any(map(KINDS.fullmatch, over)) or (
            mine and _run_across(sheet, labels, own)
        )
    things = THINGS.search(above)
    if METHODS.search(above) and (mine or not things):
        return True
    if not mine or things or own.is_data(sheet.table.caption):
        return False
    return bool(above.strip()) or _measured_down(sheet, labels, head)


def _measured_down(sheet: Sheet, labels: Collection[str], head: str) -> bool:
    """名字上方什么也没写时，一列量的是一个指标，或另有说法，各行才是几种方法。

    不然也可能一行是一个数据集、一列是一个模型，论文自己的名字是其中一个数据集。
    """
    return bool(
        METRIC.search(head)
        or any(OURS.search(label) or VARIANT.match(label) for label in labels)
        or _COMPARED.search(sheet.table.caption)
    )


def _is_name(label: str) -> bool:
    """像一种做法的名字，不是一个量，也不是半截名字或没认出来的命令。"""
    if not _WORD.search(label) or "\\" in label or _BROKEN.match(label):
        return False
    return not _MEASURED.search(label) or bool(VARIANT.match(label))


def _in_one_place(labels: Collection[str]) -> bool:
    """没有把同一个方法在几个数据集、训练集和测试集上的成绩当成几种做法。"""
    splits = {found.casefold() for x in labels for found in _SPLIT.findall(x)}
    return len(splits) < 2 and sum(bool(_PLACED.search(x)) for x in labels) < 2  # noqa: PLR2004 -- 两处才是在换地方


def _run_across(sheet: Sheet, labels: Collection[str], own: Own) -> bool:
    """横着排的几列里有论文自己的名字时，是不是几种方法。

    光有名字不够：讲评测集的论文里，几列是几个数据集，其中一个就叫这个名字。各行说的是数据集
    或指标，才认。
    """
    caption, corner = sheet.table.caption, sheet.corner
    if own.is_data(caption):
        return False
    compared = bool(_COMPARED.search(caption))
    if METHODS.search(corner):
        return compared and not THINGS.search(caption)
    if _MEASURES.fullmatch(corner):
        rows = (" ".join(entry.text for entry in line) for line in sheet.heads)
        measured = all(METRIC.search(row) for row in rows if row.strip())
        return measured and (compared or any(map(OURS.search, labels)))
    return bool(_PLACES.search(corner))


def in_parts(over: str) -> bool:
    """各项是一个过程里前后相接的几段。"""
    return bool(_PARTS.search(over))


def valued(head: str) -> bool:
    """表头只写着「Value」：每一行各是一样东西的取值。"""
    return bool(_VALUE.fullmatch(head))


__all__ = ["KINDS", "in_parts", "rivals", "valued"]
