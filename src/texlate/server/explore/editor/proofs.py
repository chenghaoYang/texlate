"""核对助手写的一则：查不到出处的话、查不到的数，逐句逐格去掉。

图表里的数 ``blockio`` 已经核对过一遍，这里接着查正文、说明、脉络里的每一项和标题。只管查
得到查不到，一句话说得对不对程序判断不了。
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any, Final

from pydantic import BaseModel

from texlate.server.explore.blockio import check_block
from texlate.server.explore.excerpt import tight
from texlate.server.explore.footnotes import clauses, keep_cites
from texlate.server.explore.numerals import (
    claimed,
    numerals,
    on_page,
    printed,
    rounded,
    stated,
    telling,
)
from texlate.server.explore.pairing import check_pairs
from texlate.server.explore.stories.sentences import lang_of, sentences, stands_alone
from texlate.server.explore.weighing import weigh
from texlate.server.paper_insight import plain
from texlate.server.schemas.blocks import (
    BarsBlock,
    CalloutBlock,
    Cite,
    ExplorerBlock,
    FigureBlock,
    FlowBlock,
    PapersBlock,
    ProseBlock,
    ScatterBlock,
    StatsBlock,
    TableBlock,
    TimelineBlock,
    iter_cites,
)

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence

    from texlate.server.explore.editor.dossier import Dossier
    from texlate.server.explore.numerals import Numeral
    from texlate.server.schemas.blocks import Block

#: 不是论文数据的数：图表与章节的编号、年月
_LABELS: Final = re.compile(
    r"(?:图|表|式|附录|第|Figure|Fig\.|Table|Section|Sec\.|Appendix|Eq\.)\s?[A-Z]?\.?\d+"
    r"(?:\.\d+)*|\d+(?:\.\d+)+\s?节|(?:19|20)\d\d\s?年(?:\s?\d{1,2}\s?月)?(?:\s?\d{1,2}\s?日)?"
    r"|(?<!\d)\d{1,2}\s?月(?:\s?\d{1,2}\s?日)?"
)
_FORMULA: Final = re.compile(r"\$[^$]+\$")
_HEADING: Final = re.compile(r"^#+\s")
_ITEM: Final = re.compile(r"^(?:[-*]|\d+\.)\s+")
_BLANKS: Final = re.compile(r"\n{3,}")
#: 一条脉络至少几步；表格至少几行，一行至少几格有字；只剩一根柱子、一个点的图不如不画
_STEPS, _ROWS, _CELLS, _MARKS = 3, 2, 2, 2
#: 照原文排的字段；其余给读者看的文字都去掉中文旁边手打的空格
_VERBATIM: Final = frozenset({"quote", "latex", "symbol", "expr", "id", "type"})


class Proofs:
    """核对同一则里的各块；``dropped`` 是查无依据去掉了几处，``garbled`` 是写坏了几处。"""

    def __init__(self, dossier: Dossier) -> None:
        """``dossier`` 里有编好号的原文，和程序数出来的事实。"""
        self.dropped = self.garbled = 0
        self._brief = dossier.brief
        self._sources = dossier.brief.sources()
        self._facts = [each for fact in dossier.facts for each in numerals(fact)]

    def block(self, record: dict[str, Any]) -> Block | None:
        """核对过的一块；格式不对，或去掉查不到的以后撑不起来，为空。"""
        checked = check_block(self._brief.named(record), self._sources)
        self.dropped += checked.dropped
        self.garbled += checked.garbled
        if checked.block is None:
            return None
        block = self._settled(_neat(checked.block))
        if block is None:
            self.dropped += 1
            return None
        self._weigh(block)
        return block

    def line(self, text: object, cites: Sequence[Cite]) -> str:
        """标题或说明：去掉写着查不到的数的句子；``cites`` 是这一则用到的全部出处。"""
        said = self._brief.named(str(text or "").strip())
        return tight(self._proven(plain(said), cites))

    def _weigh(self, block: Block) -> None:
        """重新比一遍每处引文替哪几个数作证：以删改以后留下的话为准。"""
        around = self._sources.around
        for cite in iter_cites(block):
            cite.numbers, cite.said = False, []
        for part in _parts(block):
            weigh(part, block, around)
        check_pairs(block, around)

    # ---- 各种块 ----

    def _settled(self, block: Block) -> Block | None:
        """逐项核对，去掉查不到的；撑不起来的为空。"""
        check: Any = {
            ProseBlock: self._text,
            CalloutBlock: self._text,
            TimelineBlock: self._timeline,
            TableBlock: self._table,
            FlowBlock: self._flow,
            BarsBlock: self._marks,
            StatsBlock: self._marks,
            ScatterBlock: self._marks,
            PapersBlock: self._papers,
            ExplorerBlock: self._explorer,
            FigureBlock: self._figure,
        }.get(type(block))
        return check(block) if check else block

    def _marks(self, block: BarsBlock | StatsBlock | ScatterBlock) -> Block | None:
        """去掉张冠李戴的：数在引文里，说的却是图上的另一项。"""
        marks: list[Any] = getattr(block, "items", None) or getattr(block, "points", [])
        kept = [mark for mark in marks if not _astray(mark.cite)]
        self.dropped += len(marks) - len(kept)
        marks[:] = kept
        least = 1 if isinstance(block, StatsBlock) else _MARKS
        return block if len(kept) >= least else None

    def _papers(self, block: PapersBlock) -> Block | None:
        for item in block.items:
            item.cite = _found(item.cite)
            item.reason = self._proven(item.reason, _listed(item.cite))
        block.items = [item for item in block.items if item.reason]
        return block if block.items else None

    def _explorer(self, block: ExplorerBlock) -> Block | None:
        """式子没有出处的，或者标题里的数查不到的，不画。"""
        cites = _listed(_found(block.cite))
        block.text = self._proven(block.text, cites)
        return block if cites and self._known_all(block.title, cites) else None

    def _figure(self, block: FigureBlock) -> Block:
        block.text = self._proven(block.text, ())
        return block

    def _text(self, block: ProseBlock | CalloutBlock) -> Block | None:
        """正文逐句核对；小标题下面什么也不剩时一起去掉。"""
        lines, lost = list[str](), False
        for line in block.text.splitlines():
            if _HEADING.match(line) or not line.strip():
                lines.append(line)
                continue
            kept, lost = self._kept(line, block.cites, after_loss=lost)
            lines += [kept] if kept else []
        block.text = _BLANKS.sub("\n\n", "\n".join(_headed(lines))).strip()
        if block.text.count("**") % 2:
            block.text = block.text.replace("**", "")
        if not plain(block.text):
            return None
        keep_cites(block, lambda _, used: used)
        if isinstance(block, CalloutBlock):
            block.title = self._proven(block.title, block.cites)
        return block

    def _kept(
        self, line: str, cites: Sequence[Cite], *, after_loss: bool
    ) -> tuple[str, bool]:
        """一行里查得到的句子，和最后一句是不是去掉了。

        去掉一句以后，后面接着它往下说的也读不通了，一起去掉；``after_loss`` 表示上一行就
        断在那里。
        """
        lead = _ITEM.match(line)
        start = lead.end() if lead else 0
        body, kept, lost = line[start:], list[str](), after_loss
        for sentence in sentences(body):
            marks = [mark for each in clauses(sentence) for mark in each.marks]
            own = [cites[mark - 1] for mark in marks if 0 < mark <= len(cites)]
            good = all(cite.found for cite in own) and self._known_all(sentence, own)
            if good and not (lost and not stands_alone(sentence)):
                kept.append(sentence)
                lost = False
            else:
                self.dropped += 1
                lost = True
        joint = "" if lang_of(body) == "zh" else " "
        return (line[:start] + joint.join(kept) if kept else ""), lost

    def _timeline(self, block: TimelineBlock) -> Block | None:
        """每一步都要点得出是哪篇、查得到原文；年月和称呼以名片上的为准。"""
        steps = {}
        for item in block.items:
            card, cite = self._brief.cards.get(item.paper), _found(item.cite)
            if card and cite and self._known_all(item.detail, [cite]):
                item.date = card.published[:7]
                item.title = self._brief.names[item.paper]
                steps.setdefault(item.paper, item)
            else:
                self.dropped += 1
        block.items = sorted(steps.values(), key=lambda each: each.date)
        if len(block.items) < _STEPS:
            return None
        ends = f"{block.items[0].title} → {block.items[-1].title}"
        block.title = self._proven(block.title, iter_cites(block)) or ends
        return block

    def _table(self, block: TableBlock) -> Block | None:
        """引文对不上的格子清空，空得没法比的一行去掉。"""
        least = min(_CELLS, len(block.columns))
        for column in block.columns:
            column.label = self._brief.names.get(column.paper, column.label)
        rows = []
        for row in block.rows:
            for cell in row.cells:
                if cell.cite and (not cell.cite.found or _astray(cell.cite)):
                    cell.text, cell.mark, cell.cite = "", "", None
                    self.dropped += 1
            if sum(bool(cell.text or cell.mark) for cell in row.cells) >= least:
                rows.append(row)
        block.rows = rows
        return block if len(rows) >= _ROWS else None

    def _flow(self, block: FlowBlock) -> Block | None:
        """说明查不到就不写说明；名称查不到，这张图就不画。"""
        for node in block.nodes:
            cited, node.cite = node.cite, _found(node.cite)
            lost = cited is not None and node.cite is None
            if node.detail and (
                lost or not self._known_all(node.detail, _listed(node.cite))
            ):
                node.detail = ""
                self.dropped += 1
        cites = iter_cites(block)
        named = [block.title, *(node.label for node in block.nodes)]
        return block if all(self._known_all(text, cites) for text in named) else None

    # ---- 数 ----

    def _proven(self, text: str, cites: Sequence[Cite]) -> str:
        """去掉写着查不到的数的句子。"""
        said = sentences(text)
        kept = [part for part in said if self._known_all(part, cites)]
        if len(kept) == len(said):
            return text
        self.dropped += len(said) - len(kept)
        return ("" if lang_of(text) == "zh" else " ").join(kept)

    def _known_all(self, text: str, cites: Sequence[Cite]) -> bool:
        """一句话里的数是不是都查得到；公式里的只看写得很细的。"""
        words = _LABELS.sub(" ", plain(text))
        formulas = " ".join(_FORMULA.findall(words))
        wanted = [*claimed(_FORMULA.sub(" ", words)), *telling(formulas)]
        return all(self._known(claim, cites) for claim in wanted)

    def _known(self, claim: Numeral, cites: Sequence[Cite]) -> bool:
        """写在引文里、由它四舍五入来的，或是程序数的；不在引文里的，要印在所引的论文里。"""
        quoted = [each for cite in cites for each in numerals(cite.quote)]
        if stated([claim], [*quoted, *self._facts]) or rounded(claim, quoted):
            return True
        originals = self._brief.originals
        keys = {cite.paper for cite in cites} & originals.keys() or originals.keys()
        pages = (
            on_page(text) for key in keys for text in originals[key].pages.values()
        )
        if claim.telling:
            return any(printed(claim, page) for page in pages)
        return any(stated([claim], page) for page in pages)


def _headed(lines: Sequence[str]) -> list[str]:
    """去掉下面一句话也没有的小标题。"""
    kept, below = list[str](), False
    for line in reversed(lines):
        heading = _HEADING.match(line)
        if not heading or below:
            kept.append(line)
        below = not heading and (below or bool(line.strip()))
    return kept[::-1]


def _found(cite: Cite | None) -> Cite | None:
    return cite if cite and cite.found else None


def _listed(cite: Cite | None) -> list[Cite]:
    return [cite] if cite else []


def _astray(cite: Cite | None) -> bool:
    """引文里写着这个数，说的却是同一块里的另一项。"""
    return cite is not None and any(each.why == "row" for each in cite.said)


def _parts(value: object) -> Iterable[Any]:
    """一块的各个构件，不含出处本身。"""
    if isinstance(value, BaseModel) and not isinstance(value, Cite):
        yield value
        for name in type(value).model_fields:
            yield from _parts(getattr(value, name))
    elif isinstance(value, list):
        for item in value:
            yield from _parts(item)


def _neat(block: Block) -> Block:
    """去掉中文旁边手打的空格；照抄的原文不动。"""
    for part in _parts(block):
        for name in type(part).model_fields.keys() - _VERBATIM:
            value = getattr(part, name)
            if isinstance(value, str):
                setattr(part, name, tight(value))
    return block


__all__ = ["Proofs"]
