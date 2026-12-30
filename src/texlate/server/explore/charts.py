"""榜单：alphaXiv 的名次，加上每篇和论文库的关系。

已经在库里的换成库里的名片，点开就是阅读页；其余的写出和你的哪篇论文、哪个方向有关，
与今日的书架用同一套算法。说不出具体关系的不写，名次也不因此改变。
"""

from __future__ import annotations

import asyncio
from dataclasses import replace
from datetime import datetime
from typing import TYPE_CHECKING, Final

from texlate.server.explore.alphaxiv import id_of
from texlate.server.explore.candidates import Pool, recall
from texlate.server.explore.cards import dressed
from texlate.server.explore.facts import age_of
from texlate.server.explore.profile import themes_of
from texlate.server.explore.rank import Judge
from texlate.server.explore.reasons import Explainer
from texlate.server.library_index import title_key
from texlate.server.schemas.explore import Reason

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence
    from datetime import date

    from texlate.server.explore.candidates import Material
    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.facts import Candidate
    from texlate.server.explore.sources import Sources
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.discover import Chart, FeedInterval, FeedSort
    from texlate.server.schemas.explore import PaperCard

#: 离一个方向有它自己论文的一半近，才说属于它；说得出和哪篇有关的，沾边就算。
#: 在真实论文库上对着两页热门榜定的，再低就混进机器人和仿真
_WITHIN, _TOUCHING = 0.5, 0.25
_BELONGS: Final = {"zh": "属于“{}”", "en": "In {}"}
#: 名次自己会说，不必再说一遍热度
_ASIDE: Final = {"trending"}
#: 站方的中文题目多半在提交两个月以后才有
_TRANSLATED_DAYS = 60


class Charts:
    """只能在事件循环线程里使用。"""

    def __init__(self, deps: AppDeps, sources: Sources) -> None:
        """只记下依赖。"""
        self._deps, self._sources = deps, sources
        self._filling: asyncio.Task[None] | None = None

    async def page(
        self,
        tenant: str,
        sort: FeedSort,
        interval: FeedInterval,
        page: int,
        topics: Iterable[str],
    ) -> Chart | None:
        """一页榜单，写明和这位用户的论文有什么关系；从没取到过时为空。"""
        chart = await self._sources.chart(sort, interval, page, topics)
        if chart is None:
            return None
        corpus = await self._deps.corpus.load(tenant)
        today = datetime.fromtimestamp(corpus.now).astimezone().date()
        ids = [id_of(card) for card in chart.papers]
        material = recall(corpus, Pool(fresh=ids), self._sources, only=ids)
        self._fill(chart.papers, today)
        return await asyncio.to_thread(related, corpus, chart, material, today)

    async def close(self) -> None:
        """停下后台的补全；已经查到的都存好了。"""
        if self._filling:
            self._filling.cancel()
            await asyncio.gather(self._filling, return_exceptions=True)

    def _fill(self, cards: Sequence[PaperCard], today: date) -> None:
        """在后台补上参考文献和中文题目，下次打开时关系更全。

        一次只问一篇，用户接着翻榜不必排队；翻到别的榜，就先补那一张。
        """
        if self._filling:
            self._filling.cancel()

        async def fill() -> None:
            for card in cards:
                if not card.arxiv_id:
                    continue
                await self._sources.references(card.arxiv_id)
                if (age_of(card, today) or 0) >= _TRANSLATED_DAYS:
                    await self._sources.describe(card.arxiv_id)

        self._filling = asyncio.create_task(fill())


def related(corpus: Corpus, chart: Chart, material: Material, today: date) -> Chart:
    """同一页榜单，名片带上关系。``material`` 里要有这一页全部库外论文。

    逐篇匹配词表约需几百毫秒，因此在工作线程里做。
    """
    themes = themes_of(corpus)
    judge = Judge(corpus, themes, material, today=today)
    explainer = Explainer(corpus, themes)
    heard = {theme.id: theme for theme in themes if not theme.muted}
    home = {key: theme.hue for theme in themes for key in theme.papers}
    hues: dict[str, int] = {}
    owned, unwanted = corpus.owned(), corpus.taste.unwanted()

    def reasons(each: Candidate) -> list[Reason]:
        theme = heard.get(each.theme)
        if theme is None or each.card.key in unwanted or each.fit < _TOUCHING:
            return []
        # 榜单自己写着是近几天的，理由里不再说哪天提交
        undated = replace(each, age=None)
        found = explainer.of(undated, "cocited", "similar", "feedback")
        if kept := [reason for reason in found if reason.kind not in _ASIDE]:
            return kept
        if each.fit < _WITHIN:
            return []
        text = _BELONGS[corpus.lang].format(theme.name)
        nearest = [each.near] if each.near in theme.papers else []
        return [Reason(kind="theme", text=text, papers=nearest)]

    def dress(card: PaperCard) -> PaperCard:
        mine = owned.get(card.key) or owned.get(title_key(card.title))
        if mine:
            if mine in home:
                hues[mine] = home[mine]
            heat = card.model_dump(include={"views", "likes", "stars", "citations"})
            return dressed(corpus, corpus.papers[mine].card.model_copy(update=heat))
        each = judge.of(id_of(card))
        if found := reasons(each):
            hues[each.card.key] = heard[each.theme].hue
        return dressed(corpus, each.card, found)

    papers = [dress(card) for card in chart.papers]
    mentioned = {
        key for card in papers for reason in card.reasons for key in reason.papers
    }
    return chart.model_copy(
        update={
            "papers": papers,
            "themes": [theme.name for theme in heard.values()],
            "hues": hues,
            "library": {key: _mine(corpus, key) for key in sorted(mentioned)},
        }
    )


def _mine(corpus: Corpus, key: str) -> PaperCard:
    """理由里提到的一篇：在库里，或在稍后读里。"""
    paper = corpus.papers.get(key)
    return dressed(corpus, paper.card if paper else corpus.taste.papers[key].card)


__all__ = ["Charts", "related"]
