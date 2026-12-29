"""星图布局：不重叠、群间有水、像的挨着；同一个库总得到同一张图，改动只惊动附近。"""

from __future__ import annotations

import math
import os
import statistics
import subprocess
import sys
from dataclasses import replace
from pathlib import Path
from typing import TYPE_CHECKING

import pytest
from atlas_kit import chart_of, library, measure, without

from texlate.server.explore.corpus import Corpus
from texlate.server.explore.crowd import Chart
from texlate.server.explore.layout import adapt, arrange
from texlate.server.explore.seas import HEIGHT, WIDTH, divide

if TYPE_CHECKING:
    from texlate.server.explore.layout import Layout

#: 合格线，距离以相邻节点的间距计：两岛之间的水面、最大的空白、旧点移动的中位数与上限
_WATER = 1.8
_EMPTY = 3.5
_STILL = 0.6
_FAR = 2
_LAND = 0.4


def _moves(old: Layout, new: Layout) -> list[float]:
    """两张图里都有的节点各自移动了多远，以间距计，升序。"""
    both = old.spots.keys() & new.spots.keys()
    return sorted(math.dist(old.spots[k], new.spots[k]) / old.unit for k in both)


@pytest.mark.parametrize(("size", "gain"), [(5, 1.0), (18, 1.4), (80, 1.8), (300, 3.0)])
def test_map_is_readable_at_every_library_size(size: int, gain: float) -> None:
    """不叠、有水、不留大片空白，且最像的几篇多半挨着（``gain`` 是随便摆放的几倍）。"""
    chart = chart_of(library(size))
    score = measure(chart, arrange(chart))
    assert score.overlaps == 0
    assert score.water >= _WATER
    assert score.emptiness <= _EMPTY
    assert score.land >= _LAND
    assert score.kept >= gain * score.chance


@pytest.mark.parametrize("seed", [1, 2, 3, 4, 5])
def test_map_fills_a_landscape_frame(seed: int) -> None:
    """不同的库都铺成横向画面，坐标不出边框。"""
    chart = chart_of(library(80, seed))
    layout = arrange(chart)
    assert 4 / 3 <= measure(chart, layout).aspect <= 16 / 9
    spots = [layout.at(key) for key in layout.spots]
    assert max(abs(x) for x, _ in spots) <= WIDTH / 2
    assert max(abs(y) for _, y in spots) <= HEIGHT / 2


@pytest.mark.parametrize("size", [0, 1, 2])
def test_tiny_library_still_gets_a_map(size: int) -> None:
    """空库与一两篇的库不是错误。"""
    assert len(arrange(chart_of(library(size))).spots) == size


def test_order_of_papers_does_not_change_the_map() -> None:
    """同样的论文，读入顺序不同也是同一张图。"""
    corpus = library(40)
    shuffled = Corpus(dict(reversed(corpus.papers.items())), corpus.groups)
    assert arrange(chart_of(shuffled)) == arrange(chart_of(corpus))


def test_map_is_the_same_after_a_restart() -> None:
    """集合的遍历顺序每个进程都不同，不能影响结果。"""
    code = (
        "from atlas_kit import chart_of, library\n"
        "from texlate.server.explore.layout import arrange\n"
        "print(arrange(chart_of(library(18))).model_dump_json())"
    )
    here = Path(__file__).parent
    paths = (here, here.parents[1] / "src")
    env = os.environ | {"PYTHONPATH": os.pathsep.join(map(str, paths))}
    seen = {
        subprocess.run(  # noqa: S603 -- 固定的代码，由当前解释器执行
            [sys.executable, "-c", code],
            env=env | {"PYTHONHASHSEED": seed},
            capture_output=True,
            text=True,
            check=True,
        ).stdout
        for seed in ("1", "2")
    }
    assert len(seen) == 1


def test_unchanged_library_keeps_its_layout() -> None:
    """节点与归属都没变，旧布局原样返回。"""
    chart = chart_of(library(18))
    layout = arrange(chart)
    assert adapt(chart, layout) is layout


@pytest.mark.parametrize(("size", "added"), [(18, 1), (18, 3), (80, 1), (80, 8)])
def test_new_papers_only_nudge_old_ones(size: int, added: int) -> None:
    """新论文进来，旧点多半移动不到一个节点的距离，而且图依旧合格。"""
    corpus = library(size)
    newest = list(corpus.papers)[-added:]
    old = arrange(chart_of(without(corpus, newest)))
    chart = chart_of(corpus)
    new = adapt(chart, old)
    moves = _moves(old, new)
    assert statistics.median(moves) < _STILL
    assert moves[-1] < _FAR
    score = measure(chart, new)
    assert score.overlaps == 0
    assert score.water >= _WATER


def test_removing_papers_leaves_the_rest_in_place() -> None:
    """删掉几篇，其余的不必搬家。"""
    corpus = library(40)
    fewer = without(corpus, list(corpus.papers)[:3])
    old = arrange(chart_of(corpus))
    new = adapt(chart_of(fewer), old)
    assert new.spots.keys() == fewer.papers.keys()
    assert statistics.median(_moves(old, new)) < _STILL


def test_new_direction_gets_its_own_island() -> None:
    """拆出一个新方向时，它与别的群之间也隔着水面，其他论文大体不动。"""
    corpus = library(40)
    movers = [k for k, p in corpus.papers.items() if p.group_id == "g0"][:4]
    papers = {
        key: replace(paper, group_id="new") if key in movers else paper
        for key, paper in corpus.papers.items()
    }
    old = arrange(chart_of(corpus))
    chart = chart_of(Corpus(papers, {**corpus.groups, "new": "新方向"}))
    new = adapt(chart, old)
    score = measure(chart, new)
    assert (score.overlaps, new.islands[movers[0]]) == (0, "new")
    assert score.water >= _WATER


def test_large_growth_is_arranged_anew_with_old_directions_kept() -> None:
    """一下多出很多论文就整体重摆，但原来在左边的群仍在左边。"""
    corpus = library(80)
    old = arrange(chart_of(without(corpus, list(corpus.papers)[30:])))
    new = adapt(chart_of(corpus), old)
    assert new.settled == len(corpus.papers)
    shared = sorted(old.seas.keys() & new.seas.keys())
    left = [(old.seas[name][0], new.seas[name][0]) for name in shared]
    assert min(left)[1] < max(left)[1]


def test_seas_are_shared_out_by_size_and_kinship() -> None:
    """面积按规模分，关系最近的两群相邻。"""
    ties = [[0, 0.9, 0, 0.1], [0.9, 0, 0.1, 0], [0, 0.1, 0, 0.1], [0.1, 0, 0.1, 0]]
    seas = divide([4, 1, 1, 1], ties)
    assert seas[0].spread[0] * seas[0].spread[1] > 4 * (
        seas[2].spread[0] * seas[2].spread[1]
    )
    away = [math.dist((seas[0].x, seas[0].y), (s.x, s.y)) for s in seas]
    assert away[1] == min(away[1:])


def test_unrelated_papers_are_not_pulled_together_by_noise() -> None:
    """关系全都很弱时，不把最不弱的一对当作很像。"""
    keys = [f"p{i}" for i in range(6)]
    weak = Chart(dict.fromkeys(keys, "all"), dict.fromkeys(keys, 1.0), lambda *_: 0.01)
    layout = arrange(weak)
    spots = [layout.at(key) for key in keys]
    nearest = [min(math.dist(a, b) for b in spots if b != a) for a in spots]
    assert max(nearest) < 1.6 * min(nearest)
