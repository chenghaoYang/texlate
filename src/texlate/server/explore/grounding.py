"""核对块里的出处与数值：引文在不在原文里，图表里的数有没有原文依据。

模型可以自己抄一段引文，也可以只写资料里已核对原文的编号（``E3``），由程序换成
那段原文。它自报的核对结果一律不认。
"""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Final

from pydantic import BaseModel

from texlate.server.evidence import squash
from texlate.server.explore.backing import FIELDS, back
from texlate.server.explore.footnotes import (
    ID,
    IDS,
    MARKED,
    clauses,
    number_marks,
    strip_marks,
)
from texlate.server.explore.numerals import claimed, numerals, stated
from texlate.server.explore.pairing import mispaired
from texlate.server.schemas.blocks import (
    MAX_CITES,
    BarsBlock,
    Block,
    Cite,
    HeatmapBlock,
    LinesBlock,
    PapersBlock,
    QuoteBlock,
    ScatterBlock,
    StatsBlock,
    TableBlock,
)

if TYPE_CHECKING:
    from collections.abc import Callable, Collection, Iterator, Mapping

    from texlate.server.evidence import Pages
    from texlate.server.explore.footnotes import Marked
    from texlate.server.explore.numerals import Numeral

_LETTER: Final = re.compile(r"[^\W\d_]")
_DIGIT: Final = re.compile(r"\d")


@dataclass(frozen=True, slots=True)
class Sources:
    """一次生成所依据的资料。

    ``papers`` 是可供引用的分页原文，只有摘要的论文放在第 0 页；``current`` 为出处
    省略论文键时所指的论文；``known`` 是块里允许出现的论文键，缺省同 ``papers``；
    ``figures`` 是可引用的 ``(论文键, 图编号)``。

    ``evidence`` 是程序已核对的原文，模型按编号引用；``aliases`` 把资料里的短代号
    对应到论文键。``strict`` 为真时每个数都要有原文依据：引文差一点的就近补上，图表里
    仍然查不到的去掉。
    """

    papers: Mapping[str, Pages]
    current: str = ""
    known: Collection[str] = ()
    figures: Collection[tuple[str, str]] = ()
    evidence: Mapping[str, Cite] = field(default_factory=dict)
    aliases: Mapping[str, str] = field(default_factory=dict)
    strict: bool = False

    def names(self, key: str) -> bool:
        """块里能否出现这个论文键。"""
        return key in self.papers or key in self.known

    def confirm(self, cite: Cite) -> bool:
        """在原文中定位一处引文，命中时回填真实页码；按编号引用的不必再找。"""
        if cite.found:
            return True
        cite.paper = cite.paper or self.current
        pages = self.papers.get(cite.paper)
        page = pages.locate(cite.quote, cite.page) if pages else None
        if page is None:
            return False
        cite.page, cite.found = page or None, True
        return True

    def around(self, cite: Cite) -> str:
        """引文所在那一页的文字；手头没有那一页时就是引文本身。"""
        pages = self.papers.get(cite.paper)
        page = pages.pages.get(cite.page or 0) if pages else None
        return page or cite.quote


def expand(value: Any, sources: Sources, name: str = "") -> Any:  # noqa: ANN401 -- 任意 JSON 值
    """把短代号换成论文键、把编号换成已核对的原文；``name`` 是所在的字段。"""
    if isinstance(value, dict):
        if value.get("type") in {"prose", "callout"}:
            value = number_marks(value, lambda name: _numbered(name, sources))
        elif sources.evidence:
            value = _lift(value)
        return {
            key: expand(item, sources, key)
            for key, item in value.items()
            if key not in {"found", "numbers"}
        }
    if isinstance(value, list):
        if name == "cite":
            return expand(value[0], sources, name) if value else None
        # 正文多写了几处出处，不值得丢掉整段。
        most = MAX_CITES if name == "cites" else None
        return [expand(item, sources, name) for item in value[:most]]
    return _expand_text(value, sources, name) if isinstance(value, str) else value


def _expand_text(value: str, sources: Sources, name: str) -> str | Cite:
    if name in {"cite", "cites"}:
        return _numbered(value, sources)
    if name == "paper":
        return sources.aliases.get(value.strip(), value)
    # 这些字段里显示不了出处，漏在里面的编号读者看不懂。
    return IDS.sub("", value) if sources.evidence else value


def _numbered(text: str, sources: Sources) -> Cite:
    """编号所指的原文；没有这个编号时给一处查无原文的出处。"""
    found = ID.search(text)
    cite = sources.evidence.get(found[0]) if found else None
    return cite.model_copy() if cite else Cite()


def _lift(record: dict[str, Any]) -> dict[str, Any]:
    """编号漏写在说明文字里、没有写进 ``cite`` 时，替它补上。"""
    texts = (value for value in record.values() if isinstance(value, str))
    marks = [mark for text in texts for mark in IDS.findall(text)]
    return record if record.get("cite") or not marks else record | {"cite": marks[0]}


def settle(block: Block, sources: Sources) -> int:
    """核对一块的全部出处与数值，去掉对不上的，返回去掉了几处。"""
    for part in _parts(block):
        _confirm(part, sources)
        if sources.strict:
            back(part, sources)
        _weigh(part, sources)
    for cite in mispaired(block):
        cite.numbers = False
    removed = _ground(block, sources) if sources.strict else 0
    if isinstance(block, PapersBlock):
        named = [item for item in block.items if sources.names(item.paper)]
        removed += len(block.items) - len(named)
        block.items = named
    return removed + sum(_strip(part, sources) for part in _parts(block))


