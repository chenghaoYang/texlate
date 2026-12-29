"""两篇论文都谈到什么：只有少数几篇谈到的主题，最能说明它们为什么相近。"""

from __future__ import annotations

import math
from collections import Counter
from typing import TYPE_CHECKING, Final

from texlate.server.explore.lexicon import TOPICS

if TYPE_CHECKING:
    from collections.abc import Collection, Mapping

    type Topics = Mapping[str, float]

#: 超过这个比例的论文都有的主题说明不了两篇相近；只有两篇谈到的总算少见
_COMMON: Final = 0.4
_RARE: Final = 2


def rarity(papers: Collection[Topics]) -> dict[str, float]:
    """各个具体主题的区分度，越少见越高；宽泛的和太常见的不在其中。"""
    count = Counter(topic for topics in papers for topic in topics)
    return {
        topic: math.log((1 + len(papers)) / n)
        for topic, n in count.items()
        if not TOPICS[topic].broad and (n <= _RARE or n / len(papers) < _COMMON)
    }


def shared_topics(
    one: Topics, other: Topics, rare: Mapping[str, float], least: float = 0
) -> list[str]:
    """两篇都谈到的主题，最能说明问题的在前；``least`` 是在两篇里至少要有的分量。"""
    both = {
        topic: weight
        for topic in one.keys() & other.keys() & rare.keys()
        if (weight := min(one[topic], other[topic])) >= least
    }
    return sorted(both, key=lambda topic: (-rare[topic] * both[topic], topic))


__all__ = ["rarity", "shared_topics"]
