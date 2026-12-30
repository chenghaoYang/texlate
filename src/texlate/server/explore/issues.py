"""各期今日刊的编排与存放，一天一份，存在 ``explore/editions/<日期>.json``。

同一天里材料变了只补不换：读过的故事都还在，编号也不变；论文换了原文，用户自己要求重排，或者
助手写好了一期，才换掉。什么时候排、什么时候联网由 ``today`` 安排。
"""

from __future__ import annotations

import asyncio
import json
import time
from collections import Counter
from contextlib import suppress
from dataclasses import replace
from datetime import date, datetime
from hashlib import blake2b
from typing import TYPE_CHECKING, Final

from texlate.server.explore.arrivals import announcement
from texlate.server.explore.candidates import Pool, match_topics, recall, searches
from texlate.server.explore.compose import compose, running_order
from texlate.server.explore.edition import (
    Issue,
    Moment,
    Past,
    file,
    lay_out,
    presented,
    repage,
    reset,
    stands,
    told,
)
from texlate.server.explore.editor.chief import Assignment
from texlate.server.explore.originals import Originals
from texlate.server.explore.profile import themes_of
from texlate.server.explore.rank import Judge
from texlate.server.explore.reasons import Explainer
from texlate.server.explore.shelves import shelves
from texlate.server.explore.storage import ExploreStore
from texlate.server.explore.stories.desk import Desk
from texlate.server.explore.stories.picture import picture_of
from texlate.server.explore.stories.proof import read_originals

if TYPE_CHECKING:
    from collections.abc import Callable, Collection, Mapping, Sequence

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.edition import Filed, Told
    from texlate.server.explore.editor.chief import Copy
    from texlate.server.explore.sources import Sources
    from texlate.server.explore.stories.desk import Draft, Format
    from texlate.server.routers.deps import AppDeps

_FOLDER: Final = "editions"
_POOL: Final = "pool"
#: 往期留这么多份
_KEPT: Final = 60
#: 讲过的事隔这么多天才再讲；封面隔得久一些，登出来又换掉的多半没人看过，隔几天就行
_REST, _COVER_REST, _GLIMPSED = 14, 30, 3
#: 书架上近这么多期出现过、还没点开的，往后放
_LATELY: Final = 7


