"""为一个问题读论文：几位读者同时细读，其余的翻已有的精读。

读成的一篇马上记进存档，停下后接着答时不再重读。没有原文、或者助手没读成的，用
已有精读里还能在原文找到的摘录顶上，下次接着答时会再试。
"""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Final

from texlate.server.evidence import Pages
from texlate.server.explore.brief import spans
from texlate.server.explore.excerpt import clip
from texlate.server.explore.extract import Assignment, Evidence, extract
from texlate.server.explore.numerals import numerals, stated
from texlate.server.explore.retrieval import choose_pages, compact
from texlate.server.explore.threads import Reading
from texlate.server.explore.together import together
from texlate.server.local_agents import AgentError
from texlate.server.schemas.blocks import Cite
from texlate.server.schemas.explore import AskQuote

if TYPE_CHECKING:
    from collections.abc import Sequence

    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.plan import Pick, Plan
    from texlate.server.explore.shelf import Shelf
    from texlate.server.explore.steps import Steps
    from texlate.server.explore.threads import Work
    from texlate.server.schemas.common import AgentName

#: 一位读者一次读多少字；只读一篇时分给几位同时读
_ROOM: Final = 36_000
_ALONE: Final = 90_000
_READERS: Final = 5
#: 一篇至多摘几条；论文多时每篇少摘，写的人才看得过来
_QUOTES: Final = 24
_SHARED_QUOTES: Final = 10
#: 没有细读的论文，每篇只取几条
_SKIM_QUOTES: Final = 4
_SAYS: Final = 44
_SENTENCE: Final = re.compile(r"(?<=[.!?])\s+(?=[A-Z])")
_SHORT: Final = 40


