"""核对助手写的一则：查不到出处的话、查不到的数，逐句逐格去掉。

正文和标题在这里逐句核对，图表里写的话见 ``charts``，一个数怎样算查得到见 ``ledger``。只管
查得到查不到，一句话说得对不对程序判断不了。
"""

from __future__ import annotations

import re
from dataclasses import replace
from typing import TYPE_CHECKING, Any, Final

from pydantic import BaseModel

from texlate.server.explore.blockio import check_block
from texlate.server.explore.editor.charts import Charts
from texlate.server.explore.editor.ledger import Ledger
from texlate.server.explore.excerpt import tight
from texlate.server.explore.footnotes import clauses, keep_cites
from texlate.server.explore.pairing import check_pairs
from texlate.server.explore.stories.sentences import lang_of, sentences, stands_alone
from texlate.server.explore.weighing import weigh
from texlate.server.paper_insight import plain
from texlate.server.schemas.blocks import (
    CalloutBlock,
    Cite,
    FigureBlock,
    ProseBlock,
    iter_cites,
)

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence

    from texlate.server.explore.editor.dossier import Dossier
    from texlate.server.schemas.blocks import Block

_HEADING: Final = re.compile(r"^#+\s")
_ITEM: Final = re.compile(r"^(?:[-*]|\d+\.)\s+")
_BLANKS: Final = re.compile(r"\n{3,}")
#: 助手自己的推断以此开头；提建议、提问题的两种提示，整块都是它自己的话
_INFERRED: Final = ("推断", "Inference")
_SUGGESTING: Final = frozenset({"idea", "question"})
#: 照原文排的字段；其余给读者看的文字都去掉中文旁边手打的空格
_VERBATIM: Final = frozenset({"quote", "latex", "symbol", "expr", "id", "type"})


class Proofs:
    """核对同一则里的各块；``garbled`` 是写坏了几处。"""

    def __init__(self, dossier: Dossier) -> None:
        """``dossier`` 里有编好号的原文，和程序数出来的事实。"""
        self.garbled = 0
        self._brief = dossier.brief
        sources = self._brief.sources()
        # 该写代号的地方，助手有时写了称呼。
        names = {name: key for key, name in self._brief.names.items()}
        self._sources = replace(sources, aliases={**names, **sources.aliases})
        titles = [t for x in self._brief.cards.values() for t in (x.title, x.title_zh)]
        self._ledger = Ledger(self._sources.around, dossier.facts, [*names, *titles])
        proposing = dossier.topic.format == "gap"
        self._charts = Charts(self._brief, self._ledger, proposing=proposing)

    @property
    def dropped(self) -> int:
        """查无依据去掉了几处。"""
        return self._ledger.dropped

    def blocks(self, records: Iterable[dict[str, Any]]) -> list[Block]:
        """核对过的各块；格式不对，或去掉查不到的以后撑不起来的，不在其中。"""
        drafts = [block for record in records if (block := self._read(record))]
        self._ledger.quoted = self._originals(drafts)
        kept = [draft for draft in drafts if self._passed(draft)]
        self._ledger.quoted = self._originals(kept)
        return kept

    def line(self, text: object) -> str:
        """标题或说明：去掉写着查不到的数的句子；依据是登出来的几块引过的原文。"""
        said = self._brief.named(str(text or "").strip())
        return tight(self._ledger.proven(plain(said)))

    def _originals(self, blocks: Sequence[Block]) -> list[Cite]:
        """几块里读者看得到的原文：找得到的出处，和原图的图注。"""
        captions = [
            Cite(paper=block.paper, quote=f"{figure.caption} {figure.caption_zh}")
            for block in blocks
            if isinstance(block, FigureBlock)
            for figure in self._brief.figures.get(block.paper, ())
            if figure.id == block.figure
        ]
        return [*(cite for cite in iter_cites(blocks) if cite.found), *captions]

    def _read(self, record: dict[str, Any]) -> Block | None:
        checked = check_block(self._brief.named(record), self._sources)
        self._ledger.dropped += checked.dropped
        self.garbled += checked.garbled
        return _neat(checked.block) if checked.block else None

    def _passed(self, block: Block) -> bool:
        """就地去掉一块里查不到的，再比一遍每处引文替哪几个数作证；撑不起来时为假。"""
        written = isinstance(block, ProseBlock | CalloutBlock)
        if not (self._text(block) if written else self._charts.settle(block)):
            self._ledger.dropped += 1
            return False
        around = self._sources.around
        for cite in iter_cites(block):
            cite.numbers, cite.said = False, []
        for part in _parts(block):
            weigh(part, block, around)
        check_pairs(block, around)
        return True

    # ---- 正文 ----

    def _text(self, block: ProseBlock | CalloutBlock) -> bool:
        """逐句核对；小标题下面什么也不剩时一起去掉。"""
        own = isinstance(block, CalloutBlock) and block.tone in _SUGGESTING
        lines, lost = list[str](), False
        for line in block.text.splitlines():
            if _HEADING.match(line):
                kept = line if self._ledger.holds(line) else ""
                self._ledger.dropped += not kept
            else:
                kept, lost = self._kept(line, block.cites, own=own, after_loss=lost)
            lines += [kept] if kept or not line.strip() else []
        block.text = _BLANKS.sub("\n\n", "\n".join(_headed(lines))).strip()
        if block.text.count("**") % 2:
            block.text = block.text.replace("**", "")
        keep_cites(block, lambda _, used: used)
        if isinstance(block, CalloutBlock):
            block.title = self._ledger.proven(block.title, own=own)
        return bool(plain(block.text))

    def _kept(
        self, line: str, cites: Sequence[Cite], *, own: bool, after_loss: bool
    ) -> tuple[str, bool]:
        """一行里查得到的句子，和最后一句是不是去掉了。

        去掉一句以后，后面接着它往下说的也读不通了，一起去掉；``after_loss`` 表示上一行就
        断在那里。``own`` 表示这一块都是助手自己的话。
        """
        lead = _ITEM.match(line)
        start = lead.end() if lead else 0
        body, kept, lost = line[start:], list[str](), after_loss
        for sentence in sentences(body):
            marks = [mark for each in clauses(sentence) for mark in each.marks]
            beside = [cites[mark - 1] for mark in marks if 0 < mark <= len(cites)]
            inferred = own or plain(sentence).startswith(_INFERRED)
            good = all(cite.found for cite in beside) and self._ledger.holds(
                sentence, beside, own=inferred
            )
            if good and not (lost and not stands_alone(sentence)):
                kept.append(sentence)
                lost = False
            else:
                self._ledger.dropped += 1
                lost = True
        joint = "" if lang_of(body) == "zh" else " "
        return (line[:start] + joint.join(kept) if kept else ""), lost


def _headed(lines: Sequence[str]) -> list[str]:
    """去掉下面一句话也没有的小标题。"""
    kept, below = list[str](), False
    for line in reversed(lines):
        heading = _HEADING.match(line)
        if not heading or below:
            kept.append(line)
        below = not heading and (below or bool(line.strip()))
    return kept[::-1]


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
