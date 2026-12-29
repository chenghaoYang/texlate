"""星图布局：给每个节点一个位置，像的挨得近，星群之间留出水面。

先由 ``seas`` 把画面分给各星群，再在各自的海域里摆节点：按相似度展开，反复让节点
靠近与它最像的几个并互相让开，最后对调放错的两两。没有随机数，同样的输入得到同样
的图。

位置会存下来。``adapt`` 在旧图上接着排，旧节点只为新来的让出位置；``arrange`` 整体
重摆，给出旧图时沿用原来的方位。
"""

from __future__ import annotations

import math
from dataclasses import replace
from itertools import combinations
from typing import TYPE_CHECKING

from pydantic import BaseModel

from texlate.server.explore.crowd import Crowd, barycentre
from texlate.server.explore.seas import HEIGHT, WIDTH, Point, Sea, divide, unfold

if TYPE_CHECKING:
    from texlate.server.explore.crowd import Chart

#: 两岸之间的水面宽度，以间距计
_WATER = 1.9
#: 节点很少时间距不再放大，免得几篇论文散在四角
_WIDEST = 0.34

_STEPS = 160
_EXCHANGE_EVERY = 20
_CLOSEST = 6
#: 关系弱于此的两篇不互相牵引
_FAINT = 0.02

#: 残余重叠低于此算排好；超过容忍值就缩小间距再试
_SETTLED = 0.03
_TOLERATED = 0.1
_PASSES = 90
_SHRINK = 0.96

#: 节点数比上次整体摆放多出或少掉这么多时，不再修补旧图
_GROWN = 1.4
_SHRUNK = 0.6
_NEWCOMERS = 0.35
#: 旧节点让位时只承担一小部分
_YIELD = 0.15
_ADAPT_STEPS = 40

#: 外框长宽比的目标，以及为此最多把画面横向或竖向拉长多少
_ASPECT = 1.45
_SKEW = 1.2


class Layout(BaseModel):
    """落盘的布局。

    ``unit`` 是相邻节点的间距，``seas`` 是各星群海域的中心与权重，``settled`` 是上次
    整体摆放时的节点数。``spots`` 是计算用的坐标，画图用 ``at``：按 ``scale`` 铺满画面。
    """

    unit: float
    spots: dict[str, Point]
    islands: dict[str, str]
    seas: dict[str, tuple[float, float, float]]
    settled: int
    scale: Point = (1.0, 1.0)

    def at(self, key: str) -> Point:
        """画面上的位置，横竖都不超过画面的一半。"""
        (x, y), (sx, sy) = self.spots[key], self.scale
        return round(x * sx, 4), round(y * sy, 4)


def arrange(chart: Chart, old: Layout | None = None) -> Layout:
    """整体摆放。"""
    crowd = Crowd(chart)
    if not crowd.keys:
        return Layout(unit=_WIDEST, spots={}, islands={}, seas={}, settled=0)
    known = old.seas.keys() & set(crowd.names) if old else set()
    start = (
        crowd.starts(old.seas) if old and 2 * len(known) >= len(crowd.names) else None
    )
    seas = divide(crowd.areas(), crowd.ties(), start)
    scene = _Scene(crowd, seas, min(_WIDEST, crowd.ideal_unit()))
    scene.launch(old if start else None)
    for step in range(_STEPS):
        scene.gather(0.32 * (1 - step / _STEPS) ** 1.1 + 0.02)
        scene.separate()
        scene.separate()
        if step % _EXCHANGE_EVERY == _EXCHANGE_EVERY - 1 and step < _STEPS - 15:
            scene.exchange()
    scene.untangle()
    scene.centre()
    return scene.layout(len(crowd.keys), scene.scale())


def adapt(chart: Chart, old: Layout) -> Layout:
    """在旧图上接着排；节点增减太多时改为整体摆放。"""
    if old.islands == dict(chart.island):
        return old
    kept = {k for k, island in chart.island.items() if old.islands.get(k) == island}
    count = len(chart.island)
    if (
        not _SHRUNK * old.settled <= count <= _GROWN * old.settled
        or count - len(kept) > _NEWCOMERS * count
    ):
        return arrange(chart, old)
    crowd = Crowd(chart)
    seas = divide(crowd.areas(), crowd.ties(), crowd.starts(old.seas))
    scene = _Scene(crowd, seas, min(old.unit, crowd.ideal_unit() * 1.05))
    scene.resume(old, kept)
    for step in range(_ADAPT_STEPS):
        scene.gather(0.3 * (1 - step / _ADAPT_STEPS) + 0.02)
        scene.separate()
    scene.untangle()
    return scene.layout(old.settled, old.scale)


