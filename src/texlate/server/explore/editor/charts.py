"""核对图、表、脉络和清单里写的话；图上画的数 ``blockio`` 已经核对过。

名称里有查不到的数，去掉那一项；去掉以后撑不起来的，整块不登。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, Final

from texlate.server.schemas.blocks import (
    BarsBlock,
    ExplorerBlock,
    FigureBlock,
    FlowBlock,
    LinesBlock,
    PapersBlock,
    ScatterBlock,
    StatsBlock,
    TableBlock,
    TimelineBlock,
    iter_cites,
)

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence

    from texlate.server.explore.brief import Brief
    from texlate.server.explore.editor.ledger import Ledger
    from texlate.server.schemas.blocks import Block, Cite

#: 一条脉络至少几步；表格至少几行，一行至少几格有字
_STEPS, _ROWS, _CELLS = 3, 2, 2
#: 几种图各把一项一项的放在哪，至少剩几项才画：只剩一根柱子、一个点的图不如不画
_MARKS: Final[dict[type, tuple[str, int]]] = {
    BarsBlock: ("items", 2),
    ScatterBlock: ("points", 2),
    LinesBlock: ("series", 1),
    StatsBlock: ("items", 1),
}
#: 标题去掉以后，用这么多项的名称代替
_TITLED: Final = 3


class Charts:
    """同一则里的图表；去掉了几处记在 ``ledger`` 里。"""

    def __init__(self, brief: Brief, ledger: Ledger, *, proposing: bool) -> None:
        """``proposing`` 表示画的是助手提议的实验，不是论文里的事。"""
        self._brief, self._ledger, self._proposing = brief, ledger, proposing

    def settle(self, block: Block) -> bool:
        """就地去掉一块里查不到的；撑不起来的，或者没有要它写的块，为假。"""
        check: Any = {
            BarsBlock: self._chart,
            ScatterBlock: self._chart,
            LinesBlock: self._chart,
            StatsBlock: self._chart,
            TableBlock: self._table,
            FlowBlock: self._flow,
            TimelineBlock: self._timeline,
            PapersBlock: self._papers,
            ExplorerBlock: self._explorer,
            FigureBlock: self._figure,
        }.get(type(block))
        return bool(check and check(block))

    def _chart(self, block: BarsBlock | ScatterBlock | LinesBlock | StatsBlock) -> bool:
        """去掉张冠李戴的几项，和名称里的数查不到的几项。"""
        field, least = _MARKS[type(block)]
        cites, marks = iter_cites(block), getattr(block, field)
        kept = [mark for mark in marks if self._marked(mark, cites)]
        self._ledger.dropped += len(marks) - len(kept)
        setattr(block, field, kept)
        if len(kept) < least or not self._captioned(block, cites):
            return False
        if not (block.title or isinstance(block, StatsBlock)):
            names = [getattr(mark, "name", "") or mark.label for mark in kept]
            block.title = " · ".join(dict.fromkeys(names[:_TITLED]))
        return True

    def _marked(self, mark: Any, cites: Sequence[Cite]) -> bool:  # noqa: ANN401 -- 几种图的一项
        """图上的一项：引文说的就是它，名称里的数查得到；附注去掉查不到的。"""
        cite = getattr(mark, "cite", None)
        beside = _listed(cite) or cites
        names = (getattr(mark, name, "") for name in ("label", "name", "group"))
        if _astray(cite) or not self._all_hold(names, beside):
            return False
        if note := getattr(mark, "note", ""):
            mark.note = self._ledger.proven(note, beside, chart=True)
        return True

    def _captioned(self, block: Any, cites: Sequence[Cite]) -> bool:  # noqa: ANN401 -- 几种图表
        """标题和附注去掉查不到的；坐标上的字里有查不到的数，这张图没法看，为假。"""
        own = self._proposing
        for name in ("title", "note"):
            if text := getattr(block, name, ""):
                kept = self._ledger.proven(text, cites, chart=True, own=own)
                setattr(block, name, kept)
        axes = (getattr(block, name, "") for name in ("x_label", "y_label"))
        return self._all_hold(axes, cites)

    def _table(self, block: TableBlock) -> bool:
        """引文对不上、数查不到的格子清空，空得没法比的一行去掉。"""
        least, cites = min(_CELLS, len(block.columns)), iter_cites(block)
        for column in block.columns:
            column.label = self._brief.names.get(column.paper, column.label)
        rows = []
        for row in block.rows:
            for cell in row.cells:
                lost = cell.cite and (not cell.cite.found or _astray(cell.cite))
                if lost or not self._sound(cell.text, cell.cite):
                    cell.text, cell.mark, cell.cite = "", "", None
                    self._ledger.dropped += 1
            filled = sum(bool(cell.text or cell.mark) for cell in row.cells)
            if filled >= least and self._all_hold([row.label], cites):
                rows.append(row)
        block.rows = rows
        heads = [column.label for column in block.columns]
        return (
            len(rows) >= _ROWS
            and self._captioned(block, cites)
            and self._all_hold(heads, cites)
        )

    def _flow(self, block: FlowBlock) -> bool:
        """说明查不到就不写说明；画上去的名称查不到，这张图就不画。"""
        for node in block.nodes:
            cited, node.cite = node.cite, _found(node.cite)
            lost = cited is not None and node.cite is None
            if node.detail and (lost or not self._sound(node.detail, node.cite)):
                node.detail = ""
                self._ledger.dropped += 1
        cites = iter_cites(block)
        labels = [part.label for part in (*block.nodes, *block.edges)]
        if not self._all_hold(labels, cites) or not self._captioned(block, cites):
            return False
        block.title = block.title or f"{block.nodes[0].label} → {block.nodes[-1].label}"
        return True

    def _timeline(self, block: TimelineBlock) -> bool:
        """每一步都要点得出是哪篇、查得到原文；年月和称呼以名片上的为准。"""
        steps = {}
        for item in block.items:
            card, cite = self._brief.cards.get(item.paper), _found(item.cite)
            if card and cite and self._ledger.holds(item.detail, [cite]):
                item.date = card.published[:7]
                item.title = self._brief.names[item.paper]
                steps.setdefault(item.paper, item)
            else:
                self._ledger.dropped += 1
        block.items = sorted(steps.values(), key=lambda each: each.date)
        if len(block.items) < _STEPS:
            return False
        ends = f"{block.items[0].title} → {block.items[-1].title}"
        block.title = self._ledger.proven(block.title, iter_cites(block)) or ends
        return True

    def _papers(self, block: PapersBlock) -> bool:
        for item in block.items:
            item.cite = _found(item.cite)
            item.reason = self._ledger.proven(item.reason, _listed(item.cite))
        block.items = [item for item in block.items if item.reason]
        block.title = self._ledger.proven(block.title)
        return bool(block.items)

    def _explorer(self, block: ExplorerBlock) -> bool:
        """式子没有出处的，或者标题里的数查不到的，不画。"""
        cites = _listed(_found(block.cite))
        block.text = self._ledger.proven(block.text, cites, chart=True)
        return bool(cites) and self._all_hold([block.title], cites)

    def _figure(self, block: FigureBlock) -> bool:
        block.text = self._ledger.proven(block.text)
        return True

    # ---- 数 ----

    def _sound(self, text: str, cite: Cite | None) -> bool:
        """格子或说明里的数都查得到。"""
        return self._ledger.holds(text, _listed(cite), own=self._proposing)

    def _all_hold(self, texts: Iterable[str], cites: Sequence[Cite]) -> bool:
        """图表上的几个名称里的数都查得到。"""
        own = self._proposing
        return all(
            self._ledger.holds(text, cites, chart=True, own=own) for text in texts
        )


def _found(cite: Cite | None) -> Cite | None:
    return cite if cite and cite.found else None


def _listed(cite: Cite | None) -> list[Cite]:
    return [cite] if cite else []


def _astray(cite: Cite | None) -> bool:
    """引文里写着这个数，说的却是同一块里的另一项。"""
    return cite is not None and any(each.why == "row" for each in cite.said)


__all__ = ["Charts"]
