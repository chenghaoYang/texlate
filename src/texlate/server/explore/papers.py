"""按论文键办事：记下反馈、列出稍后读、给出速览，库内库外都可以。

手头有的资料立即用上，缺的在后台去取，发出去的只有论文编号。只在用户自己上传的文件里
见过的论文不去取：界面会顺带预取旁边几篇，要一篇的速览不等于用户要拿它去查。
"""

from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING, Final

from texlate.arxiv.fetch import normalize_arxiv_id
from texlate.server.explore.alphaxiv import known_id, thumbnail
from texlate.server.explore.candidates import outside, private, recall_one
from texlate.server.explore.cards import dressed
from texlate.server.explore.corpus import published_of
from texlate.server.explore.memory import Taste
from texlate.server.explore.related import (
    Ties,
    direction_of,
    ties_inside,
    ties_outside,
)
from texlate.server.explore.storage import ExploreStore
from texlate.server.http import _api_error
from texlate.server.library_index import title_key
from texlate.server.schemas.explore import (
    PaperCard,
    PaperDetail,
    RelatedPaper,
    SavedPapers,
)
from texlate.server.store import valid_task_id

if TYPE_CHECKING:
    from collections.abc import Callable, Sequence

    from texlate.server.explore.candidates import Material
    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.memory import Signal
    from texlate.server.explore.sources import Sources
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.explore import Reason

logger = logging.getLogger(__name__)

#: 手头只有题目时，最多等这么久去取作者和摘要
_PATIENCE: Final = 8.0

_NOTES: Final = {
    "zh": {
        "waiting": "正在取这篇的作者和摘要，过一会儿再打开就有。",
        "offline": "现在连不上网，作者和摘要要等联网以后才能取来。",
        "failed": "这次没能取到作者和摘要，过一会儿再打开试试。",
        "untranslated": "这篇还没有译好，译好以后这里会有摘要。",
        "private": "只有你上传的文件引用过这篇，所以没有联网查它。想看摘要，点上面的arXiv编号打开原页。",
    },
    "en": {
        "waiting": "Authors and abstract are on their way. Open this again in a moment.",
        "offline": "You’re offline. Authors and abstract will load once you reconnect.",
        "failed": "Couldn’t load the authors and abstract this time. Try again shortly.",
        "untranslated": "The abstract will appear here once this paper is translated.",
        "private": "Only a file you uploaded cites this paper, so it wasn’t looked up online. For the abstract, open its arXiv page above.",
    },
}


