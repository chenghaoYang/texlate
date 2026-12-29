"""两座岛之间值得追的空白：一边有做法，另一边有场景，根基相通，却没有一篇把它们连起来。

判断只用数得出来的事实：两边共同引用的文献、都谈到的主题、有没有哪一篇同时谈到两者、
有没有互相引用。依据不够就不给，宁可一处都没有。
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from itertools import combinations, product
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import short_title, spaced, titled
from texlate.server.explore.lexicon import TOPICS
from texlate.server.schemas.explore import AtlasGap, PaperCard

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping, Sequence

    from texlate.server.explore.islands import Island
    from texlate.server.explore.stars import Sky

#: 大方向里偏做法的与偏场景的；空白总是「把这边的做法用到那边的场景」
_MEANS: Final = frozenset({"inference", "architecture", "post-training", "training"})
_SETTINGS: Final = frozenset(
    {
        "vision-language",
        "agents",
        "generation",
        "retrieval",
        "embodied",
        "speech",
        "applications",
    }
)
#: 各方向都会提到的侧面，不算一种做法
ASIDES: Final = frozenset({"cost-quality", "efficient-inference", "loss-design"})

MOST_GAPS: Final = 3
#: 一座岛至多出现在两处空白里
_PER_ISLAND: Final = 2
#: 共同引用到这么多篇，本身就算根基相通；少于此数时两篇还要有共同的主题
_SHARED: Final = 3
#: 主题在论文里的分量至少是最重那个的一半，才算这篇论文的主题
_CENTRAL: Final = 0.5
_REPRESENTATIVES: Final = 2
_NAME: Final = 20

_TEXT: Final = {
    "zh": {
        "refs": "两边都引用了{names}",
        "topic": "《{a}》和《{b}》都谈到{topic}",
        "absent": "但库里没有一篇的题目、关键词或摘要同时谈到{x}和{y}，两边也没有互相引用。",
        "question": "{a}的{x}，能不能用到{b}研究的{y}上？"
        "两篇的方法和实验里，哪些支持这样做，哪些是障碍？",
        "many": "《{}》《{}》等 {n} 篇",
        "pair": "《{}》和《{}》",
        "one": "《{}》",
        "joint": "，",
    },
    "en": {
        "refs": "Both sides cite {names}",
        "topic": "“{a}” and “{b}” both deal with {topic}",
        "absent": "yet no paper here covers both {x} and {y} in its title, keywords or"
        " abstract, and neither side cites the other.",
        "question": "Could the {x} in {a} work for the {y} studied in {b}?"
        " What in their methods and experiments supports it, and what stands in the"
        " way?",
        "many": "“{}”, “{}” and others ({n} in all)",
        "pair": "“{}” and “{}”",
        "one": "“{}”",
        "joint": ", ",
    },
}


@dataclass(frozen=True, slots=True)
class _Bridge:
    """一处可能的连接：``means`` 篇的做法用到 ``setting`` 篇的场景。"""

    worth: float
    means: str
    technique: str
    setting: str
    scene: str
    #: 两篇都谈到的主题，可能没有
    common: str


def gaps(sky: Sky, islands: Sequence[Island]) -> list[AtlasGap]:
    """至多三处，依据最足的在前。"""
    finder = _Finder(sky)
    found = [
        (worth, one, other, bridge, refs)
        for one, other in combinations(islands, 2)
        if (hit := finder.between(one, other))
        for worth, bridge, refs in [hit]
    ]
    found.sort(key=lambda row: (-row[0], row[1].id, row[2].id))
    seen: Counter[str] = Counter()
    out: list[AtlasGap] = []
    for _, one, other, bridge, refs in found:
        if len(out) == MOST_GAPS or max(seen[one.id], seen[other.id]) == _PER_ISLAND:
            continue
        seen.update((one.id, other.id))
        out.append(finder.describe(one, other, bridge, refs))
    return out


class _Finder:
    """在一片星空里找空白。"""

    def __init__(self, sky: Sky) -> None:
        self.sky = sky
        self.corpus = sky.corpus
        self.lang = sky.corpus.lang
        self._linked = {frozenset(pair) for pair in self.corpus.citations_within()}
        self._titled = {ref.key: ref.title for ref, _ in self.corpus.cocited()}
        self._leading = {
            key: self._central(paper.topics)
            for key, paper in self.corpus.papers.items()
        }
        self._covered = {
            frozenset(pair)
            for paper in self.corpus.papers.values()
            for pair in combinations(sorted(paper.topics), 2)
        }

    @staticmethod
    def _central(topics: Mapping[str, float]) -> dict[str, float]:
        """一篇论文真正在谈的主题，分量以最重的为 1。"""
        specific = {t: w for t, w in topics.items() if not TOPICS[t].broad}
        top = max(specific.values(), default=1.0)
        return {
            tid: weight / top
            for tid, weight in specific.items()
            if weight >= _CENTRAL * top and tid not in ASIDES
        }

    def between(
        self, one: Island, other: Island
    ) -> tuple[float, _Bridge, list[PaperCard]] | None:
        """两座岛之间最值得说的一处；有互相引用，或依据不足时没有。"""
        if any(
            frozenset(pair) in self._linked
            for pair in product(one.papers, other.papers)
        ):
            return None
        bridge = max(
            (*self._bridges(one, other), *self._bridges(other, one)),
            key=lambda b: (b.worth, b.means, b.setting, b.technique, b.scene),
            default=None,
        )
        refs = self._shared(one, other)
        if bridge is None or not refs or (len(refs) < _SHARED and not bridge.common):
            return None
        return bridge.worth * (1 + min(len(refs), 10) / 10), bridge, refs

    def _bridges(self, near: Island, far: Island) -> Iterator[_Bridge]:
        """把 ``near`` 的做法用到 ``far`` 的场景。做法不能是对面已经在用的，场景也是。"""
        here = {t for key in near.papers for t in self.corpus.papers[key].topics}
        there = {t for key in far.papers for t in self.corpus.papers[key].topics}
        for a, b in product(near.papers, far.papers):
            closeness = self.sky.affinity(a, b)
            mine, others = self._leading[a], self._leading[b]
            common = self._common(a, b)
            for x, y in product(mine, others):
                if (
                    TOPICS[x].area in _MEANS
                    and TOPICS[y].area in _SETTINGS
                    and x not in there
                    and y not in here
                    and frozenset((x, y)) not in self._covered
                ):
                    worth = closeness * mine[x] * others[y]
                    yield _Bridge(worth, a, x, b, y, common)

    def _common(self, a: str, b: str) -> str:
        """两篇都着重谈到的一个主题；没有则为空串。"""
        mine, others = self.corpus.papers[a].topics, self.corpus.papers[b].topics
        both = {
            tid: min(mine[tid], others[tid])
            for tid in mine.keys() & others.keys()
            if not TOPICS[tid].broad and tid not in ASIDES
        }
        return min(both, key=lambda tid: (-both[tid], tid), default="")

    def _shared(self, one: Island, other: Island) -> list[PaperCard]:
        """两边都引用的文献，越少见的越靠前。"""
        mine, others = self._cited(one), self._cited(other)
        both = sorted(
            mine.keys() & others.keys(), key=lambda k: (mine[k] + others[k], k)
        )
        return [
            PaperCard(key=name, title=self._titled[name])
            for name in both
            if name in self._titled
        ]

    def _cited(self, island: Island) -> Counter[str]:
        return Counter(
            name for key in island.papers for name in self.corpus.references_of(key)
        )

    def describe(
        self, one: Island, other: Island, bridge: _Bridge, refs: list[PaperCard]
    ) -> AtlasGap:
        """写成标题、依据和一个能直接送去提问的问题。"""
        words = _TEXT[self.lang]
        papers = self.corpus.papers
        x, y = TOPICS[bridge.technique], TOPICS[bridge.scene]
        names = {
            "a": short_title(papers[bridge.means].card, self.lang, _NAME),
            "b": short_title(papers[bridge.setting].card, self.lang, _NAME),
            "x": x.name(self.lang),
            "y": y.name(self.lang),
        }
        facts = [words["refs"].format(names=self._titles(refs))]
        if bridge.common:
            topic = TOPICS[bridge.common].name(self.lang)
            facts.append(words["topic"].format(topic=topic, **names))
        facts.append(words["absent"].format(**names))
        near, far = (one, other) if bridge.means in one.papers else (other, one)
        return AtlasGap(
            id="+".join(sorted((one.id, other.id))),
            title=f"{names['x']} × {names['y']}",
            text=words["joint"].join(facts),
            clusters=[near.id, far.id],
            question=spaced(
                words["question"].format(
                    **names
                    | {side: titled(names[side], self.lang) for side in ("a", "b")}
                )
            ),
            papers=[
                *self._representatives(near, bridge.means, bridge.technique),
                *self._representatives(far, bridge.setting, bridge.scene),
            ],
        )

    def _titles(self, refs: list[PaperCard]) -> str:
        words = _TEXT[self.lang]
        shown = [short_title(ref, self.lang, _NAME) for ref in refs[:2]]
        if len(refs) > len(shown):
            return words["many"].format(*shown, n=len(refs))
        return words["pair" if len(shown) > 1 else "one"].format(*shown)

    def _representatives(self, island: Island, lead: str, topic: str) -> list[str]:
        """问题里点名的那篇在前，再加同一座岛上最相关的一篇。"""
        others = [
            key
            for key in island.papers
            if key != lead and topic in self.corpus.papers[key].topics
        ]
        others.sort(key=lambda key: (-self.corpus.papers[key].topics[topic], key))
        return [lead, *others][:_REPRESENTATIVES]


__all__ = ["ASIDES", "MOST_GAPS", "gaps"]
