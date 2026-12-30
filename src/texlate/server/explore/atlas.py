"""研究星图的组装：方向成岛、挑出要画的点、摆位置、连线、找空白，再叠上助手的标注。

全部在本机算，几百篇也只要一两秒。结果连同位置一起存成 ``atlas`` 文档；``signature``
记下画图时的全部输入，输入没变就不重画，论文库变了则在旧图上接着排。
"""

from __future__ import annotations

import hashlib
import json
import time
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from functools import cached_property
from typing import TYPE_CHECKING, Final, Literal

from pydantic import BaseModel, Field

from texlate.server.explore.excerpt import mention
from texlate.server.explore.gaps import MOST_GAPS, gaps
from texlate.server.explore.islands import Island, islands_of
from texlate.server.explore.layout import Layout, adapt, arrange
from texlate.server.explore.profile import themes_of
from texlate.server.explore.relations import relations
from texlate.server.explore.stars import Sky
from texlate.server.schemas.explore import (
    Atlas,
    AtlasCluster,
    AtlasEdge,
    AtlasGap,
    AtlasNode,
    PaperCard,
)

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.relations import Sentences

#: 画法有实质改动时加一，旧图因此会重画
_RULES: Final = 2
_KEYWORDS: Final = 8
#: 库内论文的关键词比文献的更能说明一座岛
_ASIDE: Final = 0.5
_NAMED: Final = 3
#: 岛上的论文换掉一半以上，为它写的名字和概述就不再可信
_SAME: Final = 0.5


class IslandNote(BaseModel):
    """助手给一座岛写的名字与概述；``papers`` 是当时岛上的论文。"""

    name: str = ""
    summary: str = ""
    papers: list[str] = Field(default_factory=list)


class Notes(BaseModel):
    """助手的标注，与图分开存放；论文库变了以后，仍然成立的部分继续有效。

    ``judged`` 是程序找到、又给助手看过的空白：说得通的已经由它改写进 ``gaps``，其余的
    不再提。
    """

    islands: dict[str, IslandNote] = Field(default_factory=dict)
    edges: list[AtlasEdge] = Field(default_factory=list)
    gaps: list[AtlasGap] = Field(default_factory=list)
    judged: list[str] = Field(default_factory=list)
    lang: Literal["zh", "en"] = "zh"
    agent: str = ""
    model: str = ""
    built_at: float = 0


class Saved(BaseModel):
    """落盘的星图。``arranged`` 是上次整体摆放时的 ``signature``。"""

    atlas: Atlas
    layout: Layout
    signature: str
    arranged: str = ""


@dataclass
class Material:
    """画一张图所需的一切。"""

    corpus: Corpus
    sentences: Sentences
    candidates: Sequence[PaperCard] = ()
    notes: Notes = field(default_factory=Notes)

    @cached_property
    def signature(self) -> str:
        """决定图面内容的全部输入的摘要。"""
        corpus = self.corpus
        facts = [
            _RULES,
            corpus.lang,
            sorted(
                (key, str(p.row.get("published_rev")), p.card.title, p.card.title_zh)
                for key, p in corpus.papers.items()
            ),
            [
                (t.id, t.name, t.hue, t.summary, t.keywords, sorted(t.papers))
                for t in themes_of(corpus)
            ],
            sorted(card.key for card in self.candidates),
            self.notes.built_at,
        ]
        text = json.dumps(facts, ensure_ascii=False)
        return hashlib.sha256(text.encode()).hexdigest()[:16]


def draw(material: Material, old: Saved | None = None, *, tidy: bool = False) -> Saved:
    """画一张图。

    有旧图时只为变动的论文挪地方；``tidy`` 为真则整体重摆，方位仍沿用旧图。
    """
    corpus, signature = material.corpus, material.signature
    before = old.layout if old else None
    shown = before.islands if before else {}
    if tidy and old and old.arranged == signature:
        tidy = False
    islands = islands_of(corpus, shown, afresh=tidy)
    sky = Sky(corpus, islands, {} if tidy else shown, material.candidates)
    chart = sky.chart()
    if before is None or tidy:
        layout, arranged = arrange(chart, before), signature
    else:
        layout = adapt(chart, before)
        arranged = old.arranged if old and layout is before else ""
    notes = material.notes
    found = [*notes.edges, *relations(sky, material.sentences)]
    atlas = Atlas(
        nodes=_nodes(sky, layout),
        edges=_joined(sky, found),
        clusters=[_cluster(sky, island, notes) for island in islands],
        gaps=_gaps(sky, islands, notes),
        papers={key: star.card for key, star in sky.stars.items()},
        built_at=time.time(),
        agent=notes.agent,
        model=notes.model,
    )
    return Saved(atlas=atlas, layout=layout, signature=signature, arranged=arranged)


