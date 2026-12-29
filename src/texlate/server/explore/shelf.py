"""回答一个问题时摊在手边的论文：名片、称呼、分页原文与原图。"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from texlate.server.evidence import Pages
from texlate.server.explore.excerpt import short_title
from texlate.server.explore.figures import paper_figures
from texlate.server.explore.together import together

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence
    from typing import Literal

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.originals import Originals
    from texlate.server.explore.sources import Sources
    from texlate.server.explore.threads import Record, Work
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.explore import PaperCard, PaperFigure

    type Lang = Literal["zh", "en"]

_NAME: Final = 14
#: 再长的英文就是题目，不是方法名
_NAME_WORDS: Final = 2
_FIGURES: Final = 8
_FIGURE_WAIT: Final = 20


@dataclass(frozen=True, slots=True)
class Desk:
    """回答提问要用到的本机资源。"""

    deps: AppDeps
    originals: Originals
    arxiv: Sources


class Shelf:
    """一轮回答用到的论文，原文和原图取来后留在这里。"""

    def __init__(self, desk: Desk, corpus: Corpus, record: Record, work: Work) -> None:
        """``record`` 里有读者的叫法和已经不在库里的论文。"""
        self.desk = desk
        self.corpus = corpus
        self.pages: dict[str, Pages] = {}
        self.figures: dict[str, Sequence[PaperFigure]] = {}
        self._record = record
        self._work = work

    def card(self, key: str) -> PaperCard | None:
        """库里现在的名片；已经删掉的用对话里留着的，库外的用检索到的。"""
        paper = self.corpus.papers.get(key)
        return (
            paper.card
            if paper
            else (self._work.found | self._record.talk.papers).get(key)
        )

    def name(self, key: str, lang: Lang | None = None) -> str:
        """怎么称呼一篇论文：读者有叫法就照着叫；``lang`` 省略时用界面语言。

        方法名直接写，题目加书名号。
        """
        card, lang = self.card(key), lang or self.corpus.lang
        name = self._record.names.get(key, "")
        name = name or (short_title(card, lang, _NAME) if card else key)
        if name.isascii() and name.count(" ") < _NAME_WORDS:
            return name
        return f"《{name}》" if lang == "zh" else f"“{name}”"

    def names(self, keys: Iterable[str]) -> str:
        """几篇连着称呼。"""
        joint = "、" if self.corpus.lang == "zh" else ", "
        return joint.join(map(self.name, keys))

    async def fetch(self, keys: Iterable[str]) -> None:
        """取来几篇的分页原文；库外的论文以摘要当原文，放在第 0 页。"""
        await together(*(self._fetch(key) for key in keys if key not in self.pages))

    async def _fetch(self, key: str) -> None:
        paper, card = self.corpus.papers.get(key), self.card(key)
        if paper:
            pages = await self.desk.originals.pages(paper)
        else:
            pages = Pages({0: card.abstract}) if card else None
        if pages:
            self.pages[key] = pages

    async def illustrate(self, key: str) -> None:
        """取一篇的原图目录；太慢就算了，回答里不用原图也成立。"""
        paper = self.corpus.papers.get(key)
        if paper is None or key in self.figures:
            return
        try:
            async with asyncio.timeout(_FIGURE_WAIT):
                found = await paper_figures(self.desk.deps, str(paper.row["id"]))
        except TimeoutError:
            return
        self.figures[key] = [figure for figure in found if figure.caption][:_FIGURES]


__all__ = ["Desk", "Shelf"]
