"""回答一轮提问：挑论文、逐篇摘录、查 arXiv、写回答。

每一步都能从半路接着做：计划、读过的论文和写好的块都在存档里，已经有的不再重来。
"""

from __future__ import annotations

import asyncio
from functools import partial
from typing import TYPE_CHECKING, Final

from pydantic import BaseModel

from texlate.server.explore.answer import Progress, write
from texlate.server.explore.brief import Brief, recap, spoken
from texlate.server.explore.extract import Evidence
from texlate.server.explore.meanwhile import gist, in_turn
from texlate.server.explore.plan import MOST_PAPERS, Inquiry, make_plan
from texlate.server.explore.retrieval import find_papers, widen
from texlate.server.explore.shelf import Shelf
from texlate.server.explore.skimming import sentences
from texlate.server.explore.sources import FIELDS, plain
from texlate.server.explore.steps import Steps
from texlate.server.explore.study import Study
from texlate.server.explore.text import cosine
from texlate.server.explore.threads import Reading
from texlate.server.explore.together import together
from texlate.server.schemas.blocks import iter_cites

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable

    from texlate.server.explore.corpus import Corpus, LibraryPaper
    from texlate.server.explore.plan import Plan
    from texlate.server.explore.shelf import Desk
    from texlate.server.explore.threads import Record
    from texlate.server.local_agents import AgentError
    from texlate.server.schemas.blocks import Block
    from texlate.server.schemas.common import AgentName
    from texlate.server.schemas.explore import AskStep, AskTurn, PaperCard

#: 综述时没有细读的论文，至多翻这么多篇的精读
_SKIMMED: Final = 30
#: 这几类问题要照顾到没有细读的论文
_BROAD: Final = frozenset({"survey", "next"})
#: 还没挑好时，先说最可能的这几篇
_FIRST: Final = 3
_FOUND: Final = 20
_ABSTRACTS: Final = 5
_ABSTRACT_QUOTES: Final = 8


class AskError(RuntimeError):
    """可直接展示的失败原因。"""