class Issues:
    """只能在事件循环线程里使用；``update`` 与 ``adopt`` 由调用方排队，不同时做。"""

    def __init__(self, deps: AppDeps, sources: Sources) -> None:
        """只记下依赖。"""
        self._deps, self._sources = deps, sources
        self._store = ExploreStore(deps.root)

    # ---------- 存放 ----------

    def dates(self) -> list[str]:
        """出过的各期，新的在前。"""
        names = self._store.names(_FOLDER)
        return [name.rpartition("/")[2] for name in reversed(names)]

    def read(self, day: str) -> Issue | None:
        """某一天的一期；没有这一期，或日期写得不对时为空。"""
        with suppress(ValueError):
            date.fromisoformat(day)
            return self._store.read(Issue, f"{_FOLDER}/{day}")
        return None

    def pool(self) -> Pool:
        """上次联网收集到的。"""
        return self._store.read(Pool, _POOL) or Pool()

    def stock(self, pool: Pool) -> None:
        """记下这一轮收集到的。"""
        self._store.write(_POOL, pool)

    def _save(self, issue: Issue, pool: Pool) -> None:
        self.stock(pool)
        self._store.write(f"{_FOLDER}/{issue.date}", issue)
        for name in self._store.names(_FOLDER)[:-_KEPT]:
            self._store.delete(name)

    async def follow(self, corpus: Corpus, day: str) -> None:
        """这一期引到的论文重新排过版时，把引文的页码改对。"""
        issue = self.read(day)
        late = reset(issue, corpus) if issue else set[str]()
        if not late:
            return
        found = await read_originals(Originals(self._deps), corpus, late)
        # 这会儿读不出来的留着，下次打开再改。
        pages = {key: each for key, each in found.items() if each.pages}
        # 读原文的工夫里这一期可能又补了几则，以现在存着的为准。
        if pages and (issue := self.read(day)):
            repage(issue, corpus, pages)
            self._store.write(f"{_FOLDER}/{day}", issue)

    # ---------- 本机编排 ----------

    async def update(
        self, corpus: Corpus, reach: Callable[[float], None], *, renew: bool = False
    ) -> Issue | None:
        """排好今天的一期；材料没变时原样给出，没有论文、也没有选过方向时无从排起。

        ``reach`` 收到做到了几成；``renew`` 为真时换一批故事。
        """
        if not (corpus.papers or corpus.profile.wanted()):
            return None
        moment, pool = _moment(corpus), self.pool()
        material = _material(corpus, pool)
        basis = _basis(corpus, material, moment.due)
        old = self.read(moment.day)
        # 助手写好的一期不跟着界面换语言：重写要再花一次额度，由用户自己点。
        foreign = old and old.agent and old.lang != corpus.lang
        if old and (old.basis == basis or foreign) and not renew:
            return old
        reach(0.2)
        past = self._past(moment.day)
        desk = await self.desk(corpus, pool, _seen(corpus, past))
        if old and old.material == material and not renew:
            stories = old.stories
        else:
            stories = await self._stories(desk, old, moment, past, renew=renew)
        reach(0.8)
        moment = replace(moment, away=_away(moment.day, past))
        issue = await asyncio.to_thread(_finish, desk, stories, moment, pool.at, old)
        issue.material, issue.basis = material, basis
        if old and _same(old, issue):
            # 只是书架变了，正在看的人不必换一期。
            issue.built_at = old.built_at
        self._save(issue, pool)
        return issue

    async def _stories(
        self,
        desk: Desk,
        old: Issue | None,
        moment: Moment,
        past: Sequence[Past],
        *,
        renew: bool,
    ) -> list[Filed]:
        """留下今天已经排好的，只补缺的版式；要求换一批时，换得出新的才换。

        助手写的一期只补它自己有的几种版式，换一批时则全部换成本机编排的。
        """
        kept: list[Filed] = []
        if old and old.lang == desk.lang:
            kept = [story for story in old.stories if stands(story, desk.corpus)]
        known = {each.about for each in _told(moment.day, past)}
        known |= {story.about for story in kept}
        order = running_order(quiet=moment.quiet)
        if renew:
            kept = [story for story in kept if story.by == "local"]
        elif old and old.agent:
            order = tuple(dict.fromkeys(story.format for story in old.stories))
        have: list[Filed] = []
        if old and not renew:
            # 用户不想看的几则这会儿登不出来，也要有别的补上。
            left = old.model_copy(update={"stories": kept})
            have = presented(left, desk.corpus).stories
        missing = [kind for kind in order if kind not in {s.format for s in have}]
        fresh = await self._compose(desk, missing, known, have)
        if renew:
            made = {story.format for story in fresh}
            kept = [story for story in kept if story.format not in made]
        return sorted([*kept, *fresh], key=lambda story: order.index(story.format))

    async def _compose(
        self,
        desk: Desk,
        kinds: Sequence[Format],
        known: Collection[str],
        have: Sequence[Filed],
    ) -> list[Filed]:
        """编出这几种版式的故事，不讲 ``known`` 里讲过的，主角也不和 ``have`` 里的重。"""
        leads = {key for story in have for key in story.leads}
        drafts = await compose(Originals(self._deps), desk, kinds, known, leads)
        return list(await asyncio.gather(*(self._file(desk, each) for each in drafts)))

    async def _file(self, desk: Desk, draft: Draft) -> Filed:
        if draft.figure_of:
            picture = await picture_of(self._deps, desk.corpus, draft.figure_of)
            if picture:
                draft.blocks.insert(1, picture)
        return await asyncio.to_thread(file, desk, draft)

    # ---------- 助手撰写 ----------

    async def assign(self, corpus: Corpus, *, again: bool) -> tuple[Desk, Assignment]:
        """请助手写今天这一期要交代的：材料、日子，近来讲过什么。

        ``again`` 为真时，今天已经写过的几则也算讲过。
        """
        moment = _moment(corpus)
        past = self._past(moment.day)
        moment = replace(moment, away=_away(moment.day, past))
        known = _told(moment.day, past)
        if again and (issue := self.read(moment.day)):
            mine = [told(story) for story in issue.stories if story.by == "agent"]
            known = [*mine, *known]
        desk = await self.desk(corpus, self.pool(), _seen(corpus, past))
        return desk, Assignment(moment, known)

    async def adopt(self, corpus: Corpus, copy: Copy, day: str) -> bool:
        """换上助手写好的一期，没写成的几则用本机编排的顶上。

        写的工夫里换了原文的论文，讲到它的那几则不登；一则也用不上，或者界面换了语言，返回假。
        """
        written = [story for story in copy.stories if stands(story, corpus)]
        old, moment, pool = self.read(day), _moment(corpus), self.pool()
        if not written or old is None or copy.lang != corpus.lang:
            return False
        past = self._past(day)
        desk = await self.desk(corpus, pool, _seen(corpus, past))
        spare = await self._spare(desk, copy.order, written, old, past)
        stories = sorted(
            [*written, *spare], key=lambda story: copy.order.index(story.format)
        )
        base = old.model_copy(
            update={"agent": copy.agent, "model": copy.model, "lead": copy.lead}
        )
        issue = await asyncio.to_thread(
            _finish, desk, stories, replace(moment, day=day), pool.at, base
        )
        issue.material = _material(corpus, pool)
        issue.basis = _basis(corpus, issue.material, moment.due)
        self._save(issue, pool)
        return True

    async def _spare(
        self,
        desk: Desk,
        order: Sequence[Format],
        written: Sequence[Filed],
        old: Issue,
        past: Sequence[Past],
    ) -> list[Filed]:
        """助手没写成的版式：先用今天本机排好的，主角和写好的几则重了就另编一则。"""
        lost = {*order} - {story.format for story in written}
        leads = {key for story in written for key in story.leads}
        ready = [
            story
            for story in old.stories
            if story.by == "local"
            and story.format in lost
            and leads.isdisjoint(story.leads)
            and stands(story, desk.corpus)
        ]
        lost -= {story.format for story in ready}
        known = {each.about for each in (*_told(old.date, past), *old.stories)}
        have = [*written, *ready]
        return [*ready, *await self._compose(desk, sorted(lost), known, have)]

    # ---------- 材料 ----------

    async def desk(
        self, corpus: Corpus, pool: Pool, shown: Mapping[str, int] | None = None
    ) -> Desk:
        """摊开材料；词表匹配与打分较慢，放在工作线程里。"""
        material = recall(corpus, pool, self._sources)

        def prepare() -> Desk:
            match_topics(pool, material)
            themes = themes_of(corpus)
            judge = Judge(corpus, themes, material, today=corpus.today, shown=shown)
            return Desk(corpus, themes, material, judge, Explainer(corpus, themes))

        return await asyncio.to_thread(prepare)

    def _past(self, today: str) -> list[Past]:
        """今天以前、还需要记着讲过什么的几期，新的在前。"""
        names = [n for n in self._store.names(_FOLDER) if n < f"{_FOLDER}/{today}"]
        found = (self._store.read(Past, name) for name in reversed(names))
        return [
            past for past in found if past and _days(past.date, today) <= _COVER_REST
        ]


