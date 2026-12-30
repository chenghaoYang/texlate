"""探索测试共用的小论文库：几篇题目与摘要都像样的假论文，和围着它们转的库外论文。"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import TYPE_CHECKING, Any

from texlate.server.explore.candidates import Material
from texlate.server.explore.corpus import Corpus, LibraryPaper
from texlate.server.explore.profile import themes_of
from texlate.server.explore.rank import Judge
from texlate.server.explore.reasons import Explainer
from texlate.server.explore.references import Reference
from texlate.server.explore.stories.desk import Desk
from texlate.server.paper_insight import points
from texlate.server.schemas.blocks import Block, Cite, ProseBlock, Stat, StatsBlock
from texlate.server.schemas.explore import PaperCard
from texlate.server.schemas.insight import InsightReading, InsightSection, SectionName

if TYPE_CHECKING:
    from collections.abc import Sequence

#: 固定的「现在」，2026-12-30
NOW = 1798560000.0
TODAY = date(2026, 12, 30)
DAY = 86400.0

_ABSTRACTS = {
    "spec": "We accelerate decoding with speculative decoding and a small draft model.",
    "attn": "Sparse attention reduces the KV cache for long-context language models.",
    "rl": "We train reasoning with GRPO and verifiable rewards from a rule-based checker.",
    "distill": "On-policy distillation moves reasoning from a teacher to a student model.",
    "agent": "An LLM agent plans tool calls and executes them through function calling.",
    "video": "A video understanding model compresses visual tokens of long videos.",
    "bird": "We describe the migration of birds across two continents.",
}


def paper(  # noqa: PLR0913 -- 各测试只写自己关心的几项
    key: str,
    title: str,
    about: str = "",
    *,
    group: str | None = None,
    aid: str = "",
    refs: tuple[Reference, ...] = (),
    reading: InsightReading | None = None,
    age: float = 10,
    opened: float = 0,
) -> LibraryPaper:
    """库内论文；``about`` 是预置摘要的名字，``age`` 是入库天数。"""
    return LibraryPaper(
        key=f"task:{key}",
        row={"id": key, "published_rev": 1},
        card=PaperCard(key=f"task:{key}", task_id=key, title=title, arxiv_id=aid),
        keywords=[],
        abstract_original=_ABSTRACTS.get(about, about),
        group_id=group,
        references=refs,
        reading=reading,
        insight=points(reading) if reading else None,
        added=NOW - age * DAY,
        opened=opened,
        read=bool(opened),
    )


def library(*papers: LibraryPaper, groups: dict[str, str], **state: Any) -> Corpus:  # noqa: ANN401 -- 转交 Corpus 的可选字段
    """由若干论文拼成语料，时间固定在 ``NOW``。"""
    return Corpus({p.key: p for p in papers}, groups, now=NOW, **state)


def reading(
    *doubts: str,
    findings: Sequence[tuple[str, int, str]] = (("速度提升 2 倍", 3, "2x faster"),),
    limitations: Sequence[str] = ("只测了一个模型：其余未知。",),
    stats: Sequence[Stat] = (),
    followups: Sequence[str] = (),
) -> InsightReading:
    """一份精读：``doubts`` 是推断，``findings`` 每项是论点、页码与原文。"""
    proof = [Cite(page=page, quote=quote, found=True) for _, page, quote in findings]
    claims = "\n".join(f"- {claim}[{i}]" for i, (claim, _, _) in enumerate(findings, 1))
    trust = [f"- {text}" for text in limitations]
    trust += [f"- **推断** {text}" for text in doubts]
    caveats = [_prose("\n".join(trust))] if trust else []
    sections: list[tuple[SectionName, list[Block]]] = [
        ("claim", [_prose("省时但不涨点")]),
        ("numbers", [StatsBlock(type="stats", items=list(stats))] if stats else []),
        ("method", [_prose("**怎么做** 让小模型先猜")]),
        ("evidence", [_prose(claims, *proof)]),
        ("trust", caveats),
    ]
    return InsightReading(
        status="done",
        sections=[InsightSection(name=n, blocks=b) for n, b in sections if b],
        followups=list(followups),
        model="test",
    )


def _prose(text: str, *cites: Cite) -> ProseBlock:
    return ProseBlock(type="prose", text=text, cites=list(cites))


def reference(
    title: str,
    aid: str = "",
    year: int = 2025,
    mentions: int = 1,
    cite_keys: tuple[str, ...] = (),
) -> Reference:
    """一条参考文献；``mentions`` 是正文提到它的次数。"""
    key = f"arxiv:{aid}" if aid else f"title:{title.lower().replace(' ', '')}"
    return Reference(
        key, title, arxiv_id=aid, year=year, mentions=mentions, cite_keys=cite_keys
    )


def outside(
    aid: str,
    title: str,
    about: str = "",
    *,
    days: int = 1,
    **fields: Any,  # noqa: ANN401 -- 名片的可选字段
) -> PaperCard:
    """一篇库外论文；``about`` 是预置摘要的名字，``days`` 是提交至今的天数。"""
    return PaperCard(
        key=f"arxiv:{aid}",
        arxiv_id=aid,
        title=title,
        abstract=_ABSTRACTS.get(about, about),
        published=f"{TODAY - timedelta(days=days)}",
        **fields,
    )


@dataclass
class Shelf:
    """一组库外论文，按测试需要放进不同来源。"""

    cards: list[PaperCard]
    fresh: list[str] = field(default_factory=list)
    hot: list[str] = field(default_factory=list)
    near: dict[str, list[str]] = field(default_factory=dict)
    cites: dict[str, set[str]] = field(default_factory=dict)
    authors: dict[str, list[str]] = field(default_factory=dict)

    def material(self, corpus: Corpus) -> Material:
        """这些论文，连同库内哪些论文引用了它们。"""
        owned = {ref: ref.removeprefix("arxiv:") for ref, _ in corpus.missing()}
        cards = {card.arxiv_id: card for card in self.cards}
        return Material(
            cards=cards,
            fresh=self.fresh or list(cards),
            heat={"hot": self.hot},
            near=self.near,
            cited={aid: ref for ref, aid in owned.items() if aid in cards},
            cites={aid: frozenset(ids) for aid, ids in self.cites.items()},
            authors=self.authors,
        )

    def judge(self, corpus: Corpus, **options: Any) -> Judge:  # noqa: ANN401 -- 转交排序的可选项
        """按这个语料给它们打分，时间固定在 ``TODAY``。"""
        material = self.material(corpus)
        return Judge(corpus, themes_of(corpus), material, today=TODAY, **options)

    def desk(self, corpus: Corpus) -> Desk:
        """编今日刊用的编辑台。"""
        themes, material = themes_of(corpus), self.material(corpus)
        judge = Judge(corpus, themes, material, today=TODAY)
        return Desk(corpus, themes, material, judge, Explainer(corpus, themes))
