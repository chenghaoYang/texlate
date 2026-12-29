"""星图上的岛：论文库的每个方向一座，太大的拆开，零散的归拢。

方向的 ``id``、名字与颜色和今日刊一致。一个方向的论文太多时拆成几座同色的岛，``id``
写作 ``<方向>.<序号>``；拆法随布局记下来，新论文并入最近的一座，旧论文不搬家。
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Final

from texlate.server.explore.grouping import centre_of
from texlate.server.explore.lexicon import TOPICS
from texlate.server.explore.profile import themes_of
from texlate.server.explore.text import mean
from texlate.server.schemas.art import HUES

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence

    from texlate.server.explore.corpus import Corpus

#: 一座岛超过这么多篇就拆；拆过的减到后一个数才合回去，免得来回变
_CROWDED: Final = 40
_ROOMY: Final = 30
#: 拆开后每座大约多少篇，至少多少篇
_PART: Final = 22
_LEAST: Final = 8
#: 与一座岛的接近程度（见 ``grouping.Centre``）达到此值才并过去，否则归入「其他」
_JOIN: Final = 0.15
#: 论文库有这么多篇时，只有一篇的自动方向并入稍微接近的岛
_SETTLED: Final = 8
_HUDDLE: Final = 0.08
#: 一篇论文分量最重的几个主题参与起名；拆出的岛名里连接方向与主题的符号
_TOPICS: Final = 4
_JOINT: Final = " · "


@dataclass(slots=True)
class Island:
    """一座岛与岛上的库内论文。

    ``summary`` 与 ``keywords`` 沿用方向的；从大方向里拆出来的岛没有，``split`` 为真。
    """

    id: str
    name: str
    hue: int
    papers: list[str]
    summary: str = ""
    keywords: list[str] = field(default_factory=list)
    split: bool = False


def islands_of(
    corpus: Corpus, old: Mapping[str, str], *, afresh: bool = False
) -> list[Island]:
    """全部岛，大体按方向的权重排列；每篇论文恰好在一座岛上。

    ``old`` 是上次每篇论文所在的岛。``afresh`` 为真时重新拆分大方向，只沿用 ``id``。
    """
    out: list[Island] = []
    for island in _gathered(corpus):
        prefix = f"{island.id}."
        before = {
            key: old[key]
            for key in island.papers
            if old.get(key, "").startswith(prefix)
        }
        if len(island.papers) <= (_ROOMY if before else _CROWDED):
            out.append(island)
            continue
        parts = None if afresh else _extended(corpus, island.papers, before)
        if parts is None:
            fresh = _partition(corpus, island.papers)
            parts = _recognised(fresh, before, prefix)
        out.extend(_named(corpus, island, parts))
    return _told_apart(out)


# ---------- 方向与零散的论文 ----------


def _gathered(corpus: Corpus) -> list[Island]:
    """每个有论文的方向一座岛；不属于任何方向的论文并入接近的岛，否则另立「其他」。"""
    islands = [
        Island(t.id, t.name, t.hue, sorted(t.papers), t.summary, list(t.keywords))
        for t in themes_of(corpus)
        if t.papers
    ]
    placed = {key for island in islands for key in island.papers}
    strays = sorted(corpus.papers.keys() - placed)
    if not islands:
        name = "All papers" if corpus.lang == "en" else "全部论文"
        return [Island("all", name, HUES[0], strays)] if strays else []
    if len(corpus.papers) >= _SETTLED:
        islands = _huddled(corpus, islands)
    other: list[str] = []
    for key in strays:
        home = _nearest(corpus, key, islands, _JOIN)
        (home.papers if home else other).append(key)
    if other:
        used = Counter(island.hue for island in islands)
        name = "Others" if corpus.lang == "en" else "其他"
        hue = min(HUES, key=lambda hue: used[hue])
        islands.append(Island("other", name, hue, other))
    for island in islands:
        island.papers.sort()
    return islands


def _huddled(corpus: Corpus, islands: list[Island]) -> list[Island]:
    """只有一篇的自动方向并入稍微接近的岛；用户自己的分组再小也保留。"""
    small = [i for i in islands if i.id.startswith("auto-") and len(i.papers) == 1]
    out = [island for island in islands if island not in small]
    for island in small:
        home = _nearest(corpus, island.papers[0], out, _HUDDLE)
        if home:
            home.papers += island.papers
        else:
            out.append(island)
    return out


def _nearest(
    corpus: Corpus, key: str, islands: Sequence[Island], least: float
) -> Island | None:
    """与一篇论文最接近的岛；都不到 ``least`` 时没有。用户说过不归组的不上分组的岛。"""
    if corpus.papers[key].apart:
        islands = [island for island in islands if island.id not in corpus.groups]
    topics, words = corpus.papers[key].topics, corpus.space.shared(key)
    scores = [
        centre_of(corpus, island.name, island.papers).closeness(topics, words)
        for island in islands
    ]
    best = max(scores, default=0)
    return islands[scores.index(best)] if best >= least else None


# ---------- 拆分太大的方向 ----------


def _extended(
    corpus: Corpus, papers: Sequence[str], before: Mapping[str, str]
) -> dict[str, list[str]] | None:
    """在上次的拆法里安置新论文；规模变得不像样时返回 ``None``，由调用方重新拆。"""
    parts: dict[str, list[str]] = defaultdict(list)
    for key in papers:
        if key in before:
            parts[before[key]].append(key)
    known = {name: list(members) for name, members in parts.items()}
    for key in papers:
        if key not in before and known:
            kin = {name: _kinship(corpus, key, known[name]) for name in known}
            parts[max(kin, key=lambda name: (kin[name], name))].append(key)
    sizes = [len(members) for members in parts.values()]
    if len(sizes) > 1 and min(sizes) >= _LEAST // 2 and max(sizes) <= _CROWDED:
        return {name: sorted(parts[name]) for name in sorted(parts, key=_number)}
    return None


def _number(name: str) -> int:
    return int(name.rsplit(".", 1)[-1])


def _kinship(corpus: Corpus, key: str, members: Sequence[str]) -> float:
    """一篇论文与一组论文的接近程度，看最像的三篇。"""
    top = sorted((corpus.affinity(key, other) for other in members), reverse=True)[:3]
    return sum(top) / len(top)


def _partition(corpus: Corpus, papers: Sequence[str]) -> list[list[str]]:
    """自底向上归并（Ward 法），分成大小相宜的几份，大的在前。"""
    tally = _Merging([[1 - corpus.affinity(a, b) for b in papers] for a in papers])
    while len(tally.members) > max(2, round(len(papers) / _PART)):
        tally.join(*tally.closest())
    while len(tally.members) > 1:
        small = min(tally.members, key=lambda i: (len(tally.members[i]), i))
        if len(tally.members[small]) >= _LEAST:
            break
        tally.join(small, tally.nearest(small))
    groups = [sorted(papers[i] for i in each) for each in tally.members.values()]
    return sorted(groups, key=lambda group: (-len(group), group))


class _Merging:
    """正在归并的若干份，以及两两之间合并的代价（Lance–Williams 递推）。"""

    def __init__(self, away: list[list[float]]) -> None:
        self.members = {i: [i] for i in range(len(away))}
        self._away = [[value * value for value in row] for row in away]
        self._near = {i: self.nearest(i) for i in self.members}

    def nearest(self, one: int) -> int:
        row = self._away[one]
        return min((i for i in self.members if i != one), key=lambda i: (row[i], i))

    def closest(self) -> tuple[int, int]:
        one = min(self._near, key=lambda i: (self._away[i][self._near[i]], i))
        return one, self._near[one]

    def join(self, one: int, other: int) -> None:
        one, other = sorted((one, other))
        a, b = len(self.members[one]), len(self.members[other])
        away = self._away
        between = away[one][other]
        self.members[one] += self.members.pop(other)
        del self._near[other]
        for i, each in self.members.items():
            if i != one:
                c = len(each)
                cost = (a + c) * away[one][i] + (b + c) * away[other][i] - c * between
                away[one][i] = away[i][one] = cost / (a + b + c)
        if len(self.members) == 1:
            return
        for i in self.members:
            stale = i == one or self._near[i] in (one, other)
            if stale or away[i][one] < away[i][self._near[i]]:
                self._near[i] = self.nearest(i)


def _recognised(
    parts: Sequence[list[str]], before: Mapping[str, str], prefix: str
) -> dict[str, list[str]]:
    """重新拆分后，与原来某座重合最多的沿用它的 ``id``，其余取没用过的序号。"""
    overlap = sorted(
        (
            (-count, name, index)
            for index, part in enumerate(parts)
            for name, count in Counter(
                before[key] for key in part if key in before
            ).items()
        )
    )
    names: dict[int, str] = {}
    for _, name, index in overlap:
        if index not in names and name not in names.values():
            names[index] = name
    number = 0
    for index in range(len(parts)):
        while index not in names:
            number += 1
            if f"{prefix}{number}" not in names.values():
                names[index] = f"{prefix}{number}"
    return {names[index]: list(part) for index, part in enumerate(parts)}


# ---------- 给拆出来的岛起名 ----------


def _named(
    corpus: Corpus, island: Island, parts: Mapping[str, list[str]]
) -> list[Island]:
    """名字写作「方向 · 最能区分它的主题」，几座之间不重名。"""
    shares = {name: _shares(corpus, papers) for name, papers in parts.items()}
    used: set[str] = set()
    out = []
    for name, papers in parts.items():
        others = [share for other, share in shares.items() if other != name]
        emblem = _emblem(shares[name], others, used) or _word(corpus, papers, used)
        used.add(emblem)
        title = f"{island.name}{_JOINT}{emblem or _number(name)}"
        out.append(Island(name, title, island.hue, papers, split=True))
    return out


def _told_apart(islands: list[Island]) -> list[Island]:
    """一半以上的岛出自同一个方向时，方向名帮不上忙，只留各自的主题。"""
    count = Counter(i.name.split(_JOINT)[0] for i in islands if _JOINT in i.name)
    for island in islands:
        head, _, rest = island.name.partition(_JOINT)
        if rest and 2 * count[head] > len(islands):
            island.name = rest
    return islands


def _shares(corpus: Corpus, papers: Sequence[str]) -> dict[str, float]:
    """各主题名覆盖了多大比例的论文。"""
    count: Counter[str] = Counter()
    for key in papers:
        topics = corpus.papers[key].topics
        specific = [tid for tid in topics if not TOPICS[tid].broad]
        leading = sorted(specific, key=lambda tid: (-topics[tid], tid))[:_TOPICS]
        count.update(TOPICS[tid].name(corpus.lang) for tid in leading)
    return {word: n / len(papers) for word, n in count.items()}


def _emblem(
    share: Mapping[str, float], others: Sequence[Mapping[str, float]], used: set[str]
) -> str:
    """在这一份里常见、在其余几份里少见的主题；没有像样的返回空串。"""

    def worth(word: str) -> float:
        elsewhere = max((other.get(word, 0.0) for other in others), default=0.0)
        return share[word] - math.sqrt(share[word] * elsewhere)

    fit = [word for word in share if word not in used and worth(word) > 0]
    return min(fit, key=lambda word: (-worth(word), word), default="")


def _word(corpus: Corpus, papers: Sequence[str], used: set[str]) -> str:
    """词表认不出主题时，取这几篇里分量最重的词。"""
    centre = mean((corpus.vector(key), 1.0) for key in papers)
    fit = [word for word in centre if word not in used]
    return min(fit, key=lambda word: (-centre[word], word), default="")


__all__ = ["Island", "islands_of"]
