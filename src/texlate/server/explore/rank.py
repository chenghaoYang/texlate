"""给候选论文打分和挑选。

几个来源分开排，不混成一个分数：你的论文引用的、新提交的、同行在读的、连着两个方向
的。每篇对各个方向分别比较，取最接近的一个，不把几个兴趣平均成一个。

所有参数都在文件开头。注明来源的有依据，其余是在 18 篇的真实论文库上逐条看前三十名
调出来的，都按比例或名次起作用，不随论文库变大而失效。
"""

from __future__ import annotations

import math
import re
from collections import Counter, defaultdict
from dataclasses import replace
from typing import TYPE_CHECKING

from texlate.server.explore.facts import BELONGS, Candidate, Facts
from texlate.server.explore.text import cosine

if TYPE_CHECKING:
    from collections.abc import Collection, Iterable, Mapping, Sequence
    from datetime import date

    from texlate.server.explore.candidates import Material
    from texlate.server.explore.corpus import Corpus
    from texlate.server.schemas.explore import Theme

# ---- 被引文献 ----
#: 某一篇正文反复提到它，最能说明它值得读（Zhu 等，arXiv:1501.06587）；多篇都引用的
#: 往往是人人知道的经典，只作次要信号
_DEPTH, _BREADTH = 0.65, 0.35
#: 再多三篇引用它，广度就算满
_WIDE = 3
#: 满三年的减半，同时被三篇以上引用的算基础文献
_OLD_YEARS, _OLD = 3, 0.5
#: alphaXiv 上浏览过两万次的（全站约千分之几），读这个领域的人多半早就知道
_FAMOUS = 20_000
_REPORT = re.compile(r"technical report|model card|system card", re.IGNORECASE)
#: 评测集在实验部分会被反复提到，但提到不等于值得读
_BENCHMARK = re.compile(r"bench|dataset|arena|leaderboard|corpus\b", re.IGNORECASE)
_AS_TOOL = 0.7

# ---- 新论文 ----
_TOPIC, _COUPLE, _HEAT, _LIKED = 0.45, 0.20, 0.15, 0.20
#: 切不切题一半看方向，一半看最像的那一篇；题材宽的方向单看中心会放进沾边的论文。
#: 与某篇接近到 0.7 已经是同一个题目
_CENTRAL, _PEER, _SAME = 0.45, 0.55, 0.7
#: 库里还没有论文的方向，没有哪一篇可比：至少四成内容在谈它才算数
_WISHED = 0.4
#: 头三天不打折，之后每十天减半，最低留三成半；按首次提交日算
_NEW_DAYS, _HALF_LIFE, _STALE = 3, 10, 0.35
#: 说「从近几天的多少篇里选出」时最多回看两周
_WINDOW = 14

# ---- 热度 ----
#: 说「同行正在读」，要么上了榜，要么提交不满一季；其余的浏览量是多年攒下的
_LATELY = 90
#: 榜上名次与同龄里的浏览名次只有一样时，热度按六成算
_HALF_KNOWN = 0.6

# ---- 跨方向 ----
#: 与两边的论文都有几条相同的参考文献，关系是实的
_ROOTS, _ROOTED = 2, 1.3
_SURVEY = re.compile(r"\bsurvey\b|\breview\b|\broadmap\b|综述", re.IGNORECASE)

# ---- 挑选 ----
#: 挑下一篇时，本身的分数与和已选论文的不同各占多少
_SCORE, _NOVEL = 0.7, 0.3
#: 一个方向最多占一排的四成；由同一篇论文带来的不超过三分之一
_SHARE, _SOURCE_SHARE = 0.4, 0.34
#: 分数不到第一名四成的宁可不放，一排可以不满
_FLOOR = 0.4
#: 方向权重从 0 到 1 时，分数从六成到全额；前几天推过还没点开的，每次打八折
_LEAST_WEIGHT = 0.6
_SHOWN = 0.8