@dataclass(slots=True)
class Study:
    """一轮回答里读论文的部分；``past`` 是上一轮的材料。"""

    question: str
    plan: Plan
    shelf: Shelf
    work: Work
    steps: Steps
    agent: AgentName
    past: Work | None = None
    _slots: asyncio.Semaphore = field(
        init=False, default_factory=lambda: asyncio.Semaphore(_READERS)
    )

    async def closely(self, picks: Sequence[Pick]) -> AgentError | None:
        """细读几篇；个别没读成不影响其他，全都没读成时返回原因。"""
        left = [pick for pick in picks if not self._studied(pick.paper)]
        failures = await together(
            *(self._study(pick, alone=len(picks) == 1) for pick in left)
        )
        read = any(self._studied(pick.paper) for pick in picks)
        return None if read else next(filter(None, failures), None)

    async def skim(self, keys: Sequence[str]) -> None:
        """翻几篇已有的精读；没有精读的用摘要。"""
        left = [key for key in keys if key not in self.work.readings]
        if left:
            step = self.steps.begin("skim", n=len(left))
            count = await self._summarize(left)
            self.steps.end(step, self.steps.say("quotes", n=count))

    def _studied(self, key: str) -> bool:
        """细读过正文；只有摘要或精读摘录的不算。"""
        reading = self.work.readings.get(key)
        return reading is not None and bool(reading.pages)

    # ---------- 细读 ----------

    async def _study(self, pick: Pick, *, alone: bool) -> AgentError | None:
        """细读一篇；只有这一篇时读得更全，分给几位同时读。没读成时返回原因。"""
        key = pick.paper
        await self.shelf.fetch([key])
        pages = self.shelf.pages.get(key)
        if pages is None:
            await self._fall_back(key, "unreadable")
            return None
        wanted = [self.question, *pick.look]
        chosen = choose_pages(pages.pages, wanted, _ALONE if alone else _ROOM)
        parts = _split(pages, chosen)
        task = Assignment(
            paper=key,
            title=self.shelf.corpus.papers[key].card.title,
            pages=pages,
            chosen=chosen,
            question=self.question,
            kind=self.plan.kind,
            look=pick.look,
            measures=self.plan.measures,
            lang=self.shelf.corpus.lang,
            most=max(_SHARED_QUOTES, _QUOTES // len(parts))
            if alone
            else _SHARED_QUOTES,
        )
        reading = Reading(paper=key, pages=chosen)
        _, *results = await together(
            self.shelf.illustrate(key),
            *(self._read(replace(task, chosen=part), reading) for part in parts),
        )
        broken = next((item for item in results if item), None)
        if broken and not reading.quotes:
            await self._fall_back(key, "unread")
            return broken
        reading.quotes += self._remembered(reading)
        self.work.readings[key] = reading
        self.steps.saved()
        return None

    async def _read(self, task: Assignment, reading: Reading) -> AgentError | None:
        """一位读者读分到的几页，摘到的原文并进 ``reading``；没读成时返回原因。"""
        async with self._slots:
            steps = self.steps
            step = steps.begin(
                "read", name=self.shelf.name(task.paper), pages=spans(task.chosen)
            )

            def found(evidence: Evidence) -> None:
                reading.quotes.append(evidence)
                step.quotes.append(_shown(evidence))
                place = steps.say("place", page=evidence.page or 1)
                where = " ".join(filter(None, (place, evidence.at)))
                says = clip(evidence.says, _SAYS)
                step.detail = steps.say("colon").join(filter(None, (where, says)))

            def thinking(tokens: int) -> None:
                if not step.quotes:
                    step.detail = steps.thinking("skimming", tokens)

            try:
                note = await extract(task, self.agent, found, thinking)
            except AgentError as exc:
                steps.fail(step, str(exc))
                return exc
            reading.note = "\n".join(filter(None, (reading.note, note)))
            count = len(step.quotes)
            steps.end(step, steps.say("quotes" if count else "no_quotes", n=count))
            return None

    def _remembered(self, reading: Reading) -> list[Evidence]:
        """上一轮从同一篇里摘过、这次没有再摘的原文。"""
        old = self.past.readings.get(reading.paper) if self.past else None
        known = {quote.quote for quote in reading.quotes}
        fresh = (
            [quote for quote in old.quotes if quote.quote not in known] if old else []
        )
        return fresh[: max(0, _QUOTES - len(reading.quotes))]

    # ---------- 不细读 ----------

    async def _fall_back(self, key: str, why: str) -> None:
        """没能细读的一篇，说明原因并用已有的精读顶上；接着答时已经顶上的不再重复。"""
        if key in self.work.readings:
            return
        step = self.steps.begin(why, name=self.shelf.name(key))
        count = await self._summarize([key])
        self.steps.end(step, self.steps.say("quotes", n=count))

    async def _summarize(self, keys: Sequence[str]) -> int:
        """已有精读里的摘录重新核对后记下，返回一共几条。"""
        await self.shelf.fetch(keys)
        count = 0
        for key in keys:
            paper = self.shelf.corpus.papers[key]
            reading = _summary(paper, self.shelf.pages.get(key))
            count += len(reading.quotes)
            if reading.quotes:
                self.work.readings[key] = reading
        return count


def _shown(evidence: Evidence) -> AskQuote:
    """步骤里给读者看的一条摘录。"""
    cite = Cite(
        paper=evidence.paper,
        page=evidence.page,
        quote=evidence.quote,
        found=True,
        numbers=stated(numerals(evidence.says), numerals(evidence.quote)),
    )
    return AskQuote(says=evidence.says, at=evidence.at, cite=cite)


def _split(pages: Pages, chosen: Sequence[int]) -> list[list[int]]:
    """把要读的页分成几份，每份不超过一位读者的量。"""
    parts: list[list[int]] = [[]]
    room = _ROOM
    for page in chosen:
        size = len(compact(pages.pages[page]))
        if parts[-1] and size > room:
            parts.append([])
            room = _ROOM
        parts[-1].append(page)
        room -= size
    return parts


def _summary(paper: LibraryPaper, pages: Pages | None) -> Reading:
    """一篇已有精读里仍能在原文找到的摘录；没有精读时取摘要的前几句。"""
    insight, quotes = paper.insight, []
    for finding in insight.findings if insight and pages else ():
        proof = finding.evidence
        page = pages.locate(proof.quote, proof.page) if pages else None
        if page is not None:
            quotes.append(
                Evidence(
                    paper=paper.key, page=page, quote=proof.quote, says=finding.claim
                )
            )
    if not quotes:
        source = pages or Pages({0: paper.abstract_original})
        quotes = [
            Evidence(paper=paper.key, page=page or None, quote=text)
            for text in sentences(paper.abstract_original)
            if (page := source.locate(text, 1)) is not None
        ]
    note = insight.takeaway if insight else ""
    return Reading(paper=paper.key, quotes=quotes[:_SKIM_QUOTES], note=note)


def sentences(abstract: str) -> list[str]:
    """摘要逐句拆开，太短的碎句不要。"""
    parts = _SENTENCE.split(" ".join(abstract.split()))
    return [part for part in parts if len(part) >= _SHORT]


__all__ = ["Study", "sentences"]
