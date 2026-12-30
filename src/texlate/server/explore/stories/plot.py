"""给「一个数字」配图：标题里的数在论文的表格里还有几个可以和它比的，就一起画出来。

高低分明的画在封面上，几级台阶从零起、按比例，正文用一句话补上还没说到的几个；差别不大、或
名字太长的，在正文里画成柱。论点还说到同一张表里的另一个量（花费之外的时延），另画一张。

图上每个数都要在原文 PDF 里找得到印着它的那一行，有一个找不到，整组就不画。少一张图不要紧，
在一篇论文的名字旁边写错一个数才要紧，所以拿不准的一律不画，只留原来那几句话。
"""

from __future__ import annotations

import asyncio
import logging
import math
import re
from dataclasses import replace
from functools import reduce
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import tight, width
from texlate.server.explore.notes import Note, cited, joined
from texlate.server.explore.numerals import claimed, numerals, stated
from texlate.server.explore.stories.desk import paragraph
from texlate.server.explore.stories.finding import NUMBER
from texlate.server.explore.stories.labels import labels_of, readable_name
from texlate.server.explore.stories.levels import (
    DIGITS,
    Quantity,
    Source,
    chosen,
    numbers_at,
    shown_as,
)
from texlate.server.explore.stories.measures import (
    Column,
    adds_up,
    called,
    fits,
    sane,
    saying,
    unit_in,
)
from texlate.server.explore.stories.rivals import in_parts, valued
from texlate.server.explore.stories.series import series_with
from texlate.server.explore.stories.strands import alone, strands
from texlate.server.schemas.blocks import (
    BarsBlock,
    CalloutBlock,
    ProseBlock,
    StatsBlock,
)
from texlate.server.schemas.explore import Beside

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping, Sequence

    from texlate.server.evidence import Pages
    from texlate.server.explore.numerals import Numeral
    from texlate.server.explore.originals import Originals
    from texlate.server.explore.stories.desk import Desk, Draft
    from texlate.server.explore.stories.levels import Group
    from texlate.server.explore.stories.series import Series
    from texlate.server.explore.stories.strands import Strand
    from texlate.server.explore.tables import Table
    from texlate.server.schemas.blocks import Block

logger = logging.getLogger(__name__)

_TEXT: Final = {
    "rows": "同一组里，{rows}，都出自表{number}。",
    "row": "同一组里，{rows}，出自表{number}。",
    "where": "这几个数在表里都属于“{where}”。",
    "scale": "{label}时是{shown}",
    "rival": "{label}是{shown}",
    "beside": "换成{label}，{row}。",
    "source": "封面上的几个数都出自表{number}。",
    "same": "只画了上面那几个，表{number}里还有{count}个。",
}
#: 读一篇的表格要拼出整篇文档，超过这么久就不配图
_PATIENCE: Final = 10.0
#: 另一个量至少有几个数写在论点里，才值得另画一张
_SPOKEN: Final = 2
#: 两列处处成同一个比例，误差不过这么多，说的就是同一件事
_ALIKE: Final = 0.03
#: 条件写在封面那句话后面时，最宽这么多，以汉字计
_CONDITION: Final = 12
#: 标题只写着一个数和它的单位，换上别的数才不会写错
_HEADLINE = re.compile(rf"\+?(?:{NUMBER}|\.\d+)\s?(?P<unit>[^\d\s]\D*)?")


async def charted(
    originals: Originals, desk: Desk, draft: Draft, pages: Mapping[str, Pages]
) -> Draft:
    """故事配上图；配不成、读得太久或中途出了错，都原样交回，不能因为一张图少一则故事。

    ``pages`` 是核对这则故事时读过的分页原文。
    """
    paper = desk.corpus.papers.get(draft.leads[0]) if draft.leads else None
    if draft.grounds is None or paper is None or paper.key not in pages:
        return draft
    try:
        async with asyncio.timeout(_PATIENCE):
            tables = await originals.tables(paper)
            name = desk.called(paper.key)
            original = pages[paper.key]
            found = await asyncio.to_thread(plotted, draft, tables, original, name)
    except Exception as exc:  # noqa: BLE001 -- 故事已经写好核对过，出什么错都照登
        # 异常文本可能夹带论文内容，日志只记录类型。
        logger.warning("今日刊的数字没能配上图: %s", type(exc).__name__)
        return draft
    return found or draft


