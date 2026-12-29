"""兴趣画像：把论文库归成几个研究方向。今日刊、星图和提问共用同一份方向与颜色。"""

from __future__ import annotations

from typing import TYPE_CHECKING

from texlate.server.explore.text import mean
from texlate.server.schemas.art import HUES
from texlate.server.schemas.explore import Theme

if TYPE_CHECKING:
    from texlate.server.explore.corpus import Corpus

_KEYWORDS = 8


def themes_of(corpus: Corpus) -> list[Theme]:
    """每个非空分组是一个方向，未分组的论文不归入任何方向。"""
    members: dict[str, list[str]] = {}
    for key, paper in corpus.papers.items():
        if paper.group_id in corpus.groups:
            members.setdefault(paper.group_id, []).append(key)
    ranked = sorted(members.items(), key=lambda item: (-len(item[1]), item[0]))
    total = sum(len(papers) for _, papers in ranked) or 1
    themes = []
    for (group, papers), hue in zip(ranked, HUES, strict=False):
        centre = mean((corpus.vector(key), 1.0) for key in papers)
        words = sorted(centre, key=lambda term: (-centre[term], term))
        themes.append(
            Theme(
                id=group,
                name=corpus.groups[group],
                keywords=words[:_KEYWORDS],
                weight=len(papers) / total,
                hue=hue,
                papers=papers,
            )
        )
    return themes