class Judge:
    """对同一批材料里的候选打分；各排共用一次计算。"""

    def __init__(
        self,
        corpus: Corpus,
        themes: Sequence[Theme],
        material: Material,
        *,
        today: date,
        shown: Mapping[str, int] | None = None,
    ) -> None:
        """``shown`` 是近期各篇在往期里出现过几次。"""
        self._corpus = corpus
        self._material = material
        self._facts = Facts(corpus, themes, material, today)
        self._shown = shown or {}
        self._unwanted = corpus.taste.unwanted()
        self._themes = {theme.id: theme for theme in themes}
        self._home = {key: theme.id for theme in themes for key in theme.papers}

    def of(self, aid: str) -> Candidate:
        """单独看一篇；编号必须在材料里。"""
        return self._facts.of(aid)

    # ---- 各个来源 ----

    def cited(self) -> list[Candidate]:
        """库内论文引用而你没有的文献，正文反复提到的在前；人人知道的不在其中。"""
        return self._sorted(self._leant_on(classic=False))

    def classics(self) -> list[Candidate]:
        """你的论文都站在上面、而库里没有的基础文献。"""
        return self._sorted(self._leant_on(classic=True))

    def _leant_on(self, *, classic: bool) -> list[tuple[float, Candidate]]:
        rows = []
        for aid, ref in self._material.cited.items():
            each = self.of(aid)
            old = (each.age or 0) / 365 >= _OLD_YEARS
            known = (
                (old and len(each.citing) >= _WIDE)
                or (each.card.views or 0) >= _FAMOUS
                or bool(_REPORT.search(each.card.title))
            )
            if known != classic or not self._welcome(each):
                continue
            score = leaning_on(self._corpus, ref, each.citing)
            if not classic:
                score *= _OLD if old else 1
                score *= _AS_TOOL if _BENCHMARK.search(each.card.title) else 1
            rows.append((score, each))
        return rows

    def fresh(self, days: int = 30) -> list[Candidate]:
        """近 ``days`` 天提交、属于某个方向的新论文；同时记下它是从多少篇里选出来的。"""
        rows = []
        for aid in dict.fromkeys((*self._material.fresh, *self._everything())):
            each = self.of(aid)
            if each.age is None or each.age > days or not self._welcome(each):
                continue
            rows.append((self._promise(each) * _freshness(each.age), each))
        peers: dict[str, list[int]] = defaultdict(list)
        for _, each in rows:
            peers[each.home].append(each.age or 0)
        for _, each in rows:
            # 热门方向一次取不满两周，天数以实际取到的为准。
            span = min(_WINDOW, max(peers[each.home]))
            if each.home and (each.age or 0) <= span:
                each.among = (span, sum(age <= span for age in peers[each.home]))
        return self._sorted(rows)

    def trending(self) -> list[Candidate]:
        """同行最近在读、又和你的方向沾边的。"""
        rows = []
        for aid in self._everything():
            each = self.of(aid)
            lately = each.age is not None and each.age <= _LATELY
            if not (each.listed or lately) or not self._welcome(each):
                continue
            signals = [each.warmth] if each.warmth is not None else []
            if each.listed:
                _, place, total = each.listed
                signals.append(1 - (place - 1) / total)
            if not signals:
                continue
            buzz = sum(signals) / len(signals) * (1 if signals[1:] else _HALF_KNOWN)
            rows.append((buzz * self._on_topic(each) + _LIKED * each.liked, each))
        return self._sorted(rows)

    def near(self, key: str) -> list[Candidate]:
        """与某篇库内论文内容相近的，不论新旧。"""
        rows = []
        for aid in self._material.near.get(key, []):
            each = self.of(aid)
            if not self._welcome(each):
                continue
            score = self._facts.between(each, key)
            score += _HEAT * (each.warmth or 0) + _LIKED * each.liked
            rows.append((score, each))
        return self._sorted(rows)

    def bridges(self) -> list[Candidate]:
        """同时连着两个方向的论文；综述和技术报告什么都沾，不算。"""
        rows = []
        for aid in self._everything():
            each = self.of(aid)
            title = each.card.title
            if (
                each.second_fit < BELONGS
                or _SURVEY.search(title)
                or _REPORT.search(title)
            ):
                continue
            if not self._welcome(each) or self._muted(each.second):
                continue
            score = math.sqrt(min(1.0, each.fit) * min(1.0, each.second_fit))
            score *= 0.5 + 0.5 * min(1.0, each.alike / _SAME)
            score *= 1 + _HEAT * (each.warmth or 0)
            roots = [key for key, count in each.shared.items() if count >= _ROOTS]
            linked = {self._home.get(key) for key in (*each.cites, *roots)}
            score *= _ROOTED if {each.theme, each.second} <= linked else 1
            rows.append((score, each))
        return self._sorted(rows)

    def _everything(self) -> Iterable[str]:
        lists = (*self._material.heat.values(), *self._material.near.values())
        return dict.fromkeys(
            (*(aid for ids in lists for aid in ids), *self._material.fresh)
        )

    # ---- 单篇的分数 ----

    def _promise(self, each: Candidate) -> float:
        """新论文值不值得读，不计新旧；没有数据的部分把权重让给其余各项。"""
        parts = [(_TOPIC, self._on_topic(each)), (_LIKED, each.liked)]
        if each.card.arxiv_id in self._material.cites:
            parts.append((_COUPLE, each.coupled))
        if (warmth := each.warmth) is not None:
            parts.append((_HEAT, warmth))
        known = sum(weight for weight, _ in parts)
        return sum(weight * value for weight, value in parts) / known

    def _on_topic(self, each: Candidate) -> float:
        """切不切题，0 到 1：与方向的接近程度，和与最像那一篇的接近程度。

        保存过的、想多看的论文和库里的一样算数，点一次就能带来更多同类的。
        """
        if self._wished(each.theme):
            return each.fit
        alike = max(each.alike, each.liked)
        return _CENTRAL * min(1.0, each.fit) + _PEER * min(1.0, alike / _SAME)

    def _welcome(self, each: Candidate) -> bool:
        """用户没有隐藏、少推它，它所属的方向也没被静音。"""
        if each.card.key in self._unwanted or self._muted(each.theme):
            return False
        return each.fit >= _WISHED or not self._wished(each.theme)

    def _muted(self, theme: str) -> bool:
        return theme in self._themes and self._themes[theme].muted

    def _wished(self, theme: str) -> bool:
        """用户选了、库里却还没有论文的方向。"""
        return theme in self._themes and not self._themes[theme].papers

    def _sorted(self, rows: list[tuple[float, Candidate]]) -> list[Candidate]:
        """乘上方向权重，近几天推过还没点开的往后放。同一篇在各个来源里分数不同。"""
        out = []
        for score, each in rows:
            theme = self._themes.get(each.theme)
            weight = _LEAST_WEIGHT + (1 - _LEAST_WEIGHT) * (
                theme.weight if theme else 0
            )
            seen = _SHOWN ** self._shown.get(each.card.key, 0)
            out.append(replace(each, score=score * weight * seen))
        return sorted(out, key=lambda each: (-each.score, each.card.key))


