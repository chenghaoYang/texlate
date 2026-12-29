"""待布局的节点与它们之间的关系：同群两两有多像，各群之间联系多紧，各占多大地方。"""

from __future__ import annotations

import math
from dataclasses import dataclass
from itertools import combinations
from typing import TYPE_CHECKING

from texlate.server.explore.seas import HEIGHT, WIDTH, Point, Start

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Mapping

#: 每个节点占地（以间距的平方计）与岸线外的留白（以间距计）
_FOOTPRINT = 1.35
_BEACH = 0.95
#: 岛连同留白占画面的比例；大于 1 是因为留白可以挤一挤
_FILL = 1.12
#: 全群关系都很弱时，以此为“最像”的下限，避免把噪声放大
_FLOOR = 0.12


@dataclass(frozen=True, slots=True)
class Chart:
    """待布局的节点：所属星群、占地半径（以间距为单位）与两两关系强度（0 到 1）。"""

    island: Mapping[str, str]
    room: Mapping[str, float]
    affinity: Callable[[str, str], float]


class Crowd:
    """按编号存放的节点与它们之间的关系，编号按键名升序。"""

    def __init__(self, chart: Chart) -> None:
        """算出全部两两关系，是布局里最费时的一步。"""
        self.keys = sorted(chart.island)
        self.names = sorted(set(chart.island.values()))
        index = {name: i for i, name in enumerate(self.names)}
        self.home = [index[chart.island[key]] for key in self.keys]
        self.room = [chart.room[key] for key in self.keys]
        self.members: list[list[int]] = [[] for _ in self.names]
        for node, home in enumerate(self.home):
            self.members[home].append(node)
        #: 每个节点与各星群的关系总和
        self.toward = [[0.0] * len(self.names) for _ in self.keys]
        #: 同群两两的相对强度：1 表示互为最像
        self.bonds = self._relate(chart.affinity)

    def _relate(
        self, affinity: Callable[[str, str], float]
    ) -> dict[tuple[int, int], float]:
        raw: dict[tuple[int, int], float] = {}
        top = [_FLOOR] * len(self.keys)
        for i, j in combinations(range(len(self.keys)), 2):
            value = affinity(self.keys[i], self.keys[j])
            if self.home[i] == self.home[j]:
                raw[i, j] = value
                top[i], top[j] = max(top[i], value), max(top[j], value)
            else:
                self.toward[i][self.home[j]] += value
                self.toward[j][self.home[i]] += value
        return {
            (i, j): min(1.0, 2 * value / (top[i] + top[j]))
            for (i, j), value in raw.items()
        }

    def _mass(self, home: int) -> float:
        return sum(self.room[node] ** 2 for node in self.members[home])

    def radius(self, home: int) -> float:
        """岛的半径，以间距计。"""
        return math.sqrt(self._mass(home) * _FOOTPRINT / math.pi)

    def areas(self) -> list[float]:
        """各岛连同岸边留白的面积，以间距的平方计。"""
        return [
            math.pi * (self.radius(home) + _BEACH) ** 2
            for home in range(len(self.names))
        ]

    def ideal_unit(self) -> float:
        """让全部岛恰好铺满画面的间距。"""
        return math.sqrt(_FILL * WIDTH * HEIGHT / sum(self.areas()))

    def ties(self) -> list[list[float]]:
        """星群之间的关系强度，已按规模归一。"""
        out = [[0.0] * len(self.names) for _ in self.names]
        for node, home in enumerate(self.home):
            for other, value in enumerate(self.toward[node]):
                out[home][other] += value
        for a, row in enumerate(out):
            for b in range(len(row)):
                row[b] /= math.sqrt(len(self.members[a]) * len(self.members[b]))
        return out

    def starts(self, old: Mapping[str, tuple[float, float, float]]) -> list[Start]:
        """沿用旧图里的海域；新星群从与它关系最近的几处之间开始。"""
        ties = self.ties()
        known = {i: old[name] for i, name in enumerate(self.names) if name in old}
        out = []
        for home in range(len(self.names)):
            if home in known:
                out.append(Start(*known[home]))
                continue
            x, y = barycentre((known[i][:2], ties[home][i] + 1e-6) for i in known)
            # 略微错开，两个新星群不会从同一点出发。
            out.append(Start(x + 0.02 * math.cos(home), y + 0.02 * math.sin(home)))
        return out


def barycentre(pull: Iterable[tuple[Point, float]]) -> Point:
    """加权重心；没有点时为原点。"""
    sx = sy = total = 0.0
    for (x, y), weight in pull:
        sx, sy, total = sx + x * weight, sy + y * weight, total + weight
    return (sx / total, sy / total) if total else (0.0, 0.0)


__all__ = ["Chart", "Crowd", "barycentre"]