def _parts(value: object) -> Iterator[BaseModel]:
    """块及其全部构件，不含出处本身。"""
    if isinstance(value, BaseModel) and not isinstance(value, Cite):
        yield value
        for name in type(value).model_fields:
            yield from _parts(getattr(value, name))
    elif isinstance(value, list):
        for item in value:
            yield from _parts(item)


def _confirm(part: BaseModel, sources: Sources) -> None:
    """在原文里找一个构件的各处引文；单独引用的一句话必须是原文。"""
    cites = part.cites if isinstance(part, MARKED) else [getattr(part, "cite", None)]
    for cite in cites:
        if cite is None or not sources.confirm(cite):
            continue
        if isinstance(part, QuoteBlock) and (
            squash(part.text) not in squash(sources.around(cite))
        ):
            part.text = cite.quote


def _weigh(part: BaseModel, sources: Sources) -> None:
    """标出所配的数是否也写在引文里。"""
    if isinstance(part, MARKED):
        _weigh_text(part)
        return
    cite = getattr(part, "cite", None)
    if isinstance(cite, Cite) and cite.found:
        whole = isinstance(part, LinesBlock | HeatmapBlock)
        written = numerals(sources.around(cite) if whole else cite.quote)
        cite.numbers = stated(_claims(part), written)


def _weigh_text(part: Marked) -> None:
    """半句话挂着几处出处时合起来看：数都写着，而且这一处自己至少写着一个。"""
    written = {
        number: numerals(cite.quote)
        for number, cite in enumerate(part.cites, 1)
        if cite.found
    }
    good: defaultdict[int, list[bool]] = defaultdict(list)
    for clause in clauses(part.text):
        claims, marks = claimed(clause.text), written.keys() & set(clause.marks)
        together = stated(claims, [each for mark in marks for each in written[mark]])
        for mark in marks if claims else ():
            own = any(stated([claim], written[mark]) for claim in claims)
            good[mark].append(together and own)
    for number, checks in good.items():
        part.cites[number - 1].numbers = all(checks)


def _claims(part: BaseModel) -> list[float | Numeral]:
    """构件自己写出的数。"""
    if isinstance(part, LinesBlock):
        return [point.y for line in part.series for point in line.points]
    if isinstance(part, HeatmapBlock):
        return [cell for row in part.values for cell in row if cell is not None]
    claims: list[float | Numeral] = []
    for name in FIELDS:
        value = getattr(part, name, None)
        claims += claimed(value) if isinstance(value, str) else []
        claims += [value] if isinstance(value, float) else []
    return claims


def _strip(part: BaseModel, sources: Sources) -> int:
    """去掉查无原文的出处和不认识的论文键，返回去掉几处出处。"""
    if isinstance(part, MARKED):
        return strip_marks(part)
    lost = 0
    for name in type(part).model_fields:
        value = getattr(part, name)
        if name == "paper" and value and not sources.names(value):
            setattr(part, name, "")
        elif isinstance(value, Cite) and not value.found:
            setattr(part, name, None)
            lost += 1
    return lost


# ---------- 图表里的数必须有原文依据 ----------


def _ground(block: Block, sources: Sources) -> int:
    """去掉没有依据的数：引文里、或引文所在那一页上写着才算有。"""

    def backed(cite: Cite | None, *claims: float | Numeral) -> bool:
        if cite is None or not cite.found:
            return False
        return (
            cite.numbers or not claims or stated(claims, numerals(sources.around(cite)))
        )

    if isinstance(block, StatsBlock):
        return _keep(block, "items", lambda s: backed(s.cite, *claimed(s.value)))
    if isinstance(block, BarsBlock):
        return _keep(block, "items", lambda bar: backed(bar.cite, bar.value))
    if isinstance(block, ScatterBlock):
        return _keep(block, "points", lambda p: backed(p.cite, p.x, p.y))
    if isinstance(block, TableBlock):
        return _blank_cells(block, lambda c: backed(c.cite, *claimed(c.text)))
    if isinstance(block, LinesBlock | HeatmapBlock):
        return _ground_plot(block, sources)
    return 0


def _ground_plot(block: LinesBlock | HeatmapBlock, sources: Sources) -> int:
    """整图只有一处出处，每个数都要印在那一页上；网格大半查不到时整张作废。"""
    cite = block.cite
    written = numerals(sources.around(cite)) if cite and cite.found else []
    if isinstance(block, HeatmapBlock):
        filled = sum(cell is not None for row in block.values for cell in row)
        lost = _blank_grid(block, lambda cell: stated([cell], written))
        if lost * 2 > filled:
            block.values = []
        return lost
    lost = sum(
        _keep(line, "points", lambda point: stated([point.y], written))
        for line in block.series
    )
    block.series = [line for line in block.series if len(line.points) > 1]
    return lost


def _keep(part: Any, name: str, good: Callable[[Any], bool]) -> int:  # noqa: ANN401 -- 几种构件共用
    items = getattr(part, name)
    kept = [item for item in items if good(item)]
    setattr(part, name, kept)
    return len(items) - len(kept)


def _blank_grid(block: HeatmapBlock, good: Callable[[float], bool]) -> int:
    """清空没有依据的格子。"""
    lost = 0
    for row in block.values:
        for index, cell in enumerate(row):
            if cell is not None and not good(cell):
                row[index] = None
                lost += 1
    return lost


def _blank_cells(block: TableBlock, good: Callable[[Any], bool]) -> int:
    """清空没有依据的数值格；以文字为主的格子只是提到名字里的数字，不动。"""
    lost = 0
    for cell in (cell for row in block.rows for cell in row.cells):
        digits, letters = _DIGIT.findall(cell.text), _LETTER.findall(cell.text)
        if digits and len(digits) >= len(letters) and not good(cell):
            cell.text, cell.cite = "", None
            lost += 1
    return lost


__all__ = ["Sources", "expand", "settle"]
