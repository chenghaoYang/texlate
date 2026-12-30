"""表格里每一格占哪几行哪几列，以及只留下其中几行时怎样重写合并的格子。"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, NamedTuple

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence

type Place = tuple[int, int]


class Spot(NamedTuple):
    """一格占的地方：从第几列起占几列，写在第几行第几格，往下到第几行为止。"""

    column: int
    width: int
    row: int
    cell: int
    last: int

    @property
    def place(self) -> Place:
        """写在第几行第几格。"""
        return self.row, self.cell

    def above(self, other: Spot) -> bool:
        """是否在另一格的上方，至少有一列对着。"""
        return (
            self.row < other.row
            and self.column < other.column + other.width
            and other.column < self.column + self.width
        )


@dataclass(frozen=True, slots=True)
class Excerpt:
    """只留了几行的表格，以及原来的行和格现在在哪里。

    ``gaps`` 是在现在的第几行之前略去了几行；略去的在最后时，行号等于总行数。合并的格子
    被略去的行截成几段时，每段都写一遍，``places`` 里就有几处。
    """

    table: dict[str, Any]
    gaps: list[tuple[int, int]]
    rows: dict[int, int]
    places: Mapping[Place, list[Place]]


def grid_of(rows: Sequence[Mapping[str, Any]]) -> list[list[Spot]]:
    """每一行从左到右有哪些格，从上面合并下来的也在内。"""
    grid: list[list[Spot]] = []
    for index, row in enumerate(rows):
        line = [spot for spot in (grid[-1] if grid else ()) if spot.last >= index]
        taken = {
            c for spot in line for c in range(spot.column, spot.column + spot.width)
        }
        column = 0
        for number, cell in enumerate(row["cells"]):
            while column in taken:
                column += 1
            width, last = cell.get("span", 1), index + cell.get("rows", 1) - 1
            line.append(Spot(column, width, index, number, last))
            column += width
        grid.append(sorted(line))
    return grid


def excerpt(
    table: Mapping[str, Any], grid: Sequence[Sequence[Spot]], kept: Sequence[int]
) -> Excerpt:
    """只留下 ``kept`` 这几行（从小到大）；合并的格子盖着略去的行时，格数相应减少。"""
    rows: list[dict[str, Any]] = []
    gaps: list[tuple[int, int]] = []
    places: dict[Place, list[Place]] = defaultdict(list)
    for index, at in enumerate(kept):
        skipped = at - (kept[index - 1] + 1 if index else 0)
        if skipped:
            gaps.append((index, skipped))
        run = _run(kept[index:])
        cells = []
        for spot in grid[at]:
            if spot.row != at and not skipped:  # 上一行已经写过
                continue
            places[spot.place].append((index, len(cells)))
            cell = table["rows"][spot.row]["cells"][spot.cell]
            height = min(spot.last - at + 1, run)
            cells.append({k: v for k, v in cell.items() if k != "rows"})
            if height > 1:
                cells[-1]["rows"] = height
        rows.append(table["rows"][at] | {"cells": cells})
    if left := len(grid) - 1 - kept[-1]:
        gaps.append((len(kept), left))
    return Excerpt(
        table={**table, "rows": rows},
        gaps=gaps,
        rows={at: index for index, at in enumerate(kept)},
        places=places,
    )


def _run(kept: Sequence[int]) -> int:
    """从头数起有几行是连着的。"""
    return next((n for n, at in enumerate(kept) if at != kept[0] + n), len(kept))


__all__ = ["Excerpt", "Place", "Spot", "excerpt", "grid_of"]