def _nodes(sky: Sky, layout: Layout) -> list[AtlasNode]:
    out = []
    for key, star in sky.stars.items():
        x, y = layout.at(key)
        out.append(
            AtlasNode(
                key=key,
                kind=star.kind,
                cluster=star.island,
                x=x,
                y=y,
                size=len(star.citers),
                year=star.year,
                keywords=star.keywords(sky.corpus.lang),
            )
        )
    return out


def _joined(sky: Sky, edges: Sequence[AtlasEdge]) -> list[AtlasEdge]:
    """每两点只留一条，排在前面的优先；两端都还在图上才画。"""
    out: dict[frozenset[str], AtlasEdge] = {}
    for edge in edges:
        if edge.source in sky.stars and edge.target in sky.stars:
            out.setdefault(frozenset((edge.source, edge.target)), edge)
    return list(out.values())


def _gaps(sky: Sky, islands: Sequence[Island], notes: Notes) -> list[AtlasGap]:
    """助手写的在前，它看过又没有采用的不再提；同一对岛只留一处。"""
    known = {island.id for island in islands}
    out: dict[frozenset[str], AtlasGap] = {}
    fresh = [gap for gap in gaps(sky, islands) if gap.id not in notes.judged]
    for gap in (*notes.gaps, *fresh):
        if known.issuperset(gap.clusters) and sky.stars.keys() >= set(gap.papers):
            out.setdefault(frozenset(gap.clusters), gap)
    return list(out.values())[:MOST_GAPS]


def _cluster(sky: Sky, island: Island, notes: Notes) -> AtlasCluster:
    note = notes.islands.get(island.id, IslandNote())
    if not _still(note.papers, island.papers):
        note = IslandNote()
    keywords = _keywords(sky, island)
    # 用户自己的分组和今日刊里的方向名字不动，只有拆出来的岛才由助手起名。
    renamed = note.name if island.split else ""
    return AtlasCluster(
        id=island.id,
        name=renamed or island.name,
        summary=note.summary or island.summary or _summary(sky, island, keywords),
        hue=island.hue,
        keywords=keywords,
    )


def _still(then: Sequence[str], now: Sequence[str]) -> bool:
    """两次之间，岛上的论文大体没变。"""
    both, either = set(then) & set(now), set(then) | set(now)
    return bool(both) and len(both) >= _SAME * len(either)


def _keywords(sky: Sky, island: Island) -> list[str]:
    """岛上各点真有的关键词：方向自带的在前，其余按出现的多少。"""
    count: defaultdict[str, float] = defaultdict(float)
    for star in sky.stars.values():
        if star.island == island.id:
            weight = 1 if star.kind == "library" else _ASIDE
            for word in star.keywords(sky.corpus.lang):
                count[word] += weight
    ranked = sorted(count, key=lambda word: (-count[word], word))
    known = [word for word in island.keywords if word in count]
    return list(dict.fromkeys([*known, *ranked]))[:_KEYWORDS]


def _summary(sky: Sky, island: Island, keywords: Sequence[str]) -> str:
    """没有助手概述时的一句话：几篇、谈什么、都引用了谁。只写数得出来的。"""
    corpus = sky.corpus
    members = set(island.papers)
    shared = Counter(
        {
            star.key: len(star.citers & members)
            for star in sky.stars.values()
            if star.kind == "cited"
        }
    )
    top = min(shared, key=lambda key: (-shared[key], key), default="")
    count = shared[top]
    named = mention(sky.stars[top].card, corpus.lang) if top else ""
    words = _SUMMARY[corpus.lang]
    parts = [words["count"].format(n=len(members))]
    if keywords:
        parts.append(words["about"].format(words["joint"].join(keywords[:_NAMED])))
    if count > 1:
        kind = "all" if count == len(members) else "some"
        parts.append(words[kind].format(n=count, title=named))
    return words["stop"].join(parts) + words["end"]


_SUMMARY: Final[dict[str, Mapping[str, str]]] = {
    "zh": {
        "count": "{n}篇论文",
        "about": "多谈{}",
        "all": "都引用了{title}",
        "some": "其中{n}篇都引用了{title}",
        "joint": "、",
        "stop": "，",
        "end": "。",
    },
    "en": {
        "count": "{n} papers",
        "about": "mostly on {}",
        "all": "all of them cite {title}",
        "some": "{n} of them cite {title}",
        "joint": ", ",
        "stop": "; ",
        "end": ".",
    },
}


__all__ = ["IslandNote", "Material", "Notes", "Saved", "draw"]
