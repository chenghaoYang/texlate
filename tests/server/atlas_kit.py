"""星图测试用具：合成论文库，以及给布局打分的客观指标。"""

from __future__ import annotations

import math
import random
from collections import defaultdict
from dataclasses import dataclass
from functools import cache
from itertools import combinations
from typing import TYPE_CHECKING

from texlate.server.explore.corpus import Corpus, LibraryPaper
from texlate.server.explore.crowd import Chart
from texlate.server.explore.references import Reference
from texlate.server.schemas.explore import PaperCard

if TYPE_CHECKING:
    from collections.abc import Iterable

    from texlate.server.explore.layout import Layout

_SYLLABLES = [head + tail for head in "bdfgklmnprstvz" for tail in "aeio"]
#: 离最近的节点不到这么远（以间距计）算陆地
_ASHORE = 0.9


class _Field:
    """一个合成方向：公共词、几个子题各自的词，以及两级参考文献池。"""

    def __init__(self, rng: random.Random) -> None:
        self.words = _words(rng, 40)
        self.subjects = [_words(rng, 16) for _ in range(rng.randint(2, 4))]
        self.pool = _ids(rng, 60)
        self.pools = [_ids(rng, 24) for _ in self.subjects]


def _words(rng: random.Random, count: int) -> list[str]:
    return ["".join(rng.choices(_SYLLABLES, k=rng.randint(2, 4))) for _ in range(count)]


def _ids(rng: random.Random, count: int) -> list[str]:
    return [
        f"{rng.randint(17, 25)}{rng.randint(1, 12):02d}.{rng.randint(10000, 99999)}"
        for _ in range(count)
    ]


def library(size: int, seed: int = 7, *, grouped: bool = True) -> Corpus:
    """``size`` 篇论文的论文库：若干方向，每个方向几个子题，词与引用按子题抽样。

    方向数随规模增长，最多八个。论文键带子题编号，便于核对拆分结果。
    """
    rng = random.Random(seed)  # noqa: S311 -- 只用来造可复现的测试数据
    fields = [_Field(rng) for _ in range(max(1, min(8, round(size**0.5 / 1.6))))]
    common = _words(rng, 160)
    classics = _ids(rng, 30)
    weights = [rng.uniform(0.4, 1.8) for _ in fields]
    papers: dict[str, LibraryPaper] = {}
    for number in range(size):
        home = rng.choices(range(len(fields)), weights)[0]
        field, other = fields[home], rng.choice(fields)
        subject = rng.randrange(len(field.subjects))

        def text(
            count: int, own: list[str] = field.subjects[subject], base: _Field = field
        ) -> list[str]:
            return [
                rng.choice(rng.choices((own, base.words, common), (35, 27, 38))[0])
                for _ in range(count)
            ]

        cited = [
            *rng.sample(field.pools[subject], rng.randint(3, 9)),
            *rng.sample(field.pool, rng.randint(2, 8)),
            *rng.sample(classics, rng.randint(0, 4)),
            *rng.sample(other.pool, rng.choice((0, 0, 0, 2, 3))),
        ]
        month = f"{rng.randint(23, 26)}{rng.randint(1, 12):02d}"
        key = f"task:t_{number:04d}-{home}-{subject}"
        papers[key] = LibraryPaper(
            key=key,
            row={},
            card=PaperCard(
                key=key,
                arxiv_id=f"{month}.{10000 + number}",
                task_id=key[5:],
                title=" ".join(text(7)),
                published=f"20{month[:2]}-{month[2:]}",
            ),
            keywords=text(4),
            abstract_original=" ".join(text(110)),
            group_id=f"g{home}" if grouped else None,
            references=tuple(
                Reference(f"arxiv:{aid}", f"reference work {aid}", aid)
                for aid in dict.fromkeys(cited)
            ),
        )
    names = {f"g{i}": f"方向 {i + 1}" for i in range(len(fields))}
    return Corpus(papers, names if grouped else {})


def without(corpus: Corpus, keys: Iterable[str]) -> Corpus:
    """去掉几篇之后的论文库。"""
    gone = set(keys)
    papers = {key: p for key, p in corpus.papers.items() if key not in gone}
    return Corpus(papers, corpus.groups)


def chart_of(corpus: Corpus) -> Chart:
    """只有库内论文、按分组成岛的布局输入。"""
    return Chart(
        {key: paper.group_id or "all" for key, paper in corpus.papers.items()},
        dict.fromkeys(corpus.papers, 1.0),
        cache(corpus.affinity),
    )


@dataclass(frozen=True, slots=True)
class Score:
    """布局的客观指标，距离都以间距计。

    ``overlaps`` 是挤在一起的对数，``water`` 是两岛之间最窄处，``land`` 是陆地占画面
    的比例，``emptiness`` 是离最近节点最远的一处，``kept`` 是最像的几篇在图上仍然挨着
    的比例，``chance`` 是随便摆放时同一指标的期望，``aspect`` 是外框的长宽比。
    """

    overlaps: int
    water: float
    land: float
    emptiness: float
    kept: float
    chance: float
    aspect: float


def measure(chart: Chart, layout: Layout) -> Score:
    """给布局打分。"""
    spots = {key: layout.at(key) for key in layout.spots}
    unit = layout.unit * min(layout.scale)
    overlaps, water = 0, math.inf
    for a, b in combinations(sorted(spots), 2):
        away = math.dist(spots[a], spots[b]) / unit
        if chart.island[a] != chart.island[b]:
            water = min(water, away)
        elif away < 0.7 * (chart.room[a] + chart.room[b]) / 2:
            overlaps += 1
    xs, ys = zip(*spots.values(), strict=True)
    left, right = min(xs) - unit / 2, max(xs) + unit / 2
    top, bottom = min(ys) - unit / 2, max(ys) + unit / 2
    nearest = [
        min(math.dist((x, y), spot) for spot in spots.values()) / unit
        for x in _ticks(left, right, 48)
        for y in _ticks(top, bottom, 34)
    ]
    kept, chance = _neighbourhood(chart, layout)
    return Score(
        overlaps,
        water,
        sum(d < _ASHORE for d in nearest) / len(nearest),
        max(nearest),
        kept,
        chance,
        (right - left) / (bottom - top),
    )


def _ticks(low: float, high: float, count: int) -> list[float]:
    return [low + (i + 0.5) * (high - low) / count for i in range(count)]


def _neighbourhood(chart: Chart, layout: Layout) -> tuple[float, float]:
    """每个岛内，最像的几篇与画面上最近的几篇重合多少。"""
    islands: dict[str, list[str]] = defaultdict(list)
    for key in sorted(layout.spots):
        islands[chart.island[key]].append(key)
    hit = total = chance = 0.0
    for members in islands.values():
        for key in members:
            others = [other for other in members if other != key]
            size = min(5, len(others) // 2)
            if not size:
                continue
            alike, near = [], []
            for other in others:
                a, b = sorted((key, other))
                alike.append((-chart.affinity(a, b), other))
                near.append((math.dist(layout.at(a), layout.at(b)), other))
            same = {o for _, o in sorted(alike)[:size]} & {
                o for _, o in sorted(near)[:size]
            }
            hit += len(same)
            total += size
            chance += size * size / len(others)
    return (hit / total, chance / total) if total else (1.0, 1.0)


__all__ = ["Score", "chart_of", "library", "measure", "without"]
