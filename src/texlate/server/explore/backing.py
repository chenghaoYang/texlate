"""回答里的实测值都点得回原文：所配的引文没写着它时，就近补上写着它的那一处。

只在读过的原文里找，不再问模型：先把引文放宽，再看别的摘录里有没有。都没有就维持原样，
界面也就只说引文见于哪一页，不说数字也在。引的是表格里的一行、这些数却一个也不在里面时，
是行引错了还是数写错了分不清，也维持原样。

一处出处都没写的半句，先看前后几句引过的，再看全部摘录；哪里都没有的标成没找到出处。
"""

from __future__ import annotations

import re
from collections import defaultdict
from itertools import islice
from typing import TYPE_CHECKING, Any, Final

from texlate.server.explore.footnotes import MARKED, Clause, clauses
from texlate.server.explore.numerals import (
    claimed,
    drawn,
    measured,
    missing,
    numerals,
    stated,
    telling,
)
from texlate.server.explore.units import axis_unit
from texlate.server.explore.widening import is_row, widened
from texlate.server.schemas.blocks import (
    MAX_CITES,
    Cite,
    ExplorerBlock,
    HeatmapBlock,
    LinePoint,
    LinesBlock,
    QuoteBlock,
    ScatterPoint,
)

if TYPE_CHECKING:
    from collections.abc import Collection, Iterable, Sequence

    from pydantic import BaseModel

    from texlate.server.explore.footnotes import Marked
    from texlate.server.explore.grounding import Sources
    from texlate.server.explore.numerals import Numeral

#: 构件里会写数的字段
_FIELDS: Final = ("value", "text", "detail", "reason")
#: 引文就是正文、或整块共用一处出处的，不动
_WHOLE: Final = (QuoteBlock, LinesBlock, HeatmapBlock, ExplorerBlock)
#: 自己说明了是推出来或算出来的
_INFERRED: Final = re.compile(
    r"推断|推算|估算|换算|折算|estimated|inferred|extrapolated", re.IGNORECASE
)
_SENTENCE: Final = re.compile(r"[。！？\n]|[.!?]\s")
#: 半句话最多添这么多处
_MOST: Final = 3


def claims(part: BaseModel, block: BaseModel) -> list[Numeral]:
    """构件自己写出的数，连同单位。

    柱子和网格的单位写在整张图 ``block`` 上，散点和折线的在轴名里；横坐标写成文字的只看其中
    的实测值。
    """
    if isinstance(part, LinesBlock):
        points = [point for line in part.series for point in line.points]
        return [claim for point in points for claim in claims(point, part)]
    if isinstance(part, LinePoint | ScatterPoint):
        across, up = (axis_unit(getattr(block, f"{at}_label", "")) for at in "xy")
        x = telling(part.x) if isinstance(part.x, str) else [drawn(part.x, across)]
        return [*x, drawn(part.y, up)]
    unit = getattr(part, "unit", "") or getattr(block, "unit", "")
    if isinstance(part, HeatmapBlock):
        cells = (cell for row in part.values for cell in row)
        return [drawn(cell, unit) for cell in cells if cell is not None]
    found: list[Numeral] = []
    for name in _FIELDS:
        value = getattr(part, name, None)
        if isinstance(value, str):
            found += claimed(value, unit)
        elif isinstance(value, float):
            found.append(drawn(value, unit))
    return found


def back(part: BaseModel, block: BaseModel, sources: Sources) -> None:
    """给一个构件里的实测值补上出处，就地改；原有的出处须已核对过。"""
    if isinstance(part, MARKED):
        _back_text(part, sources)
    elif not isinstance(part, _WHOLE):
        _back_part(part, claims(part, block), sources)


def _back_part(part: Any, said: Sequence[Numeral], sources: Sources) -> None:  # noqa: ANN401 -- 各种带出处的构件
    """只能有一处出处的构件：放宽它，或换成写全了的另一处。"""
    cite = getattr(part, "cite", None)
    if cite is None or not cite.found:
        return
    wanted = [number for number in said if number.precise]
    absent = _unstated(wanted, [cite])
    if (
        absent
        and not _widen(cite, absent, sources)
        and not _wrong_row(wanted, absent, [cite])
    ):
        same = [each for each in sources.evidence.values() if each.paper == cite.paper]
        [part.cite] = _whole(said, same) or [cite]


def inferred(text: str) -> bool:
    """这段话自己说明了，里面的数是推出来或算出来的。"""
    return bool(_INFERRED.search(text))


def _back_text(part: Marked, sources: Sources) -> None:
    """正文：放宽已有的引文，或在写着数的那半句后面添上角标。"""
    text, at, every = "", 0, [*clauses(part.text)]
    for place, clause in enumerate(every):
        so_far = _SENTENCE.split(part.text[: clause.end])[-1]
        if clause.marks:
            more = _more(clause, part.cites, sources)
        elif inferred(so_far):
            more = []
        else:
            more = _missed(clause, _beside(place, every, part.cites), sources)
        numbers = _listed(more, part.cites)
        text += part.text[at : clause.end] + "".join(f"[{n}]" for n in numbers)
        at = clause.end
    part.text = text + part.text[at:]