class PaperService:
    """只能在事件循环线程里使用。"""

    def __init__(
        self,
        deps: AppDeps,
        sources: Sources,
        shown: Callable[[str], PaperCard | None],
    ) -> None:
        """``shown`` 给出最近一期今日刊里某篇的名片，带着推荐它的理由。"""
        self._deps, self._sources, self._shown = deps, sources, shown
        self._store = ExploreStore(deps.root)
        self._filling: dict[str, asyncio.Task[None]] = {}

    # ---------- 稍后读与反馈 ----------

    async def saved(self, tenant: str) -> SavedPapers:
        """稍后读的全部论文，最近保存的在前。"""
        return self._saved(tenant, await self._deps.corpus.load(tenant))

    async def react(
        self, tenant: str, keys: Sequence[str], signal: Signal
    ) -> SavedPapers:
        """记下对几篇论文的同一种反馈并存盘，下一次读取今日、画像时就用上。

        已经找不到的跳过，其余照办；一篇都不剩时 404。
        """
        corpus = await self._deps.corpus.load(tenant)
        found = (self._card(tenant, corpus, key) for key in keys)
        cards = [*{card.key: card for card in found if card}.values()]
        if not cards:
            raise _api_error(404, "没有找到这篇论文，反馈没有记下", "not_found")
        # 库内论文打开过没有，阅读记录里已经有了。
        noted = cards if signal != "open" else self._outside(corpus, cards)
        if noted:
            homes = await self._homes(corpus, noted)
            # 前面等待时别的反馈可能已经写过，读出来到写回去之间不能再等。
            corpus.taste = self._store.kept(Taste, "taste")
            corpus.taste.settle(corpus)
            corpus.taste.recollect(self._sources)
            # 后记的排在前面，倒着记，稍后读里就还是给出的先后。
            for card, home in reversed([*zip(noted, homes, strict=True)]):
                corpus.taste.react(card, signal, home)
            self._store.write("taste", corpus.taste)
        for card in self._outside(corpus, cards):
            self._fill(corpus, card.arxiv_id)
        return self._saved(tenant, corpus)

    @staticmethod
    def _outside(corpus: Corpus, cards: Sequence[PaperCard]) -> list[PaperCard]:
        return [card for card in cards if card.key not in corpus.papers]

    def _saved(self, tenant: str, corpus: Corpus) -> SavedPapers:
        """已经删掉、又没有编号可以找回的不列，从废纸篓恢复以后还在。"""
        cards = (self._card(tenant, corpus, key) for key in corpus.taste.saved())
        return SavedPapers(papers=[self._dressed(corpus, c) for c in cards if c])

    async def _homes(self, corpus: Corpus, cards: Sequence[PaperCard]) -> list[str]:
        """各属于哪个方向；保存、多推与少推都会牵动那个方向。"""
        known = [(card.key, self._material(corpus, card)) for card in cards]
        return await asyncio.to_thread(
            lambda: [direction_of(corpus, key, material) for key, material in known]
        )

    # ---------- 速览 ----------

    async def detail(self, tenant: str, key: str) -> PaperDetail:
        """一篇的速览。手头已经有摘要时立即给出，只有题目时先去取。"""
        corpus = await self._deps.corpus.load(tenant)
        card = self._card(tenant, corpus, key)
        if card is None:
            raise _api_error(404, "没有找到这篇论文", "not_found")
        aid = card.arxiv_id
        filling = self._fill(corpus, aid)
        if filling and not card.abstract and card.key not in corpus.papers:
            await asyncio.wait({filling}, timeout=_PATIENCE)
            card = self._card(tenant, corpus, card.key) or card
        ties = await self._ties(corpus, card)
        related = [
            RelatedPaper(paper=self._dressed(corpus, near), reason=reason)
            for other, reason in ties.papers.items()
            if (near := self._card(tenant, corpus, other))
        ]
        pages = {
            "arxiv": f"https://arxiv.org/abs/{aid}",
            "alphaxiv": f"https://www.alphaxiv.org/abs/{aid}",
        }
        return PaperDetail(
            paper=self._dressed(corpus, card, ties.reasons),
            related=related,
            links=pages if aid else {},
            note=self._note(corpus, card),
        )

    async def _ties(self, corpus: Corpus, card: PaperCard) -> Ties:
        """它和论文库的关系；逐篇比较要花一点时间，放在工作线程里。"""
        if card.key in corpus.papers:
            return await asyncio.to_thread(ties_inside, corpus, card.key)
        material = self._material(corpus, card)
        if material is None:
            return Ties([], {})

        def compare() -> Ties:
            listed = self._shown(card.key)
            return ties_outside(corpus, material, listed.reasons if listed else ())

        return await asyncio.to_thread(compare)

    def _material(self, corpus: Corpus, card: PaperCard) -> Material | None:
        """库外一篇的材料；库内的，和还没有译好的上传文件没有。"""
        if card.key in corpus.papers or not card.arxiv_id:
            return None
        return recall_one(corpus, card, self._sources)

    def _note(self, corpus: Corpus, card: PaperCard) -> str:
        """为什么还没有摘要。"""
        words = _NOTES[corpus.lang]
        if card.abstract or card.key in corpus.papers:
            return ""
        if not card.arxiv_id:
            return words["untranslated"]
        if card.arxiv_id in self._filling:
            return words["waiting"]
        if private(corpus, card.arxiv_id, self._sources):
            return words["private"]
        return words["failed" if self._sources.online else "offline"]

    # ---------- 名片 ----------

    def _card(self, tenant: str, corpus: Corpus, key: str) -> PaperCard | None:
        """这个键指的是哪篇，用手头最新的名片，不联网；认不出时为空。

        同一篇论文换过译本、收进或移出了论文库，用原来的键照样找得到。
        """
        if paper := corpus.papers.get(key):
            return paper.card
        task = self._task(tenant, key.removeprefix("task:"))
        aid = known_id(task.arxiv_id if task else key.removeprefix("arxiv:"))
        if not aid:
            return task
        owned = corpus.owned()
        home = owned.get(f"arxiv:{aid}")
        card = None if home else outside(corpus, aid, self._sources)
        if card:
            home = owned.get(title_key(card.title))
        if home:
            return corpus.papers[home].card
        mark = corpus.taste.papers.get(f"arxiv:{aid}")
        return card or (
            mark.card
            if mark
            else PaperCard(
                key=f"arxiv:{aid}",
                arxiv_id=aid,
                title=(task.title if task else "") or f"arXiv:{aid}",
                published=published_of(aid),
                image=thumbnail(aid),
            )
        )

    def _task(self, tenant: str, tid: str) -> PaperCard | None:
        """还没有译好、或已经删掉的一篇；删掉的上传文件不算。"""
        row = self._deps.store.get(tid) if valid_task_id(tid) else None
        if row is None or row["tenant"] != tenant:
            return None
        aid = normalize_arxiv_id(row["arxiv_id"])[0] if row["arxiv_id"] else ""
        if row["trashed_at"] and not aid:
            return None
        title = row["title"] or row["source_name"] or ""
        return PaperCard(key=f"task:{tid}", task_id=tid, arxiv_id=aid, title=title)

    def _dressed(
        self, corpus: Corpus, card: PaperCard, reasons: Sequence[Reason] = ()
    ) -> PaperCard:
        """发给界面的名片：库外的用中文介绍，库内的补上作者、机构和投稿日期。"""
        if card.key not in corpus.papers:
            told = self._sources.translated(card) if corpus.lang == "zh" else card
            return dressed(corpus, told, reasons)
        known = self._sources.known(card.arxiv_id) if card.arxiv_id else None
        if known:
            card = card.model_copy(
                update={
                    "authors": known.authors,
                    "org": known.org,
                    "published": known.published or card.published,
                    "abstract": card.abstract or known.abstract,
                }
            )
        return dressed(corpus, card, reasons)

    # ---------- 后台取资料 ----------

    def _fill(self, corpus: Corpus, aid: str) -> asyncio.Task[None] | None:
        """把这一篇还缺的资料取来，不能拿去查的不取；同一篇同时只取一次。"""
        if not aid or private(corpus, aid, self._sources):
            return None
        if aid not in self._filling:
            task = asyncio.create_task(self._sources.fill(aid))
            self._filling[aid] = task
            task.add_done_callback(lambda done: self._filled(aid, done))
        return self._filling[aid]

    def _filled(self, aid: str, task: asyncio.Task[None]) -> None:
        self._filling.pop(aid, None)
        if not task.cancelled() and (error := task.exception()):
            # 异常文本可能夹带论文内容，日志只记录类型。
            logger.warning("取论文资料时出错: %s", type(error).__name__)

    async def close(self) -> None:
        """停下还没取完的，下次打开时再取。"""
        tasks = [*self._filling.values()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


__all__ = ["PaperService"]
