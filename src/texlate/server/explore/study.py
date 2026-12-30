"""为一个问题读论文：几位读者同时细读，其余的翻已有的精读。

一位读者读完的几页马上记进存档，停下后接着答时只读剩下的。没有原文、或者助手没读成的，
用已有精读里还能在原文找到的摘录顶上，下次接着答时会再试。
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Final

from texlate.server.explore.brief import spans
from texlate.server.explore.extract import Assignment, Evidence, extract
from texlate.server.explore.meanwhile import glimpses
from texlate.server.explore.numerals import claimed
from texlate.server.explore.plan import MOST_PAPERS
from texlate.server.explore.retrieval import choose_pages, compact
from texlate.server.explore.skimming import summary
from texlate.server.explore.threads import Reading
from texlate.server.explore.together import together
from texlate.server.explore.weighing import weigh_numbers
from texlate.server.local_agents import AgentError
from texlate.server.schemas.blocks import Cite
from texlate.server.schemas.explore import AskQuote

if TYPE_CHECKING:
    from collections.abc import Sequence

    from texlate.server.evidence import Pages
    from texlate.server.explore.plan import Kind, Pick, Plan
    from texlate.server.explore.shelf import Shelf
    from texlate.server.explore.steps import Steps
    from texlate.server.explore.threads import Work
    from texlate.server.schemas.common import AgentName

#: 一位读者一次读多少字；只读一篇时分给几位同时读
_ROOM: Final = 36_000
_ALONE: Final = 90_000
#: 要细读的几篇同时读，谁也不用排队
_READERS: Final = MOST_PAPERS
#: 比数字的问题离不开实验条件，而在什么硬件上测的常常只在附录里说一次
_MEASURED: Final[frozenset[Kind]] = frozenset({"compare", "estimate"})
_CONDITIONS: Final = "GPU hardware"
#: 一篇至多摘几条；论文多时每篇少摘，写的人才看得过来
_QUOTES: Final = 24
_SHARED_QUOTES: Final = 10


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
        left = [
            pick
            for pick in picks
            if (reading := self._begun(pick.paper)) is None or reading.unread
        ]
        failures = await together(
            *(self._study(pick, alone=len(picks) == 1) for pick in left)
        )
        read = any(self._begun(pick.paper) for pick in picks)
        return None if read else next(filter(None, failures), None)

    async def skim(self, keys: Sequence[str]) -> None:
        """翻几篇已有的精读；没有精读的用摘要。"""
        left = [key for key in keys if key not in self.work.readings]
        if left:
            step = self.steps.begin("skim", n=len(left))
            count = await self._summarize(left)
            self.steps.end(step, self.steps.say("quotes", n=count))

    def _begun(self, key: str) -> Reading | None:
        """细读过的一篇，可能还有几页没有读完；没有细读过时为空。"""
        reading = self.work.readings.get(key)
        return reading if reading and reading.studied else None

    # ---------- 细读 ----------

    async def _study(self, pick: Pick, *, alone: bool) -> AgentError | None:
        """细读一篇，上次没有读完的只读剩下的；没读成时返回原因。

        只有这一篇时读得更全，分给几位同时读。
        """
        key = pick.paper
        await self.shelf.fetch([key])
        pages = self.shelf.pages.get(key)
        if pages is None:
            await self._fall_back(key, "unreadable")
            return None
        wanted = [self.question, *pick.look]
        if self.plan.kind in _MEASURED:
            wanted.append(_CONDITIONS)
        reading = self._begun(key) or Reading(paper=key)
        # 停下以后论文可能换过版本，上次留下的页不一定还在。
        chosen = [n for n in reading.unread if n in pages.pages] or choose_pages(
            pages.pages, wanted, _ALONE if alone else _ROOM
        )
        reading.unread, parts = [*chosen], _split(pages, chosen)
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
        _, *results = await together(
            self.shelf.illustrate(key),
            *(self._read(replace(task, chosen=part), reading) for part in parts),
        )
        broken = next((item for item in results if item), None)
        if broken and not reading.quotes:
            if self.work.readings.get(key) is reading:
                del self.work.readings[key]
            await self._fall_back(key, "unread")
            return broken
        reading.quotes += self._remembered(reading)
        self.work.readings[key] = reading
        self.steps.saved()
        return None

    async def _read(self, task: Assignment, reading: Reading) -> AgentError | None:
        """一位读者读分到的几页，摘到的原文并进 ``reading``；没读成时返回原因。

        读完就记进存档，别的几页还没有读完也一样。
        """
        async with self._slots:
            steps = self.steps
            step = steps.begin(
                "read", name=self.shelf.name(task.paper), pages=spans(task.chosen)
            )

            def found(evidence: Evidence) -> None:
                # 补读时，上次断掉以前摘到的已经在里面。
                if all(evidence.quote != known.quote for known in reading.quotes):
                    reading.quotes.append(evidence)
                step.quotes.append(_shown(evidence, task.pages))
                step.detail = steps.passage(evidence)

            def thinking(tokens: int) -> None:
                if not step.quotes:
                    step.detail = steps.thinking(steps.say("skimming"), tokens)

            try:
                async with steps.meanwhile(step, lambda: self._glimpses(task)):
                    note = await extract(task, self.agent, found, thinking)
            except AgentError as exc:
                steps.fail(step, str(exc))
                return exc
            reading.note = "\n".join(filter(None, (reading.note, note)))
            reading.pages = sorted({*reading.pages, *task.chosen})
            reading.unread = [n for n in reading.unread if n not in task.chosen]
            self.work.readings[task.paper] = reading
            count = len(step.quotes)
            steps.end(step, steps.say("quotes" if count else "no_quotes", n=count))
            return None

    def _glimpses(self, task: Assignment) -> list[str]:
        """等助手读的时候先给读者看的句子。"""
        steps, corpus = self.steps, self.shelf.corpus
        paper, wanted = corpus.papers[task.paper], [task.question, *task.look]
        return [
            steps.say("colon").join((steps.say("place", page=page), text))
            for page, text in glimpses(
                paper, task.pages, task.chosen, wanted, corpus.lang
            )
        ]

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
            reading = summary(paper, self.shelf.pages.get(key))
            count += len(reading.quotes)
            if reading.quotes:
                self.work.readings[key] = reading
        return count


def _shown(evidence: Evidence, pages: Pages) -> AskQuote:
    """步骤里给读者看的一条摘录。"""
    cite = Cite(
        paper=evidence.paper,
        page=evidence.page,
        quote=evidence.quote,
        found=True,
    )
    page = pages.pages.get(evidence.page or 0, evidence.quote)
    weigh_numbers(cite, claimed(evidence.says), page)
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


__all__ = ["Study"]