def leaning_on(corpus: Corpus, ref: str, citing: Collection[str]) -> float:
    """你的论文有多依赖某条文献，0 到 1：某一篇反复提到它为主，多篇都引用为辅。"""
    depth = max((corpus.emphasis(key, ref) for key in citing), default=0.0)
    return _DEPTH * depth + _BREADTH * min(1.0, (len(citing) - 1) / _WIDE)


def pick(
    ranked: Sequence[Candidate],
    count: int,
    taken: Collection[str] = (),
    *,
    mixed: bool = True,
) -> list[Candidate]:
    """逐篇挑出至多 ``count`` 篇：分数高，又和已选的不重样。

    一个方向、一篇来源论文各有名额，别处没有可选的才用超出名额的补足；本来就只讲一个
    方向的，``mixed`` 给假。
    """
    left = [each for each in ranked if each.card.key not in taken][: count * 8]
    top = max((each.score for each in left), default=0.0) or 1.0
    left = [each for each in left if each.score >= _FLOOR * top]
    alike = dict.fromkeys(range(len(left)), 0.0)
    chosen: list[Candidate] = []
    spare: list[Candidate] = []
    themes: Counter[str] = Counter()
    sources: Counter[str] = Counter()
    while alike and len(chosen) < count:
        best = max(
            alike, key=lambda i: _SCORE * left[i].score / top - _NOVEL * alike[i]
        )
        del alike[best]
        each = left[best]
        source = _source(each)
        if mixed and (
            themes[each.theme] >= math.ceil(_SHARE * count)
            or (source and sources[source] >= math.ceil(_SOURCE_SHARE * count))
        ):
            spare.append(each)
            continue
        chosen.append(each)
        themes[each.theme] += 1
        sources[source] += 1
        for i in alike:
            alike[i] = max(alike[i], cosine(each.words, left[i].words))
    return chosen + spare[: count - len(chosen)]


def _source(each: Candidate) -> str:
    """带来它的那一篇：像的是哪篇保存过的论文，或引用它最多的库内论文。"""
    if each.favoured:
        return each.liked_key
    return max(each.citing, key=lambda key: each.citing[key], default="")


def _freshness(age: int) -> float:
    return max(_STALE, 0.5 ** (max(0, age - _NEW_DAYS) / _HALF_LIFE))


__all__ = ["Judge", "leaning_on", "pick"]