def plotted(
    draft: Draft, tables: Sequence[Table], pages: Pages, name: str
) -> Draft | None:
    """同一则故事配上图；论文的表格里没有这样一组数、或有的查不到出处时为空。

    ``name`` 是论文给自己的方法起的名字，没有时为空。
    """
    if draft.grounds is None:
        return None
    claim = tight(draft.grounds.finding.claim)
    source = Source(draft.leads[0], pages, draft.grounds.finding.evidence.page)
    main = _headlined(draft, tables, source, name)
    if main is None:
        return None
    other = _another(main, source, claim, draft.grounds.strand)
    more = [other.block] if other else []
    if not main.steep:
        # 精读已经把这几个数画成了一张更全的图，就用它的。
        fuller = any(_within(main.block, block) for block in draft.blocks)
        return None if fuller else _with_blocks(draft, [main.block, *more])
    beside = _beside(main, draft.title, name)
    text = source.checked(paragraph("", _words(main, draft, beside)))
    if text is None:
        return None
    return replace(
        _with_blocks(draft, [text, *more], main.block),
        dek=_conditioned(draft, main.choice.series.where(main.at)),
        values=main.values(draft.title),
        beside=beside,
    )


def _conditioned(draft: Draft, where: str) -> str:
    """封面那句话没说这组数是在什么条件下量的，就补上；太长的只写在正文里。

    紧跟在标题那个数后面：那句话还可能说到别的条件下的数，写在末尾就张冠李戴了。
    """
    dek = draft.dek
    said = all(part.casefold() in dek.casefold() for part in where.split(" · "))
    if not where or said or width(where) > _CONDITION:
        return dek
    aside = f"（{where}）"
    number = re.search(rf"(?<![\d.,]){re.escape(draft.title)}", dek)
    if number:
        return dek[: number.end()] + aside + dek[number.end() :]
    # 那句话里没有这个数的，是「某某的准确率：……」，冒号前面说的就是它。
    return dek.replace("：", f"{aside}：", 1)


def _headlined(
    draft: Draft, tables: Sequence[Table], source: Source, name: str
) -> Group | None:
    """标题里那个数所在的一组；说的不是同一个量、同一个单位时为空。"""
    grounds, headline = draft.grounds, _HEADLINE.fullmatch(draft.title)
    if grounds is None or headline is None:
        return None
    claim, quote = tight(grounds.finding.claim), grounds.finding.evidence.quote
    series = series_with(tables, draft.title, claim, quote, name)
    if series is None:
        return None
    (number,), told = numerals(draft.title), alone(claim, grounds.strand)
    unit = (headline["unit"] or "").strip()
    said = grounds.what or saying(told, number)
    if not fits(_column(series, series.at), number, unit, said):
        return None
    what = Quantity(grounds.what or called(told, number), unit, number.kind)
    if not _sound(series, series.at, what):
        return None
    choice = chosen(series, labels_of(series, claim, name), what)
    return source.group(choice, series.at, what) if choice else None


def _sound(series: Series, at: int, what: Quantity) -> bool:
    """这几个数放在一起说得通：是同一个量的几个大小，不是一个整体的几份。"""
    about, numbers = f"{what.name} {series.about(at)}", numbers_at(series, at)
    if valued(series.head(at)) or (in_parts(series.over) and adds_up(about)):
        return False
    return sane(numbers, about, what.kind, apart=not series.scale)