class _Scene:
    """正在移动的一幅图。"""

    def __init__(self, crowd: Crowd, seas: list[Sea], unit: float) -> None:
        self.crowd = crowd
        self.seas = seas
        self.unit = unit
        self.x = [0.0] * len(crowd.keys)
        self.y = [0.0] * len(crowd.keys)
        #: 旧图里已有的节点及其原位；为空时所有节点都可以自由移动
        self._anchors: dict[int, Point] = {}
        room = crowd.room
        self._spacing = [
            (i, j, 0.5 * (room[i] + room[j]) * (0.86 + 0.54 * (1 - bond)), 0.5)
            for (i, j), bond in crowd.bonds.items()
        ]
        self._pulls = [
            (i, j, bond**3) for (i, j), bond in crowd.bonds.items() if bond**3 >= _FAINT
        ]
        self._closest = self._neighbours()

    def _neighbours(self) -> list[dict[int, float]]:
        """每个节点最像的几个，以及把它当作最像的那些。"""
        rows: list[list[tuple[float, int]]] = [[] for _ in self.crowd.keys]
        for (i, j), bond in self.crowd.bonds.items():
            rows[i].append((-bond, j))
            rows[j].append((-bond, i))
        out: list[dict[int, float]] = [{} for _ in rows]
        for node, row in enumerate(rows):
            for bond, other in sorted(row)[:_CLOSEST]:
                out[node][other] = out[other][node] = bond * bond
        return out

    # ---- 起始位置 ----

    def launch(self, old: Layout | None) -> None:
        """每个岛按两两相似度展开，再转到与邻岛、或与旧图最吻合的方向。"""
        for home, name in enumerate(self.crowd.names):
            aims = self._bearings(home)
            if old and name in old.seas:
                aims = self._remembered(home, old) or aims
            self._unfold(home, aims)

    def _unfold(self, home: int, aims: list[Point]) -> None:
        sea, members = self.seas[home], self.crowd.members[home]
        bonds = self.crowd.bonds
        wanted = [
            [1.75 - 1.35 * bonds.get((min(a, b), max(a, b)), 1.0) for b in members]
            for a in members
        ]
        points = unfold(wanted, 50)
        cx = sum(x for x, _ in points) / len(points)
        cy = sum(y for _, y in points) / len(points)
        points = [(x - cx, y - cy) for x, y in points]
        reach = max(math.hypot(*point) for point in points) or 1
        scale = 0.9 * self.unit * self.crowd.radius(home) / reach
        flip, angle = _facing(points, aims)
        cos, sin = scale * math.cos(angle), scale * math.sin(angle)
        # 沿格子的长边拉开，面积不变。
        squeeze = (sea.spread[0] / sea.spread[1]) ** 0.25
        for node, (x, y) in zip(members, points, strict=True):
            self.x[node] = sea.x + (x * cos - y * flip * sin) * squeeze
            self.y[node] = sea.y + (x * sin + y * flip * cos) / squeeze

    def _bearings(self, home: int) -> list[Point]:
        """每个节点最想朝向哪边：与某座邻岛关系越近，越想靠向它。"""
        sea, out = self.seas[home], []
        for node in self.crowd.members[home]:
            ux = uy = 0.0
            for other, value in zip(self.seas, self.crowd.toward[node], strict=True):
                dx, dy = other.x - sea.x, other.y - sea.y
                if square := dx * dx + dy * dy:
                    ux += value * dx / square
                    uy += value * dy / square
            out.append((ux, uy))
        return out

    def _remembered(self, home: int, old: Layout) -> list[Point]:
        """旧图里各节点相对岛心的方位；认识的不到一半时为空。"""
        members = self.crowd.members[home]
        x, y, _ = old.seas[self.crowd.names[home]]
        spots = [old.spots.get(self.crowd.keys[node]) for node in members]
        if 2 * sum(spot is not None for spot in spots) < len(members):
            return []
        return [(s[0] - x, s[1] - y) if s else (0.0, 0.0) for s in spots]

    def resume(self, old: Layout, kept: set[str]) -> None:
        """旧节点随海域一起平移，新来的从最像的几篇旁边进场。"""
        crowd = self.crowd
        for node, key in enumerate(crowd.keys):
            if key not in kept:
                continue
            sea = self.seas[crowd.home[node]]
            sx, sy, _ = old.seas[crowd.names[crowd.home[node]]]
            x, y = old.spots[key]
            self._anchors[node] = (x + sea.x - sx, y + sea.y - sy)
            self.x[node], self.y[node] = self._anchors[node]
        for home, members in enumerate(crowd.members):
            if not any(node in self._anchors for node in members):
                self._unfold(home, self._bearings(home))
                continue
            for node in members:
                if node not in self._anchors:
                    self.x[node], self.y[node] = self._beside(node)
        self._spacing = [
            (i, j, need, self._share(i, j)) for i, j, need, _ in self._spacing
        ]

    def _beside(self, node: int) -> Point:
        """最像的几个旧节点的重心，偏开一点以免正好压住谁。"""
        near = [
            ((self.x[other], self.y[other]), weight)
            for other, weight in self._closest[node].items()
            if other in self._anchors
        ]
        x, y = barycentre(near) if near else self._centre(self.crowd.home[node])
        turn = 2.4 * node
        return x + math.cos(turn) * self.unit / 4, y + math.sin(turn) * self.unit / 4

    def _centre(self, home: int) -> Point:
        return self.seas[home].x, self.seas[home].y

    def _share(self, i: int, j: int) -> float:
        """两个节点相撞时 ``i`` 承担多少移动。"""
        mine = _YIELD if i in self._anchors else 1.0
        other = _YIELD if j in self._anchors else 1.0
        return mine / (mine + other)

    # ---- 每一步 ----

    def gather(self, heat: float) -> None:
        """自由的节点靠向与它相像的几个，也略微靠向岛心；旧节点回到原位。"""
        x, y = self.x, self.y
        sums = [[0.0, 0.0, 1e-9] for _ in x]
        for i, j, weight in self._pulls:
            a, b = sums[i], sums[j]
            a[0] += weight * x[j]
            a[1] += weight * y[j]
            a[2] += weight
            b[0] += weight * x[i]
            b[1] += weight * y[i]
            b[2] += weight
        for home, members in enumerate(self.crowd.members):
            sea = self.seas[home]
            wide, tall = sea.spread
            # 沿格子的短边收得更紧，岛才会长成格子的形状。
            gx = 0.12 * heat * min(1.6, math.sqrt(tall / wide))
            gy = 0.12 * heat * min(1.6, math.sqrt(wide / tall))
            for node in members:
                if node in self._anchors:
                    ax, ay = self._anchors[node]
                    x[node] += 0.5 * (ax - x[node])
                    y[node] += 0.5 * (ay - y[node])
                    continue
                sx, sy, total = sums[node]
                if total > _FAINT:
                    x[node] += heat * (sx / total - x[node])
                    y[node] += heat * (sy / total - y[node])
                x[node] += gx * (sea.x - x[node])
                y[node] += gy * (sea.y - y[node])

    def separate(self) -> float:
        """靠得太近的互相让开，越过岸线的推回来；返回最严重的重叠比例。"""
        x, y, unit, worst = self.x, self.y, self.unit, 0.0
        for i, j, need, share in self._spacing:
            want = need * unit
            dx, dy = x[i] - x[j], y[i] - y[j]
            square = dx * dx + dy * dy
            if square >= want * want:
                continue
            away = math.sqrt(square)
            if away < 1e-9:  # noqa: PLR2004 -- 完全重合，按编号定个方向
                dx, dy = math.cos(2.4 * i) * 1e-6, math.sin(2.4 * i) * 1e-6
                away = 1e-6
            worst = max(worst, 1 - away / want)
            push = 0.9 * (want - away) / away
            x[i] += dx * push * share
            y[i] += dy * push * share
            x[j] -= dx * push * (1 - share)
            y[j] -= dy * push * (1 - share)
        self._contain()
        return worst

    def _contain(self) -> None:
        x, y, water = self.x, self.y, _WATER * self.unit / 2
        for home, members in enumerate(self.crowd.members):
            shores = self.seas[home].shores
            for node in members:
                for ux, uy, offset in shores:
                    over = x[node] * ux + y[node] * uy - offset - water
                    if over < 0:
                        x[node] -= 0.9 * ux * over
                        y[node] -= 0.9 * uy * over
                edge = 0.35 * self.unit * self.crowd.room[node]
                x[node] = min(WIDTH / 2 - edge, max(edge - WIDTH / 2, x[node]))
                y[node] = min(HEIGHT / 2 - edge, max(edge - HEIGHT / 2, y[node]))

    def exchange(self) -> None:
        """对调同群里两个占地相同的节点，只要两边都离各自最像的几个更近。"""
        room = self.crowd.room
        for members in self.crowd.members:
            for a, b in combinations(members, 2):
                if room[a] == room[b] and self._gain(a, b) + self._gain(b, a) > 1e-6:  # noqa: PLR2004 -- 浮点噪声
                    self.x[a], self.x[b] = self.x[b], self.x[a]
                    self.y[a], self.y[b] = self.y[b], self.y[a]

    def _gain(self, node: int, other: int) -> float:
        """``node`` 搬到 ``other`` 的位置后，离最像的几个近了多少。"""
        x, y = self.x, self.y
        return sum(
            weight
            * (
                math.hypot(x[node] - x[k], y[node] - y[k])
                - math.hypot(x[other] - x[k], y[other] - y[k])
            )
            for k, weight in self._closest[node].items()
            if k != other
        )

    # ---- 收尾 ----

    def untangle(self) -> None:
        """消除残余重叠；实在放不下就缩小间距，但不改变相对位置。"""
        worst = 1.0
        while worst >= _TOLERATED:
            for _ in range(_PASSES):
                worst = self.separate()
                if worst < _SETTLED:
                    return
            if worst >= _TOLERATED:
                self.unit *= _SHRINK

    def centre(self) -> None:
        """把外框的中心移到原点。"""
        for values, axis in ((self.x, 0), (self.y, 1)):
            shift = (max(values) + min(values)) / 2
            values[:] = [value - shift for value in values]
            self.seas = [
                replace(sea, x=sea.x - shift)
                if axis == 0
                else replace(sea, y=sea.y - shift)
                for sea in self.seas
            ]

    def scale(self) -> Point:
        """铺满画面的横竖倍数；为接近目标长宽比，允许两者略有差别。"""
        wide = 2 * max(self.x) + self.unit
        tall = 2 * max(self.y) + self.unit
        skew = min(_SKEW, max(1 / _SKEW, _ASPECT * tall / wide))
        zoom = min(WIDTH / (wide * skew), HEIGHT / tall)
        return round(zoom * skew, 4), round(zoom, 4)

    def layout(self, settled: int, scale: Point) -> Layout:
        """取整后的结果；四位小数在最大的屏幕上也不到十分之一像素。"""
        crowd = self.crowd
        return Layout(
            unit=round(self.unit, 5),
            spots={
                key: (round(self.x[i], 4), round(self.y[i], 4))
                for i, key in enumerate(crowd.keys)
            },
            islands={
                key: crowd.names[crowd.home[i]] for i, key in enumerate(crowd.keys)
            },
            seas={
                name: (round(sea.x, 5), round(sea.y, 5), round(sea.weight, 6))
                for name, sea in zip(crowd.names, self.seas, strict=True)
            },
            settled=settled,
            scale=scale,
        )


def _facing(points: list[Point], aims: list[Point]) -> tuple[int, float]:
    """翻转与旋转：让各点的方位与 ``aims`` 整体最吻合。"""
    best, choice = -1.0, (1, 0.0)
    for flip in (1, -1):
        cos = sum(
            x * u + y * flip * v for (x, y), (u, v) in zip(points, aims, strict=True)
        )
        sin = sum(
            x * v - y * flip * u for (x, y), (u, v) in zip(points, aims, strict=True)
        )
        gain = math.hypot(cos, sin)
        if gain > best + 1e-12:
            best, choice = gain, (flip, math.atan2(sin, cos))
    return choice


__all__ = ["Layout", "adapt", "arrange"]
