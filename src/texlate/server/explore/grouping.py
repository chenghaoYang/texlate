"""把论文归成几个方向：用户的分组优先，其余按内容并入或另立。

归类只看本机材料，同样的论文库永远得到同样的结果。新增论文只会并入某个方向或
另立一个，不会带动别的论文搬家，方向的 ``id`` 因此稳定，可以长期记住颜色与设置。
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from texlate.server.explore.lexicon import AREAS, TOPICS, Topic, count_topics
from texlate.server.explore.text import cosine, mean
from texlate.server.library_index import title_key

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping, Sequence

    from texlate.server.explore.corpus import Corpus

#: 方向总数上限。色相只有八种，再多就分不清了；用户自己的分组不受此限
MAX_CLUSTERS = 8
#: 没分组的论文与某方向的接近程度达到此值才并入。在 18 篇的真实论文库上逐篇抽出
#: 再归类，17 篇里归对 16 篇，都在 0.18 以上；归错的一篇只有 0.11
_JOIN = 0.15
#: 自动方向达到这么多篇、且占自动部分三成以上才拆细
_SPLIT_SIZE = 10
_SPLIT_SHARE = 0.3
#: 拆出的小方向至少要有这么多篇；覆盖超过七成等于没拆
_SPLIT_MIN = 4
_SPLIT_MOST = 0.7
#: 一个主题覆盖这么多论文时，方向直接用它的名字，比大方向的名字更具体
_SPECIFIC = 0.75
#: 同方向论文的用词余弦多在 0.15 到 0.3，乘上它再与主题相加
_WORDS = 3.0
#: 只有几个词相同多半是巧合，相同的词达到这么多个时余弦才算一半
_SPARSE = 5
#: 比较两篇的主题时，大方向相同能得到的分量
_AREA_SHARE = 0.6
#: 同一段文字里反复出现的词最多算三次；宽泛的词只算两成
_REPEATS = 3
_BROAD = 0.2


@dataclass(slots=True)
class Cluster:
    """一个方向的归类结果；``topics`` 从最有代表性的排起。"""

    id: str
    name: str
    name_en: str = ""
    papers: list[str] = field(default_factory=list)
    topics: list[Topic] = field(default_factory=list)


def weigh(parts: Iterable[tuple[str, float]]) -> dict[str, float]:
    """一组 ``(文本, 权重)`` 里各主题的分量，键为词条 id。"""
    out: dict[str, float] = {}
    for text, weight in parts:
        for topic, count in count_topics(text):
            gain = weight * min(count, _REPEATS) * (_BROAD if topic.broad else 1)
            out[topic.id] = out.get(topic.id, 0.0) + gain
    return out


def cluster(corpus: Corpus, custom: Mapping[str, str]) -> list[Cluster]:
    """依次给出用户的分组、用户新增的方向（``custom``：id 到名字）和自动归出的方向。

    还没归类的论文，论文库建议了分组就进那一组，没有建议的看内容接近哪个方向。用户说过
    不归入任何分组的，也不放进分组里。
    """
    groups = {gid: Cluster(gid, name) for gid, name in corpus.groups.items()}
    loose = []
    for key, paper in corpus.papers.items():
        if paper.group_id in groups:
            groups[paper.group_id].papers.append(key)
        else:
            loose.append(key)
    added = [Cluster(cid, name) for cid, name in custom.items()]
    # 分组的中心只由用户放进去的论文决定，后来的论文不会让它挪位置。
    centres = {
        home.id: centre_of(corpus, home.name, home.papers)
        for home in (*groups.values(), *added)
        if home.papers or home.id in custom
    }
    left: list[str] = []
    for key in loose:
        home = _home(corpus, key, groups, added, centres)
        (home.papers if home else left).append(key)
    found = [home for home in groups.values() if home.papers]
    auto = _by_area(corpus, left, max(1, MAX_CLUSTERS - len(found) - len(added)))
    for each in (*found, *auto):
        each.topics = _representative(corpus, each)
    for each in added:
        own = named(each.name)
        rest = _representative(corpus, each)
        each.topics = own + [topic for topic in rest if topic not in own]
    for each in (*found, *added):
        lead = each.topics[0].en if each.topics else ""
        each.name_en = AREAS.get(_area_called(each.name), ("", lead))[1]
    return [*found, *added, *auto]


def _home(
    corpus: Corpus,
    key: str,
    groups: Mapping[str, Cluster],
    added: Sequence[Cluster],
    centres: Mapping[str, Centre],
) -> Cluster | None:
    """一篇还没归类的论文进哪个分组或新增的方向；跟哪个都不接近时为空。"""
    paper = corpus.papers[key]
    if advised := groups.get(paper.advised or ""):
        return advised
    homes = [*(() if paper.apart else groups.values()), *added]
    scores = [
        (_closeness(corpus, key, centres[home.id]), home)
        for home in homes
        if home.id in centres
    ]
    score, best = max(scores, key=lambda pair: pair[0], default=(0.0, None))
    return best if score >= _JOIN else None


def named(name: str) -> list[Topic]:
    """用户给方向起的名字说的是哪些主题。

    只说了大方向的，如「智能体」「视觉语言模型」，展开成那个方向里的具体主题。
    """
    wanted = title_key(name)
    said = [TOPICS[tid] for tid in weigh([(name, 1.0)])]
    exact = [t for t in said if wanted in (title_key(t.zh), title_key(t.en))]
    area = _area_called(name)
    specific = [topic for topic in said if not topic.broad]
    if specific and not area:
        return specific
    lead = (exact or said)[:1]
    area = area or (lead[0].area if lead else "")
    within = (t for t in TOPICS.values() if t.area == area and not t.broad)
    return lead + [topic for topic in within if topic not in lead]


def _area_called(name: str) -> str:
    """正好叫这个名字的大方向；没有时为空。"""
    wanted = title_key(name)
    return next((a for a, both in AREAS.items() if wanted in map(title_key, both)), "")


@dataclass(frozen=True, slots=True)
class Centre:
    """一个方向的中心：主题分量与用词各一份，都已归一化。"""

    topics: dict[str, float]
    words: dict[str, float]

    def closeness(self, topics: Mapping[str, float], words: dict[str, float]) -> float:
        """一篇论文与这个方向的接近程度，0 到 1：主题和用词各占一半。"""
        common = sum(term in self.words for term in words)
        alike = _WORDS * cosine(words, self.words) * common / (common + _SPARSE)
        topical = cosine(features(topics), self.topics)
        return 0.5 * topical + 0.5 * min(1.0, alike)


def centre_of(corpus: Corpus, name: str, papers: Iterable[str]) -> Centre:
    """由名字和论文得出方向的中心；名字也是用户给出的线索，按一篇论文计。"""
    topics = [features(weigh([(name, 1.0)]))]
    words = [corpus.space.embed([(name, 1.0)])]
    for key in papers:
        topics.append(features(corpus.papers[key].topics))
        words.append(corpus.vector(key))
    return Centre(mean((v, 1.0) for v in topics), mean((v, 1.0) for v in words))


def _closeness(corpus: Corpus, key: str, centre: Centre) -> float:
    return centre.closeness(corpus.papers[key].topics, corpus.space.shared(key))


def features(topics: Mapping[str, float]) -> dict[str, float]:
    """主题分量加上所属大方向，归一化；主题不同但同属一个大方向的也算有些接近。"""
    out = dict(topics)
    for tid, weight in topics.items():
        area = f"area:{TOPICS[tid].area}"
        out[area] = out.get(area, 0.0) + _AREA_SHARE * weight
    norm = math.sqrt(sum(v * v for v in out.values())) or 1.0
    return {name: value / norm for name, value in out.items()}


# ---------- 自动归类 ----------


def _by_area(corpus: Corpus, keys: Sequence[str], room: int) -> list[Cluster]:
    """按大方向归类，太大的拆出具体主题，太小而放不下的并入最近的一类。"""
    members: dict[str, list[str]] = defaultdict(list)
    for key in keys:
        if area := _area(corpus.papers[key].topics):
            members[area].append(key)
    ranked = sorted(members, key=lambda area: (-len(members[area]), area))
    homes = {f"auto-{area}": members[area] for area in ranked[:room]}
    spare = [key for area in ranked[room:] for key in members[area]]
    while len(homes) < room and (part := _splinter(corpus, homes, len(keys))):
        homes |= part
    out = [
        Cluster(cid, *_name(corpus, cid, papers), papers=papers)
        for cid, papers in homes.items()
    ]
    centres = [centre_of(corpus, each.name, each.papers) for each in out]
    for key in spare:
        scores = [_closeness(corpus, key, centre) for centre in centres]
        out[scores.index(max(scores))].papers.append(key)
    return out


def _area(topics: Mapping[str, float]) -> str:
    """一篇论文的大方向；只命中宽泛的词时才以它们为准。"""
    for broad in (False, True):
        total: dict[str, float] = defaultdict(float)
        for tid, weight in topics.items():
            if TOPICS[tid].broad == broad:
                total[TOPICS[tid].area] += weight
        if total:
            return min(total, key=lambda area: (-total[area], area))
    return ""


def _splinter(
    corpus: Corpus, homes: dict[str, list[str]], total: int
) -> dict[str, list[str]]:
    """从最大的一类里拆出一个具体主题；没有值得拆的返回空。"""
    cid = max(homes, key=lambda c: len(homes[c]), default="")
    papers = homes.get(cid, [])
    if len(papers) < max(_SPLIT_SIZE, _SPLIT_SHARE * total):
        return {}
    covered: dict[str, list[str]] = defaultdict(list)
    for key in papers:
        if topic := _leading(corpus.papers[key].topics):
            covered[topic].append(key)
    fit = {
        topic: found
        for topic, found in covered.items()
        if _SPLIT_MIN <= len(found) <= _SPLIT_MOST * len(papers)
        and f"auto-{topic}" not in homes
    }
    if not fit:
        return {}
    topic = min(fit, key=lambda t: (-len(fit[t]), t))
    homes[cid] = [key for key in papers if key not in fit[topic]]
    return {f"auto-{topic}": fit[topic]}


def _leading(topics: Mapping[str, float]) -> str:
    """一篇论文分量最重的具体主题。"""
    specific = {tid: w for tid, w in topics.items() if not TOPICS[tid].broad}
    return min(specific, key=lambda tid: (-specific[tid], tid), default="")


def _name(corpus: Corpus, cid: str, papers: Sequence[str]) -> tuple[str, str]:
    """自动方向的中英文名：论文集中在一个主题上时用主题名，否则用大方向名。"""
    slug = cid.removeprefix("auto-")
    if slug in TOPICS:
        return TOPICS[slug].zh, TOPICS[slug].en
    lead = Counter(_leading(corpus.papers[key].topics) for key in papers)
    topic, count = lead.most_common(1)[0]
    if topic and len(papers) > 1 and count >= _SPECIFIC * len(papers):
        return TOPICS[topic].zh, TOPICS[topic].en
    return AREAS[slug]


# ---------- 代表性主题 ----------

_TOPICS_SHOWN = 8
#: 选中一个主题后，被它代表的论文还剩多少话语权
_REMAINING = 0.4
#: 找不到能代表至少四分之一篇论文的主题时停下
_ENOUGH = 0.25
#: 属于这个方向主要领域的主题优先
_AT_HOME = 1.5
#: 各方向都会谈到的侧面，可以当关键词，但不该排在前面代表一个方向
ASIDES = frozenset(
    [
        "cost-quality",
        "efficient-inference",
        "loss-design",
        "uncertainty",
        "domain-adaptation",
        "hardware-kernels",
        "learning-theory",
        "self-correction",
        "in-context-learning",
    ]
)


def _representative(corpus: Corpus, home: Cluster) -> list[Topic]:
    """挑出能代表这些论文的具体主题：每次取尚未被代表的论文里分量最大的一个。

    按篇计而不按词频计，方向再杂，每篇论文也都有机会贡献自己的主题。
    """
    votes = Counter(_area(corpus.papers[key].topics) for key in home.papers)
    votes[_area(weigh([(home.name, 1.0)]))] += 1
    main = min(votes, key=lambda area: (not area, -votes[area], area))
    shares = []
    for key in home.papers:
        topics = corpus.papers[key].topics
        specific = {tid: w for tid, w in topics.items() if not TOPICS[tid].broad}
        top = max(specific.values(), default=1.0)
        shares.append({tid: w / top * _fit(tid, main) for tid, w in specific.items()})
    voice = [1.0] * len(shares)
    chosen: list[Topic] = []
    while len(chosen) < _TOPICS_SHOWN:
        gain: dict[str, float] = defaultdict(float)
        for say, share in zip(voice, shares, strict=True):
            for tid, weight in share.items():
                gain[tid] += say * weight
        for topic in chosen:
            gain.pop(topic.id, None)
        best = min(gain, key=lambda tid: (-gain[tid], tid), default="")
        if not best or gain[best] < _ENOUGH:
            break
        chosen.append(TOPICS[best])
        for i, share in enumerate(shares):
            voice[i] *= 1 - (1 - _REMAINING) * min(1.0, share.get(best, 0.0))
    return chosen


def _fit(tid: str, main: str) -> float:
    """一个主题适不适合代表主要领域为 ``main`` 的方向。"""
    return (_AT_HOME if TOPICS[tid].area == main else 1) * (0.5 if tid in ASIDES else 1)


__all__ = [
    "ASIDES",
    "Centre",
    "Cluster",
    "centre_of",
    "cluster",
    "features",
    "named",
    "weigh",
]
