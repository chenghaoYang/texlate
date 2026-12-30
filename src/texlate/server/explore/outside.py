"""库外论文：读者选来的，和按通用术语从 arXiv 查来的。

正文不在手边，只读摘要。发往外部的只有论文编号与已经过滤的检索词。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from texlate.server.explore.alphaxiv import known_id
from texlate.server.explore.extract import Evidence
from texlate.server.explore.passages import readable
from texlate.server.explore.retrieval import widen
from texlate.server.explore.skimming import sentences
from texlate.server.explore.sources import FIELDS, plain
from texlate.server.explore.text import cosine
from texlate.server.explore.threads import Reading

if TYPE_CHECKING:
    from collections.abc import Collection, Iterable, Iterator

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.plan import Plan
    from texlate.server.explore.shelf import Shelf
    from texlate.server.explore.sources import Sources
    from texlate.server.explore.steps import Steps
    from texlate.server.explore.threads import Work
    from texlate.server.schemas.explore import AskTurn, PaperCard

_PREFIX: Final = "arxiv:"
_FOUND: Final = 20
_CLOSEST: Final = 5
#: 查来的论文只是补充，每篇至多用摘要里的这么多句
_SENTENCES: Final = 8


def is_outside(key: str) -> bool:
    """是不是库外 arXiv 论文的键。"""
    return key.startswith(_PREFIX) and bool(known_id(key.removeprefix(_PREFIX)))


def unified(keys: Iterable[str], corpus: Corpus) -> list[str]:
    """读者选的论文，编号写法统一、不重复；已经收进库的换成库里那篇。"""
    owned, found = corpus.owned(), []
    for key in keys:
        name = f"{_PREFIX}{known_id(key.removeprefix(_PREFIX))}"
        found.append(owned.get(name, name) if is_outside(key) else key)
    return list(dict.fromkeys(found))


@dataclass(frozen=True, slots=True)
class Outside:
    """一轮回答用到的库外论文；名片与摘要记进这一轮的材料，停下后不必再取。"""

    arxiv: Sources
    shelf: Shelf
    work: Work
    steps: Steps

    def chosen(self) -> list[str]:
        """读者给这一问选的论文里用得上的：还在库里，或者已经取到摘要。"""
        papers, readings = self.shelf.corpus.papers, self.work.readings
        return [key for key in self.work.scope if key in papers or key in readings]

    async def bring(self, turn: AskTurn) -> None:
        """取来读者选的几篇的摘要；用不上的记进 ``turn.missing``，接着答时会再取。"""
        scope, steps = self.work.scope, self.steps
        wanted = [key for key in scope if is_outside(key) and key not in self.chosen()]
        if wanted:
            step = steps.begin("fetch", n=len(wanted))
            for card in (await self.arxiv.lookup(wanted)).values():
                if card.abstract:
                    self._keep(card)
            got = [key for key in wanted if key in self.work.readings]
            names = self.shelf.names(got)
            lost = self.shelf.names(key for key in wanted if key not in got)
            if not got:
                steps.fail(step, steps.say("unfetched", lost=lost))
            else:
                detail = steps.say("partly", names=names, lost=lost) if lost else names
                steps.end(step, detail, steps.say("fetched", n=len(got)))
        absent = [key for key in scope if key not in self.chosen()]
        turn.missing = [*(k for k in turn.missing if k not in scope), *absent]

    def published(self) -> Iterator[str]:
        """本机存着的 arXiv 题录的题目和摘要，都是公开的文字。"""
        for _, card in self.arxiv.cache.items("card"):
            yield f"{card.get('title', '')}\n{card.get('abstract', '')}"

    def recall(self, past: Work, said: Collection[str]) -> None:
        """追问时接着用上一轮选来的和 ``said`` 里说到的库外论文。"""
        for key, card in past.found.items():
            if key in past.readings and (key in past.scope or key in said):
                self.work.found[key] = card
                self.work.readings.setdefault(key, past.readings[key])

    async def search(self, question: str, plan: Plan) -> None:
        """按通用术语查 arXiv，挑出最相关的几篇。"""
        if self.work.searched or not (self.work.web and plan.search):
            return
        steps = self.steps
        step = steps.begin("search", terms=steps.say("listed").join(plan.search))
        clauses = (f'abs:"{plain(term)}" OR ti:"{plain(term)}"' for term in plan.search)
        query = f"({' OR '.join(clauses)}) AND {FIELDS}"
        cards = await self.arxiv.query(query, limit=_FOUND)
        if cards is None:
            steps.fail(step, steps.say("offline"))
            return
        closest = self._closest(cards, "; ".join((widen(question), *plan.search)))
        for card in closest:
            self._keep(card, _SENTENCES)
        self.work.searched = True
        names = self.shelf.names(card.key for card in closest)
        name = "searched" if closest else "nothing_new"
        steps.end(step, steps.say(name, n=len(closest), names=names))

    def _keep(self, card: PaperCard, most: int | None = None) -> None:
        # arXiv 的摘要里常有 \textbf、\emph 一类排版命令，读者不该看到。
        said = sentences(readable(card.abstract, {}))[:most]
        quotes = [Evidence(paper=card.key, quote=text) for text in said]
        self.work.found[card.key] = card
        self.work.readings[card.key] = Reading(paper=card.key, quotes=quotes)

    def _closest(self, cards: Iterable[PaperCard], wanted: str) -> list[PaperCard]:
        """与 ``wanted`` 最接近、库里没有也还没读过的几篇。"""
        corpus, known = self.shelf.corpus, self.work.readings
        space, owned = corpus.space, corpus.owned()
        target = space.embed([(wanted, 1.0)])
        fresh = [
            card
            for card in cards
            if card.abstract and card.key not in owned and card.key not in known
        ]
        fresh.sort(
            key=lambda card: cosine(
                target, space.embed([(card.title, 3.0), (card.abstract, 1.0)])
            ),
            reverse=True,
        )
        return fresh[:_CLOSEST]


__all__ = ["Outside", "is_outside", "unified"]