def _moment(corpus: Corpus) -> Moment:
    """这份论文库是哪一天看的，那天有没有新论文、公布了没有。"""
    now = datetime.fromtimestamp(corpus.now).astimezone()
    soon = announcement(now.date())
    return Moment(
        day=str(now.date()),
        at=time.time(),
        quiet=soon is None,
        due=soon.hour if soon and soon > now else None,
    )


def _days(earlier: str, later: str) -> int:
    return (date.fromisoformat(later) - date.fromisoformat(earlier)).days


def _away(today: str, past: Sequence[Past]) -> int:
    """离上一期隔了几天。"""
    return _days(past[0].date, today) if past else 1


def _finish(
    desk: Desk,
    stories: list[Filed],
    moment: Moment,
    checked: float,
    base: Issue | None,
) -> Issue:
    taken = {key for story in stories for key in story.leads}
    rows = shelves(desk, taken, quiet=moment.quiet, checked=checked)
    issue = lay_out(desk, stories, rows, moment, base)
    issue.queries = searches(desk.themes)
    return issue


def _same(old: Issue, new: Issue) -> bool:
    """故事一则没变，语言也没变。"""
    return old.lang == new.lang and old.stories == new.stories


def _told(today: str, past: Sequence[Past]) -> list[Told]:
    """近来讲过的事，近的在前。"""
    found: list[Told] = []
    for each in past:
        age = _days(each.date, today)
        found += [
            story
            for story in each.stories
            if age <= (_COVER_REST if story.format == "cover" else _REST)
        ]
        found += each.earlier if age <= _GLIMPSED else []
    return found


def _seen(corpus: Corpus, past: Sequence[Past]) -> Counter[str]:
    """近几期的书架上各篇出现过几次；点开过的不算。"""
    marks = corpus.taste.papers
    return Counter(
        key
        for each in past[:_LATELY]
        for shelf in each.shelves
        for key in shelf.papers
        if key not in marks or not marks[key].opened_at
    )


def _material(corpus: Corpus, pool: Pool) -> str:
    """故事所依据的材料：论文和精读、联网收集到的，去掉用户不想看的。"""
    papers = [
        (p.key, p.original, p.reading.finished_at if p.reading else 0)
        for p in corpus.papers.values()
    ]
    return _digest(corpus.lang, papers, pool.filled, sorted(corpus.taste.unwanted()))


def _basis(corpus: Corpus, material: str, due: int | None) -> str:
    """排一期所依据的一切；点开过哪篇候选不算，免得回来时书架已经换了样。"""
    papers = corpus.papers.values()
    last = max(papers, key=lambda p: (max(p.opened, p.added), p.key), default=None)
    marks = [
        (key, mark.taste, mark.hidden, bool(mark.saved_at))
        for key, mark in corpus.taste.papers.items()
    ]
    directions = {
        key: each.model_dump(exclude={"hue"})
        for key, each in corpus.profile.directions.items()
    }
    homes = [(paper.key, paper.group_id) for paper in papers]
    focus = last.key if last else ""
    return _digest(material, due, homes, corpus.groups, focus, marks, directions)


def _digest(*parts: object) -> str:
    text = json.dumps(parts, ensure_ascii=False)
    return blake2b(text.encode(), digest_size=12).hexdigest()


__all__ = ["Issues"]
