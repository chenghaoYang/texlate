"""核对块里的出处：引文在不在原文里，所配的数是不是也写在引文里。

模型可以自己抄一段引文，也可以只写资料里已核对原文的编号（``E3``），由程序换成
那段原文。它自报的核对结果一律不认。图表里的数由 ``vetting`` 接着核对。
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from pydantic import BaseModel

from texlate.server.evidence import squash
from texlate.server.explore.backing import back, claims
from texlate.server.explore.footnotes import (
    ID,
    IDS,
    MARKED,
    clauses,
    keep_cites,
    number_marks,
)
from texlate.server.explore.numerals import claimed, numerals, stated
from texlate.server.explore.pairing import mispaired
from texlate.server.explore.vetting import vet
from texlate.server.schemas.blocks import (
    MAX_CITES,
    Block,
    Cite,
    HeatmapBlock,
    LinesBlock,
    PapersBlock,
    QuoteBlock,
    iter_cites,
)

if TYPE_CHECKING:
    from collections.abc import Collection, Iterator, Mapping

    from texlate.server.evidence import Pages
    from texlate.server.explore.footnotes import Marked


@dataclass(frozen=True, slots=True)
class Sources:
    """一次生成所依据的资料。

    ``papers`` 是可供引用的分页原文，只有摘要的论文放在第 0 页；``current`` 为出处
    省略论文键时所指的论文；``known`` 是块里允许出现的论文键，缺省同 ``papers``；
    ``figures`` 是可引用的 ``(论文键, 图编号)``。

    ``evidence`` 是程序已核对的原文，模型按编号引用；``aliases`` 把资料里的短代号
    对应到论文键。

    ``strict`` 用于助手刚写的内容：引文差一点的就近补上，图表里仍然查不到的数去掉，正文和
    说明里查无原文的出处留在原处，由界面标出来。缺省用于程序从已核对的内容里拼成的稿子，
    找不到的出处直接去掉。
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
        """在原文中定位一处引文，回填真实页码；按编号引用的不必再找。

        没找到时只留下助手写的那句话：页码和不认识的论文键都不能拿去给读者看。
        """
        if not cite.found:
            cite.paper = cite.paper or self.current
            pages = self.papers.get(cite.paper)
            page = pages.locate(cite.quote, cite.page) if pages else None
            cite.page, cite.found = page or None, page is not None
            if not self.names(cite.paper):
                cite.paper = ""
        return cite.found

    def around(self, cite: Cite) -> str:
        """引文所在那一页的文字；手头没有那一页时就是引文本身。"""
        pages = self.papers.get(cite.paper)
        page = pages.pages.get(cite.page or 0) if pages else None
        return page or cite.quote


def expand(value: Any, sources: Sources, name: str = "") -> Any:  # noqa: ANN401 -- 任意 JSON 值
    """把短代号换成论文键、把编号换成已核对的原文；``name`` 是所在的字段。"""
    if isinstance(value, dict):
        # 与元组比较：助手偶尔把 type 写成数组或对象，放进集合里找会报错。
        if value.get("type") in ("prose", "callout"):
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
            back(part, block, sources)
        _weigh(part, block, sources)
    for cite in mispaired(block):
        cite.numbers = False
    removed = vet(block, sources) if sources.strict else _drop_lost(block)
    if isinstance(block, PapersBlock):
        named = [item for item in block.items if sources.names(item.paper)]
        removed += len(block.items) - len(named)
        block.items = named
    for part in _parts(block):
        if isinstance(part, MARKED):
            keep_cites(part, lambda cite, used: cite.found or used)
        elif (key := getattr(part, "paper", "")) and not sources.names(key):
            part.paper = ""
    return removed


def without_lost(block: Block) -> Block:
    """去掉了查无原文的出处的一块；内容要用到别处时取这一份，原来的不动。"""
    if all(cite.found for cite in iter_cites(block)):
        return block
    copy = block.model_copy(deep=True)
    _drop_lost(copy)
    return copy


def _drop_lost(block: Block) -> int:
    """去掉查无原文的出处和它们的角标，返回去掉几处。"""
    lost = sum(not cite.found for cite in iter_cites(block))
    for part in _parts(block) if lost else ():
        if isinstance(part, MARKED):
            keep_cites(part, lambda cite, _: cite.found)
        elif (cite := getattr(part, "cite", None)) and not cite.found:
            part.cite = None
    return lost


def _parts(value: object) -> Iterator[Any]:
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


def _weigh(part: BaseModel, block: Block, sources: Sources) -> None:
    """标出所配的数是否也写在引文里。"""
    if isinstance(part, MARKED):
        _weigh_text(part)
        return
    cite = getattr(part, "cite", None)
    if isinstance(cite, Cite) and cite.found:
        whole = isinstance(part, LinesBlock | HeatmapBlock)
        written = numerals(sources.around(cite) if whole else cite.quote)
        cite.numbers = stated(claims(part, block), written)


def _weigh_text(part: Marked) -> None:
    """半句话挂着几处出处时合起来看：数都写着，而且这一处自己至少写着一个。"""
    written = {
        number: numerals(cite.quote)
        for number, cite in enumerate(part.cites, 1)
        if cite.found
    }
    good: defaultdict[int, list[bool]] = defaultdict(list)
    for clause in clauses(part.text):
        said, marks = claimed(clause.text), written.keys() & set(clause.marks)
        together = stated(said, [each for mark in marks for each in written[mark]])
        for mark in marks if said else ():
            own = any(stated([claim], written[mark]) for claim in said)
            good[mark].append(together and own)
    for number, checks in good.items():
        part.cites[number - 1].numbers = all(checks)


__all__ = ["Sources", "expand", "settle", "without_lost"]
