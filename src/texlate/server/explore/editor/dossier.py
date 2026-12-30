"""备料：为一则题目把用得上的原文找齐，切成一条条编好号的，连同程序数得出的关系。

库里的论文翻到该读的几页，库外的只有摘要，再加上库里的论文在正文里怎么说它。装材料和
核对出处都用提问的那一套，见 ``brief``。
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from itertools import combinations
from typing import TYPE_CHECKING, Final, Literal

from texlate.server.evidence import Pages, squash
from texlate.server.explore.brief import Brief
from texlate.server.explore.editor.excerpts import cut
from texlate.server.explore.extract import Evidence
from texlate.server.explore.figures import paper_figures
from texlate.server.explore.notes import conclusion, method_of
from texlate.server.explore.questions import doubts_of, puzzles
from texlate.server.explore.retrieval import choose_pages
from texlate.server.explore.skimming import sentences
from texlate.server.explore.stories.desk import telling
from texlate.server.explore.threads import Reading
from texlate.server.explore.together import together

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping, Sequence

    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.editor.lineup import Topic
    from texlate.server.explore.facts import Candidate
    from texlate.server.explore.originals import Originals
    from texlate.server.explore.stories.desk import Desk
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.explore import PaperFigure

#: 一则总共给多少字原文，一篇至多给多少
_ROOM, _EACH = 54_000, 27_000
#: 一篇库外论文，听几篇库内论文怎么说它，每篇听几句
_TELLERS, _SAID = 3, 3
#: 原图取自几篇、每篇列几张；第一次取要读源码，太慢就不配图
_PICTURED, _FIGURES, _FIGURE_WAIT = 3, 8, 10
#: 精读里的疑点列几条
_DOUBTS: Final = 3


@dataclass(frozen=True, slots=True)
class Dossier:
    """一则的材料。

    ``brief`` 里的论文按题目里的先后编号，脉络则按年月；``facts`` 是程序数出来的，写进
    正文不用配出处。用哪种语言写看界面，不看角度是用什么语言定的。
    """

    topic: Topic
    brief: Brief
    lang: Literal["zh", "en"]
    facts: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class Archive:
    """从本机取材料要用到的东西。"""

    deps: AppDeps
    originals: Originals
    desk: Desk

    async def gather(self, topic: Topic) -> Dossier | None:
        """一则的材料；库里的论文一篇原文也读不出来时没法写，为空。"""
        desk, keys = self.desk, list(topic.papers)
        if topic.format == "thread":
            keys.sort(key=lambda key: desk.card(key).published)
        outside = [key for key in keys if key not in desk.corpus.papers]
        told = await asyncio.to_thread(self._told, outside)
        owned = [key for key in keys if key in desk.corpus.papers]
        tellers = {each.paper for quotes in told.values() for each in quotes}
        pages = await self._pages({*owned, *tellers})
        if not pages.keys() & {*owned}:
            return None
        room = min(_EACH, _ROOM // len(owned))
        readings = await asyncio.to_thread(
            self._readings, topic, keys, pages, told, room
        )
        facts = await asyncio.to_thread(lambda: tuple(self._facts(topic, keys)))
        cards = {key: desk.card(key) for key in dict.fromkeys((*keys, *tellers))}
        abstracts = {
            key: Pages({0: self._abstract(key)}) for key in keys if key not in pages
        }
        brief = Brief(
            question=topic.point,
            kind="other",
            readings=readings,
            cards=cards,
            names={key: desk.label(key) for key in cards},
            originals=pages | abstracts,
            figures=await self._figures(owned),
        )
        return Dossier(topic, brief, desk.lang, facts)

    # ---- 原文 ----

    async def _pages(self, keys: set[str]) -> dict[str, Pages]:
        """几篇库内论文的分页原文；读不出来的不在其中。"""
        papers = [self.desk.corpus.papers[key] for key in sorted(keys)]
        found = await together(*(self.originals.pages(paper) for paper in papers))
        return {
            paper.key: pages
            for paper, pages in zip(papers, found, strict=True)
            if pages and pages.pages
        }

    def _abstract(self, key: str) -> str:
        paper = self.desk.corpus.papers.get(key)
        return paper.abstract_original if paper else self.desk.card(key).abstract

    def _readings(
        self,
        topic: Topic,
        keys: Sequence[str],
        pages: Mapping[str, Pages],
        told: Mapping[str, Sequence[Evidence]],
        room: int,
    ) -> list[Reading]:
        """各篇的原文，一句一条；没有正文的给摘要，再加上库里的论文怎么说它。"""
        found = []
        for key in keys:
            paper = self.desk.corpus.papers.get(key)
            chosen: list[int] = []
            if key in pages:
                chosen = choose_pages(
                    pages[key].pages, [topic.point, *topic.look], room
                )
                quotes = [
                    Evidence(paper=key, page=each.page, quote=each.text, at=each.lead)
                    for each in cut(pages[key], chosen)
                ]
            else:
                quotes = [
                    Evidence(paper=key, quote=text)
                    for text in sentences(self._abstract(key))
                ]
            quotes += [
                placed
                for each in told.get(key, ())
                if (placed := _placed(each, pages.get(each.paper)))
            ]
            note = "\n".join(_note(paper)) if paper else ""
            found.append(Reading(paper=key, pages=chosen, quotes=quotes, note=note))
        return found

    def _told(self, keys: Sequence[str]) -> dict[str, list[Evidence]]:
        """库里的论文正文里说到这几篇库外论文的话，页码还没有核对。"""
        desk, found = self.desk, {}
        for key in keys:
            each = desk.judge.of(key.removeprefix("arxiv:"))
            found[key] = [
                Evidence(
                    paper=teller,
                    page=said.page,
                    quote=said.trace,
                    at=f"{desk.label(teller)}谈到它",
                )
                for teller in _tellers(each)
                for said in telling(desk, teller, each.ref)[:_SAID]
                if said.trace
            ]
        return found

    async def _figures(self, keys: Sequence[str]) -> dict[str, list[PaperFigure]]:
        """前几篇的原图目录。"""
        chosen = keys[:_PICTURED]
        return dict(
            zip(chosen, await together(*map(self._pictures, chosen)), strict=True)
        )

    async def _pictures(self, key: str) -> list[PaperFigure]:
        row = self.desk.corpus.papers[key].row
        try:
            async with asyncio.timeout(_FIGURE_WAIT):
                found = await paper_figures(self.deps, str(row["id"]))
        except TimeoutError:
            return []
        return [figure for figure in found if figure.caption][:_FIGURES]

    # ---- 数得出来的关系 ----

    def _facts(self, topic: Topic, keys: Sequence[str]) -> Iterator[str]:
        """几篇之间的关系，和线索里数出来的。"""
        desk, papers = self.desk, self.desk.corpus.papers
        colon = "：" if desk.lang == "zh" else ": "
        if topic.clue and topic.format != "thread":
            # 脉络的那句说的是线索里的几篇，主编多半换过。
            yield topic.clue.dek
        for one, other in combinations(keys, 2):
            if one in papers and other in papers:
                about, why = other, desk.explainer.between(one, other)
            elif one in papers or other in papers:
                about, owned = (other, one) if one in papers else (one, other)
                each = desk.judge.of(about.removeprefix("arxiv:"))
                why = desk.explainer.toward(each, owned)
            else:
                continue
            if why:
                yield f"{desk.name(about)}{colon}{why.text}"


def _tellers(each: Candidate) -> list[str]:
    """正文里提到它最多的几篇库内论文。"""
    ranked = sorted(each.citing, key=lambda key: (-each.citing[key], key))
    return ranked[:_TELLERS]


def _placed(said: Evidence, pages: Pages | None) -> Evidence | None:
    """在原文里找到这句话，放宽到它所在的整句；找不到的不用。"""
    page = pages.locate(said.quote, said.page) if pages else None
    if pages is None or page is None:
        return None
    within = squash(said.quote)
    whole = next(
        (each.text for each in cut(pages, [page]) if within in squash(each.text)),
        said.quote,
    )
    return said.model_copy(update={"page": page, "quote": whole})


def _note(paper: LibraryPaper) -> Iterator[str]:
    """以前精读这篇写下的要点，只帮着看懂。"""
    yield from conclusion(paper)
    method = method_of(paper)
    yield from (x.plain for x in (method.problem, method.insight, method.how) if x)
    yield from (doubt.plain for doubt in doubts_of(paper)[:_DOUBTS])
    yield from (puzzle.question for puzzle in puzzles(paper))


__all__ = ["Archive", "Dossier"]