class Answering:
    """回答一段对话里的一轮；每有值得留下的进展就调用 ``saved``。"""

    def __init__(  # noqa: PLR0913 -- 一次回答的全部上下文
        self,
        desk: Desk,
        corpus: Corpus,
        record: Record,
        turn: AskTurn,
        *,
        agent: AgentName,
        saved: Callable[[], None],
    ) -> None:
        """``turn`` 是 ``record`` 里要回答的那一轮。"""
        place = record.place(turn)
        self._desk = desk
        self._corpus = corpus
        self._talk = record.talk
        self._names = record.names
        self._turn = turn
        self._work = record.work[place]
        #: 此前的几轮；回答途中存档里的次序可能变，先记下来
        self._before = record.talk.turns[:place]
        self._past = record.work[place - 1] if place else None
        self._agent = agent
        self._steps = Steps(turn, corpus.lang, saved)
        self._shelf = Shelf(desk, corpus, record, self._work)

    async def run(self) -> None:
        """从停下的地方接着做到写完；失败时抛 ``AgentError`` 或 ``AskError``。"""
        if not (self._corpus.papers or self._work.web):
            raise AskError(self._steps.say("no_library"))
        plan = self._work.plan or await self._plan()
        # 查 arXiv 不该因为库里的论文没读成而白查，两边都做完再看成败。
        broken, _ = await together(self._read(plan), self._search(plan))
        if broken:
            raise broken
        await self._write(plan)

    # ---------- 挑论文 ----------

    async def _plan(self) -> Plan:
        steps, papers = self._steps, self._corpus.papers
        scope = [key for key in self._work.scope if key in papers]
        doing = "scoped" if scope else "pick" if papers else "empty"
        step = steps.begin(doing, n=len(scope or papers))
        ranked = await asyncio.to_thread(
            find_papers, self._turn.question, self._corpus, partial(_body, papers)
        )
        inquiry = Inquiry(
            question=self._turn.question,
            corpus=self._corpus,
            ranked=ranked,
            scope=scope,
            asked=[turn.question for turn in self._before],
            earlier=self._earlier(),
            recent=[key for key in self._studied_before() if key in papers],
        )
        self._work.plan = plan = await self._choose(inquiry, step)
        if not self._before:
            self._talk.title = plan.title
        self._names |= {pick.paper: pick.called for pick in plan.papers if pick.called}
        keys = [pick.paper for pick in plan.papers]
        self._talk.papers |= {key: papers[key].card for key in keys}
        picked = "guessed" if plan.guessed else "picked"
        name = picked if keys else "nothing" if papers else "outside"
        label = steps.say("given" if scope else name, n=len(papers), k=len(keys))
        steps.end(step, self._shelf.names(keys), label)
        return plan

    async def _choose(self, inquiry: Inquiry, step: AskStep) -> Plan:
        """请助手挑；想了多久、挑中了哪一篇，随时写进 ``step``。"""
        steps, shelf = self._steps, self._shelf
        likely = [*inquiry.shown().values()][:_FIRST]
        first = shelf.names(likely)
        chosen = "settling" if inquiry.scope else "picking"
        if first:
            step.detail = steps.say("leading", names=first)

        def thinking(tokens: int) -> None:
            if first:
                step.detail = steps.thinking("leading", tokens, names=first)

        def picking(keys: list[str]) -> None:
            step.detail = steps.say(chosen, names=shelf.names(keys))

        def about() -> list[str]:
            papers, lang = self._corpus.papers, self._corpus.lang
            return [
                steps.say("about", name=shelf.name(key), text=text)
                for key in likely
                if (text := gist(papers[key], lang))
            ]

        async with steps.meanwhile(step, about):
            return await make_plan(
                inquiry, self._agent, thinking=thinking, picking=picking
            )

    def _studied_before(self) -> list[str]:
        """上一轮细读过的论文。"""
        past = self._past.readings if self._past else {}
        return [key for key, reading in past.items() if reading.pages]

    def _earlier(self) -> str:
        """此前几轮说过什么。"""
        return recap(self._before, self._shelf.name)

    # ---------- 找依据 ----------

    async def _read(self, plan: Plan) -> AgentError | None:
        """细读挑出来的几篇，综述时再翻其余的精读；一篇都没读成时返回原因。"""
        picks = [pick for pick in plan.papers if pick.paper in self._corpus.papers]
        study = Study(
            question=self._turn.question,
            plan=plan,
            shelf=self._shelf,
            work=self._work,
            steps=self._steps,
            agent=self._agent,
            past=self._past,
        )
        broken = await study.closely(picks[:MOST_PAPERS])
        rest = [pick.paper for pick in picks[MOST_PAPERS:]]
        if plan.kind in _BROAD and not self._work.scope:
            chosen = {pick.paper for pick in picks}
            others = [key for key in self._corpus.papers if key not in chosen]
            rest += others[:_SKIMMED]
        await study.skim(rest)
        return broken

    async def _search(self, plan: Plan) -> None:
        """按通用术语查 arXiv，挑出最相关的几篇，只读摘要。"""
        if self._work.searched or not (self._work.web and plan.search):
            return
        steps = self._steps
        step = steps.begin("search", terms=steps.say("listed").join(plan.search))
        clauses = (f'abs:"{plain(term)}" OR ti:"{plain(term)}"' for term in plan.search)
        query = f"({' OR '.join(clauses)}) AND {FIELDS}"
        cards = await self._desk.arxiv.query(query, limit=_FOUND)
        if cards is None:
            steps.fail(step, steps.say("offline"))
            return
        for card in (chosen := self._closest(cards, plan)):
            quotes = [
                Evidence(paper=card.key, quote=text)
                for text in sentences(card.abstract)[:_ABSTRACT_QUOTES]
            ]
            self._work.found[card.key] = card
            self._work.readings[card.key] = Reading(paper=card.key, quotes=quotes)
        self._work.searched = True
        names = self._shelf.names(card.key for card in chosen)
        name = "searched" if chosen else "nothing_new"
        steps.end(step, steps.say(name, n=len(chosen), names=names))

    def _closest(self, cards: Iterable[PaperCard], plan: Plan) -> list[PaperCard]:
        """与问题最接近、库里又没有的几篇。"""
        space, owned = self._corpus.space, self._corpus.owned()
        wanted = "; ".join((widen(self._turn.question), *plan.search))
        target = space.embed([(wanted, 1.0)])
        fresh = [card for card in cards if card.key not in owned and card.abstract]
        fresh.sort(
            key=lambda card: cosine(
                target, space.embed([(card.title, 3.0), (card.abstract, 1.0)])
            ),
            reverse=True,
        )
        return fresh[:_ABSTRACTS]

    # ---------- 写 ----------

    async def _write(self, plan: Plan) -> None:
        steps, turn = self._steps, self._turn
        brief = await self._brief(plan)
        written = [] if self._work.former else list(turn.blocks)
        step = steps.begin("resume" if written else "write")
        total = sum(len(reading.quotes) for reading in brief.readings)
        step.detail = steps.say("sorting", n=total)

        def wrote(block: Block) -> None:
            if self._work.former:
                # 重问的回答有了新内容，上次留着的半份让位。
                self._work.former, turn.blocks = None, []
            turn.blocks.append(block)
            for key in mentioned([block]) & brief.cards.keys():
                self._talk.papers[key] = brief.cards[key]
            steps.saved()

        def thinking(tokens: int) -> None:
            step.detail = steps.thinking("sorting", tokens, n=total)

        def writing(kind: str, title: str, item: str) -> None:
            step.detail = steps.writing(kind, title, item) or step.detail

        def gathered() -> list[str]:
            return [
                steps.say(
                    "gathered", name=brief.names[quote.paper], text=steps.passage(quote)
                )
                for quote in in_turn(brief.readings)
            ]

        async with steps.meanwhile(step, gathered):
            ended = await write(
                brief, written, turn, self._agent, Progress(wrote, thinking, writing)
            )
        answered = turn.blocks and not self._work.former
        if not (answered and ended):
            reason = steps.say("unfinished" if answered else "malformed")
            steps.fail(step, reason)
            raise AskError(reason)
        cited = {cite.quote for block in turn.blocks for cite in iter_cites(block)}
        steps.end(step, steps.say("wrote", n=len(turn.blocks), k=len(cited)))

    async def _brief(self, plan: Plan) -> Brief:
        """把读到的整理成写回答的材料；一点依据都没有时抛 ``AskError``。"""
        question, shelf = self._turn.question, self._shelf
        cards = {key: card for key in self._ordered(plan) if (card := shelf.card(key))}
        readings = [self._work.readings[key] for key in cards]
        if not any(reading.quotes or reading.note for reading in readings):
            raise AskError(self._steps.say("no_evidence"))
        # 接着写时，原文和原图可能还没有取来。
        await shelf.fetch(cards)
        studied = [reading.paper for reading in readings if reading.pages]
        await together(*map(shelf.illustrate, studied))
        return Brief(
            question=question,
            kind=plan.kind,
            readings=readings,
            cards=cards,
            names={key: shelf.name(key, spoken(question)) for key in cards},
            originals=shelf.pages,
            figures=shelf.figures,
            earlier=self._earlier(),
        )

    def _ordered(self, plan: Plan) -> list[str]:
        """细读的按计划的次序在前，其余在后。"""
        order = {pick.paper: place for place, pick in enumerate(plan.papers)}
        return sorted(self._work.readings, key=lambda key: order.get(key, len(order)))


def _body(papers: dict[str, LibraryPaper], key: str) -> bytes:
    dual = papers[key].dual
    try:
        return dual.read_bytes() if dual else b""
    except OSError:
        return b""


def mentioned(value: object) -> set[str]:
    """几块内容里提到的论文键。"""
    if isinstance(value, BaseModel):
        value = value.model_dump()
    if isinstance(value, dict):
        own = value.get("paper")
        here = {own} if isinstance(own, str) and own else set()
        return here.union(*map(mentioned, value.values()))
    return set().union(*map(mentioned, value)) if isinstance(value, list) else set()


__all__ = ["Answering", "AskError", "mentioned"]
