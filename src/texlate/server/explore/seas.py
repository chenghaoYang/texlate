"""海域：把画面分给各个星群，面积与规模相称，关系近的星群相邻。

每个星群分到加权 Voronoi 图里的一格（凸多边形），星群之间因此总隔着一道水面，
画面的四角也不会空着。这里只做几何，不关心节点是什么；同样的输入得到同样的划分。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from itertools import combinations
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from collections.abc import Sequence

type Point = tuple[float, float]
type Matrix = Sequence[Sequence[float]]

#: 画面的宽和高，长宽比介于 4:3 与 16:9 之间；原点在正中
WIDTH: Final = 2.0
HEIGHT: Final = 1.4

#: 用网格点数代替求多边形面积
_COLUMNS, _ROWS = 36, 25
_GRID: Final[list[Point]] = [
    ((i + 0.5) / _COLUMNS * WIDTH - WIDTH / 2, (j + 0.5) / _ROWS * HEIGHT - HEIGHT / 2)
    for j in range(_ROWS)
    for i in range(_COLUMNS)
]
_CELL = WIDTH * HEIGHT / len(_GRID)
_ROUNDS = 90
#: 每轮向格心移动的比例，以及面积差换算成权重的比例
_STEP = 0.7
_GAIN = 0.35
_EXCHANGES = 3
#: 交换两个星群至少要让关系总距离缩短这么多，否则保持原样
_WORTH = 0.97


@dataclass(frozen=True, slots=True)
class Start:
    """划分的起点：中心与权重；权重为 ``None`` 表示还没有自己的海域。"""

    x: float
    y: float
    weight: float | None = None


@dataclass(frozen=True, slots=True)
class Sea:
    """一个星群的海域。

    ``spread`` 是格子在横竖两个方向上的方差，用来把岛画成贴合格子的形状。
    ``shores`` 是与每个邻居的分界 ``(ux, uy, offset)``：``ux·x + uy·y ≥ offset``
    的一侧属于自己。
    """

    x: float
    y: float
    weight: float
    spread: Point
    shores: tuple[tuple[float, float, float], ...]


def unfold(wanted: Matrix, rounds: int = 60) -> list[Point]:
    """按两两的目标距离摆点（SMACOF），从圆周出发逐步逼近。"""
    count = len(wanted)
    if count == 1:
        return [(0.0, 0.0)]
    turn = 2 * math.pi / count
    points = [(math.cos(turn * i), math.sin(turn * i)) for i in range(count)]
    for _ in range(rounds):
        points = [_pulled(i, points, wanted[i]) for i in range(count)]
    return points


def _pulled(index: int, points: list[Point], wanted: Sequence[float]) -> Point:
    """其他各点都希望它退到目标距离上，越近的目标说话越有分量。"""
    px, py = points[index]
    sx = sy = total = 0.0
    for other, (qx, qy) in enumerate(points):
        if other == index:
            continue
        want = wanted[other]
        weight = 1 / (want * want)
        away = math.hypot(px - qx, py - qy) or 1e-6
        sx += weight * (qx + want * (px - qx) / away)
        sy += weight * (qy + want * (py - qy) / away)
        total += weight
    return sx / total, sy / total


def divide(
    areas: Sequence[float], ties: Matrix, start: Sequence[Start] | None = None
) -> list[Sea]:
    """按 ``areas`` 的比例分配画面，``ties`` 是两两关系强度。

    给出 ``start`` 时沿用那里的方位；其中权重为 ``None`` 的是新来的星群，有新来的
    中心才会移动，否则只挪岸线。
    """
    share = WIDTH * HEIGHT / sum(areas)
    shares = [area * share for area in areas]
    if start is not None:
        division = _Division(start, shares)
        crowded = any(s.weight is None for s in start)
        division.settle(_ROUNDS // 2, _STEP if crowded else 0)
        return division.seas()
    division = _Division([Start(*point) for point in _outline(ties)], shares)
    division.settle(_ROUNDS)
    for _ in range(_EXCHANGES):
        pair = _better_order(division.points, ties)
        if pair is None:
            break
        division.exchange(*pair)
        division.settle(_ROUNDS // 2)
    return division.seas()


def _outline(ties: Matrix) -> list[Point]:
    """关系越强放得越近，再把最长的方向转到水平、铺开到画面里。"""
    count = range(len(ties))
    top = max((max(row) for row in ties), default=0) or 1
    points = unfold(
        [[1.0 if i == j else 1.6 - ties[i][j] / top for j in count] for i in count]
    )
    cx = sum(x for x, _ in points) / len(points)
    cy = sum(y for _, y in points) / len(points)
    points = [(x - cx, y - cy) for x, y in points]
    xx = sum(x * x for x, _ in points)
    yy = sum(y * y for _, y in points)
    xy = sum(x * y for x, y in points)
    angle = 0.5 * math.atan2(2 * xy, xx - yy)
    cos, sin = math.cos(angle), math.sin(angle)
    points = [(x * cos + y * sin, y * cos - x * sin) for x, y in points]
    wide = max(abs(x) for x, _ in points) or 1
    tall = max(abs(y) for _, y in points) or 1
    return [(x / wide * WIDTH * 0.36, y / tall * HEIGHT * 0.33) for x, y in points]


def _better_order(points: list[Point], ties: Matrix) -> tuple[int, int] | None:
    """对调后关系总距离缩短最多的一对；没有明显改善时返回 ``None``。"""
    order = list(range(len(points)))
    best = _WORTH * _strain(points, ties, order)
    found = None
    for a, b in combinations(range(len(points)), 2):
        order[a], order[b] = b, a
        strain = _strain(points, ties, order)
        order[a], order[b] = a, b
        if strain < best:
            best, found = strain, (a, b)
    return found


def _strain(points: list[Point], ties: Matrix, order: list[int]) -> float:
    return sum(
        ties[i][j] * math.dist(points[order[i]], points[order[j]])
        for i, j in combinations(range(len(points)), 2)
    )


class _Division:
    """正在调整的划分：中心反复移到格心，权重按面积差增减，直到各得其所。"""

    def __init__(self, start: Sequence[Start], shares: Sequence[float]) -> None:
        self.points: list[Point] = [(s.x, s.y) for s in start]
        self._weights = [s.weight or 0.0 for s in start]
        self._shares = shares
        self._spreads: list[Point] = [(1.0, 1.0)] * len(start)

    def settle(self, rounds: int, step: float = _STEP) -> None:
        for _ in range(rounds):
            cells: list[list[Point]] = [[] for _ in self.points]
            for spot in _GRID:
                cells[self._owner(spot)].append(spot)
            for index, cell in enumerate(cells):
                self._adjust(index, cell, step)

    def _owner(self, spot: Point) -> int:
        x, y = spot
        best, owner = math.inf, 0
        for index, (px, py) in enumerate(self.points):
            away = (x - px) ** 2 + (y - py) ** 2 - self._weights[index]
            if away < best:
                best, owner = away, index
        return owner

    def _adjust(self, index: int, cell: list[Point], step: float) -> None:
        self._weights[index] += _GAIN * (self._shares[index] - len(cell) * _CELL)
        if not cell:
            return
        gx = sum(x for x, _ in cell) / len(cell)
        gy = sum(y for _, y in cell) / len(cell)
        px, py = self.points[index]
        self.points[index] = (px + step * (gx - px), py + step * (gy - py))
        self._spreads[index] = (
            sum((x - gx) ** 2 for x, _ in cell) / len(cell) + 1e-6,
            sum((y - gy) ** 2 for _, y in cell) / len(cell) + 1e-6,
        )

    def exchange(self, a: int, b: int) -> None:
        points, weights = self.points, self._weights
        points[a], points[b] = points[b], points[a]
        weights[a], weights[b] = weights[b], weights[a]

    def seas(self) -> list[Sea]:
        count = range(len(self.points))
        return [
            Sea(
                *self.points[i],
                self._weights[i],
                self._spreads[i],
                tuple(self._shore(i, j) for j in count if j != i),
            )
            for i in count
        ]

    def _shore(self, mine: int, other: int) -> tuple[float, float, float]:
        (ax, ay), (bx, by) = self.points[mine], self.points[other]
        away = math.hypot(ax - bx, ay - by) or 1e-6
        reach = ax * ax + ay * ay - self._weights[mine]
        limit = bx * bx + by * by - self._weights[other]
        return (ax - bx) / away, (ay - by) / away, (reach - limit) / (2 * away)


__all__ = ["HEIGHT", "WIDTH", "Point", "Sea", "Start", "divide", "unfold"]