def _more(clause: Clause, cites: Sequence[Cite], sources: Sources) -> list[Cite]:
    """有出处的半句还要添的：放宽就够的不添，同几篇的别的摘录里写着才添。"""
    listed = enumerate(cites, 1)
    own = [cite for number, cite in listed if number in clause.marks and cite.found]
    wanted = measured(clause.text)
    absent = _unstated(wanted, own)
    if (
        not (own and absent)
        or any(_widen(cite, absent, sources) for cite in own)
        or _wrong_row(wanted, absent, own)
    ):
        return []
    found = _passages(absent, {cite.paper for cite in own}, sources)
    return found[0] if len(found) == 1 else []


def _missed(clause: Clause, beside: Sequence[Cite], sources: Sources) -> list[Cite]:
    """没写出处的半句该配的；哪里都没有的配一处查无原文的，好让读者知道。

    ``beside`` 是前后几句引过的，近的在前。助手常把几句的出处一起写在最后，先看它们；全部
    摘录里另有一处印着同样的数，多半是碰巧。
    """
    if not (sources.evidence and measured(clause.text) and _telling(clause)):
        return []
    wanted = claimed(clause.text)
    if near := _whole(wanted, beside) or _together(wanted, beside):
        return near
    found = _passages(wanted, (), sources) or [[Cite()]]
    return found[0] if len(found) == 1 else []


def _beside(place: int, every: Sequence[Clause], cites: Sequence[Cite]) -> list[Cite]:
    """同一段引过的，离第 ``place`` 个半句近的在前，一样近的先看后面的，没标角标的最后。"""
    order = sorted(range(len(every)), key=lambda at: (abs(at - place), at < place))
    listed = dict(enumerate(cites, 1))
    marks = (mark for at in order for mark in every[at].marks if mark in listed)
    near = (listed[mark] for mark in dict.fromkeys([*marks, *listed]))
    return [cite for cite in near if cite.found]


def _listed(found: Sequence[Cite], cites: list[Cite]) -> list[int]:
    """各处出处的序号，没列出的先列进 ``cites``；列不下时一处也不添。"""
    fresh = [cite for cite in found if cite not in cites]
    if len(cites) + len(fresh) > MAX_CITES:
        return []
    cites.extend(fresh)
    return [cites.index(cite) + 1 for cite in found]


def _telling(clause: Clause) -> bool:
    """单凭里面的数认得出说的是哪一处：孤零零一个 256 在哪篇里都可能出现，不行。"""
    numbers = claimed(clause.text)
    return sum(number.precise for number in numbers) > 1 or any(
        number.step < 1 for number in numbers
    )


def _unstated(wanted: Iterable[Numeral], cites: Iterable[Cite]) -> list[Numeral]:
    """这几处引文都没写着的数。"""
    return missing(wanted, [each for cite in cites for each in numerals(cite.quote)])


def _wrong_row(
    wanted: Sequence[Numeral], absent: Sequence[Numeral], cites: Iterable[Cite]
) -> bool:
    """引的是表格里的一行，要找的数却一个也不在里面。"""
    return len(absent) == len(wanted) and any(is_row(cite.quote) for cite in cites)


def _widen(cite: Cite, wanted: Sequence[Numeral], sources: Sources) -> bool:
    """放宽一处引文；附近没有这些数时不动，返回假。"""
    wider = widened(sources.around(cite), cite.quote, wanted)
    cite.quote = wider or cite.quote
    return bool(wider)


def _passages(
    wanted: Sequence[Numeral], papers: Collection[str], sources: Sources
) -> list[list[Cite]]:
    """已核对的摘录里写着这些数的，一篇论文一组；有哪篇一处就写全了的，只要那样的。"""
    by_paper: defaultdict[str, list[Cite]] = defaultdict(list)
    for cite in sources.evidence.values():
        if not papers or cite.paper in papers:
            by_paper[cite.paper].append(cite)
    groups = by_paper.values()
    return [found for cites in groups if (found := _whole(wanted, cites))] or [
        found for cites in groups if (found := _together(wanted, cites))
    ]


def _whole(wanted: Sequence[Numeral], cites: Iterable[Cite]) -> list[Cite]:
    """写着全部这些数的第一处；没有时为空。"""
    found = (cite for cite in cites if stated(wanted, numerals(cite.quote)))
    return [cite.model_copy() for cite in islice(found, 1)]


def _together(wanted: Sequence[Numeral], cites: Iterable[Cite]) -> list[Cite]:
    """合起来写全这些数的几处；写不全时为空。

    结果多是小数，256 帧、126M 这样的条件常印在别处，有小数时不强求。
    """
    values = [number for number in wanted if number.step < 1]
    if not any(number.precise for number in values):
        values = [number for number in wanted if number.precise or number.step < 1]
    written = [(cite, numerals(cite.quote)) for cite in cites]
    chosen: list[Cite] = []
    while written and values and len(chosen) < _MOST:
        cite, numbers = min(written, key=lambda each: len(missing(values, each[1])))
        rest = missing(values, numbers)
        if len(rest) == len(values):
            return []
        chosen.append(cite.model_copy())
        values = rest
    return [] if values else chosen


__all__ = ["back", "claims"]