def _with_blocks(
    draft: Draft, new: Sequence[Block], cover: Block | None = None
) -> Draft:
    """新的几块接在开头那段后面，讲保留意见的一段总在最后。

    原来那张「之前、之后」画的若都在新的图里，或在封面上的 ``cover`` 里，就不再留。
    """
    drawn = [*new, cover] if cover else new
    kept = [
        block
        for block in draft.blocks
        if not any(_within(block, each) for each in drawn)
    ]
    at = int(bool(kept) and not _is_caveat(kept[0]))
    return replace(draft, blocks=[*kept[:at], *new, *kept[at:]])


def _within(one: Block, other: Block) -> bool:
    """一张柱状图里的数，另一张里都有。"""
    if not (isinstance(one, BarsBlock) and isinstance(other, BarsBlock)):
        return False
    return one.unit == other.unit and all(
        any(math.isclose(mine.value, its.value) for its in other.items)
        for mine in one.items
    )


def _is_caveat(block: Block) -> bool:
    return isinstance(block, CalloutBlock) or (
        isinstance(block, ProseBlock) and block.text.startswith("### ")
    )


# ---------- 对照的一组、另一个量 ----------


def _beside(main: Group, headline: str, name: str) -> Beside | None:
    """换一种条件量的同一组数；没有和台阶印在同一行里的不取，它没有自己的出处。"""
    series = main.choice.series
    at = series.sibling(main.at)
    if at is None or not _sound(series, at, main.what):
        return None
    numbers = numbers_at(series, at)
    label = readable_name(series.condition(at, main.at), name)
    alongside = all(
        there.row == here.row and stated([number], numerals(cite.quote))
        for there, here, number, cite in zip(
            series.cells(at), series.cells(main.at), numbers, main.cites, strict=True
        )
    )
    if not label or not alongside:
        return None
    return Beside(
        label=label,
        values=[number.value for number in numbers],
        shown=shown_as(headline, numbers[series.lead]),
    )


def _another(
    main: Group, source: Source, claim: str, strand: Strand | None
) -> Group | None:
    """论点还说到的、同一张表里的另一个量；说到的数太少，或分不清是哪一列时为空。"""
    series = main.choice.series
    told = [alone(claim, x) for x in strands(claim) if x != strand] if strand else []
    taken = {main.at, series.sibling(main.at)}
    found = [
        (len(pairs), at, what)
        for at in range(len(series.sheet.heads))
        if at not in taken and series.full(at) and not _alike(series, main.at, at)
        for text in told or [claim]
        if len(pairs := [*_spoken(series, at, text)]) >= _SPOKEN
        and (what := _named(series, at, text, pairs))
        and _sound(series, at, what)
    ]
    most = max((count for count, *_ in found), default=0)
    best = [(at, what) for count, at, what in found if count == most]
    if len(best) != 1:
        return None
    ((at, what),) = best
    # 这一列里别的几项可能更好，没有画出来就要说明。
    count, number = series.left_out(at), series.sheet.table.number
    fewer = _TEXT["same"].format(number=number, count=count) if count else ""
    return source.group(replace(main.choice, fewer=fewer), at, what)


def _spoken(series: Series, at: int, text: str) -> Iterator[tuple[Numeral, Numeral]]:
    """第 ``at`` 格里写在论点里的数：表里的写法，和论点里的写法。

    一位数到处都有，单位也一样才算；论点里的一个数只算一次。
    """
    said = claimed(text)
    for number in numbers_at(series, at):
        for each in said:
            digits = sum(map(str.isdigit, number.text))
            if stated([number], [each]) and (
                digits > 1 or number.kind == each.kind != ""
            ):
                said.remove(each)
                yield number, each
                break


def _named(
    series: Series, at: int, text: str, pairs: Sequence[tuple[Numeral, Numeral]]
) -> Quantity | None:
    """论点把这一列叫什么、用什么单位；几个数的说法不一致，或和表头对不上时为空。"""
    names = {name for _, each in pairs if (name := called(text, each))}
    units = {unit for _, each in pairs if (unit := _unit(each))}
    column = _column(series, at)
    if (
        len(names) > 1
        or len(units) > 1
        or not all(
            fits(replace(column, number=number), each, _unit(each), saying(text, each))
            for number, each in pairs
        )
    ):
        return None
    head = f"{column.head} {column.around}"
    unit = next(iter(units), "") or _unit(column.number) or unit_in(head)
    kinds = {each.kind for pair in pairs for each in pair if each.kind}
    return Quantity(next(iter(names), ""), unit, next(iter(kinds), ""))


def _alike(series: Series, one: int, other: int) -> bool:
    """两列处处成同一个比例。"""
    pairs = zip(numbers_at(series, one), numbers_at(series, other), strict=True)
    ratios = [b.value / a.value for a, b in pairs if a.value]
    return bool(ratios) and max(ratios) - min(ratios) <= _ALIKE * max(ratios)


def _column(series: Series, at: int) -> Column:
    number = numbers_at(series, at)[series.lead]
    beside = (series.sheet.common, *series.shared(at))
    around = " ".join(entry.text for entry in beside).strip()
    return Column(series.head(at), around, series.sheet.table.caption, number)


def _unit(number: Numeral) -> str:
    """一个数的写法里，数字后面的单位。"""
    unit = DIGITS.sub("", number.text, count=1).lstrip("+−-– ").strip()
    return "×" if unit in {"x", "X"} else unit


# ---------- 写在正文里的话 ----------


def _words(main: Group, draft: Draft, beside: Beside | None) -> Note:
    """封面上还没说到的几个数、对照的那一组，和为什么没有全画。"""
    notes, lead = [_rest(main, draft)], main.choice.series.lead
    if where := main.choice.series.where(main.at):
        # 单独成句：条件里的数（5-shot）不在引文里，不能和角标写在一句。
        notes.append(Note(_TEXT["where"].format(where=where)))
    if beside:
        text = _TEXT["beside"].format(
            label=beside.label, row=_row(main, lead, beside.shown)
        )
        notes.append(cited(text, [main.cites[lead]]))
    if main.choice.fewer:
        notes.append(Note(main.choice.fewer))
    return reduce(joined, notes)


def _rest(main: Group, draft: Draft) -> Note:
    """标题和正文没说到的几个；都说过了，就只交代出自哪张表。"""
    said = numerals(" ".join([draft.dek, *map(_text_of, draft.blocks)]))
    rows = [
        cited(_row(main, n, value.shown), [value.cite])
        for n, value in enumerate(main.values(draft.title))
        if not stated(numerals(value.shown), said)
    ]
    number = main.choice.series.sheet.table.number
    if not rows:
        lead = main.cites[main.choice.series.lead]
        return cited(_TEXT["source"].format(number=number), [lead])
    if len({cite.quote for row in rows for cite in row.cites}) == 1:
        # 几个数都印在同一行，角标只写一次。
        rows = [*(Note(row.plain) for row in rows[:-1]), rows[-1]]
    # 表号写在角标后面，核对引文时不会拿它去和引文里的数比。
    text = _TEXT["rows" if len(rows) > 1 else "row"]
    listed = reduce(lambda one, other: joined(one, other, "，"), rows)
    return replace(listed, text=text.format(number=number, rows=listed.text))


def _row(main: Group, n: int, shown: str) -> str:
    text = _TEXT["scale" if main.choice.series.scale else "rival"]
    return text.format(label=main.choice.labels[n], shown=shown)


def _text_of(block: Block) -> str:
    """一块里写着的话；图里画的数不算说过。"""
    if isinstance(block, StatsBlock):
        return " ".join(f"{x.value} {x.unit} {x.label} {x.note}" for x in block.items)
    return block.text if isinstance(block, ProseBlock) else ""


__all__ = ["charted", "plotted"]
