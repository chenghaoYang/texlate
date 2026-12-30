"""今日刊的编排与存放：当天读过的不换，用户的反馈立刻见效，断网和出错都说实话。"""

from __future__ import annotations

import asyncio
from dataclasses import replace
from datetime import datetime, timedelta
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any

import pytest
import pytest_asyncio
from explore_library import library, outside, paper, reading, reference

from texlate.core.fs import UnreadableError
from texlate.server.evidence import Pages
from texlate.server.explore import edition as edition_mod
from texlate.server.explore import today as today_mod
from texlate.server.explore.alphaxiv import AlphaXiv
from texlate.server.explore.candidates import Pool
from texlate.server.explore.edition import Moment, Past, opening
from texlate.server.explore.memory import Taste
from texlate.server.explore.originals import Originals
from texlate.server.explore.papers import PaperService
from texlate.server.explore.profile import edit, themes_of
from texlate.server.explore.sources import Sources
from texlate.server.explore.storage import ExploreStore
from texlate.server.explore.today import TodayService
from texlate.server.schemas.blocks import iter_cites
from texlate.server.schemas.explore import ProfileAction

if TYPE_CHECKING:
    from collections.abc import AsyncIterator, Awaitable, Callable
    from pathlib import Path

    from texlate.server.explore.candidates import Report
    from texlate.server.explore.corpus import Corpus, LibraryPaper
    from texlate.server.explore.stories.desk import Draft
    from texlate.server.schemas.explore import Edition, TodayState

#: 周三上午十点：当天的新论文已经公布
_NOW = datetime(2026, 12, 30, 10).astimezone()
_DOUBT = "增益可能主要来自更密的标签，未必来自选择器。"


def _papers() -> list[LibraryPaper]:
    refs = tuple(
        reference(
            f"DraftRoot{i}: Speculative Decoding", f"2504.1000{i}", mentions=9 - i
        )
        for i in range(5)
    )
    return [
        paper("a", "TreeDraft: Trees", "spec", refs=refs, reading=reading()),
        paper("b", "LineDraft: Lines", "spec", refs=refs, reading=reading()),
        paper("c", "NodeDraft: Nodes", "spec", reading=reading(_DOUBT), age=30),
    ]


class Desktop:
    """一台装着小论文库的电脑：时间、论文库和网络都由测试拨动。"""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.corpus = library(*_papers(), groups={})
        self.now = _NOW
        self.saved: dict[str, Any] = {"explore_daily": False, "explore_agent": "claude"}
        self.sources = Sources()
        self.loads: Callable[[], Awaitable[None]] | None = None
        self.start()

    def start(self) -> None:
        """打开应用；再调用一次就是重新启动。"""
        deps = SimpleNamespace(
            root=self.root,
            corpus=SimpleNamespace(load=self._load),
            settings_store=SimpleNamespace(load=lambda: self.saved),
        )
        self.today = TodayService(deps, self.sources)  # ty: ignore[invalid-argument-type] -- 只用到这几样
        self.papers = PaperService(deps, self.sources, self.today.shown)  # ty: ignore[invalid-argument-type] -- 同上

    def clock(self) -> float:
        """服务看到的时间：跟着 ``now`` 走，每看一次过去一毫秒。"""
        self.now += timedelta(milliseconds=1)
        return self.now.timestamp()

    async def _load(self, _tenant: str) -> Corpus:
        if self.loads:
            await self.loads()
        self.corpus.now = self.now.timestamp()
        return self.corpus

    async def read(self, day: str = "") -> TodayState:
        return await self.today.read("local", day)

    async def edition(self) -> Edition:
        state = await self.read()
        assert state.edition is not None
        return state.edition

    async def settled(self) -> TodayState:
        """等后台的事都做完再读。"""
        while (state := await self.read()).job.status == "running":  # noqa: ASYNC110 -- 界面也是这样轮询的
            await asyncio.sleep(0.01)
        return state


@pytest_asyncio.fixture
async def desktop(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[Desktop]:
    async def pages(*_args: object) -> Pages:
        return Pages({3: "TreeDraft is 2x faster than plain decoding."})

    async def no_picture(*_args: object) -> None: ...

    monkeypatch.setenv("TEXLATE_OFFLINE", "1")
    monkeypatch.setattr(Originals, "pages", pages)
    monkeypatch.setattr(today_mod, "picture_of", no_picture)
    machine = Desktop(tmp_path)
    monkeypatch.setattr(today_mod, "time", SimpleNamespace(time=machine.clock))
    yield machine
    await machine.today.close()


@pytest.fixture
def written(monkeypatch: pytest.MonkeyPatch) -> list[object]:
    """每动手写一次故事就多一项。"""
    compose, calls = today_mod.compose, []

    async def counted(*args: Any) -> list[Draft]:  # noqa: ANN401 -- 原样转交
        calls.append(args)
        return await compose(*args)

    monkeypatch.setattr(today_mod, "compose", counted)
    return calls


def _formats(edition: Edition) -> list[str]:
    return [story.format for story in edition.stories]


def _ids(edition: Edition) -> list[str]:
    return [story.id for story in edition.stories]


# ---------- 排一期 ----------


@pytest.mark.asyncio
async def test_first_visit_lays_out_an_issue_from_the_library(desktop: Desktop) -> None:
    state = await desktop.read()
    edition = state.edition
    assert edition is not None
    assert state.job.status == "idle"
    assert (edition.date, state.dates) == ("2026-12-30", ["2026-12-30"])
    assert _formats(edition) == ["cover", "number", "question"]
    assert edition.headline == edition.stories[0].title
    assert edition.sources == ["本机论文库3篇"]
    cited = {key for story in edition.stories for key in story.papers}
    shelved = {key for shelf in edition.shelves for key in shelf.papers}
    assert cited | shelved <= edition.papers.keys()
    assert all(edition.papers[key].reasons for key in shelved)


@pytest.mark.asyncio
async def test_nothing_is_done_again_while_nothing_changed(
    desktop: Desktop, written: list[object]
) -> None:
    first = await desktop.edition()
    desktop.now += timedelta(hours=1)
    desktop.start()
    assert await desktop.edition() == first
    assert len(written) == 1


@pytest.mark.asyncio
async def test_empty_library_has_no_issue(desktop: Desktop) -> None:
    desktop.corpus = library(groups={})
    state = await desktop.read()
    assert (state.edition, state.dates, state.job.status) == (None, [], "idle")


@pytest.mark.asyncio
async def test_chosen_direction_fills_shelves_before_any_paper_is_added(
    desktop: Desktop,
) -> None:
    desktop.corpus = library(groups={})
    assert edit(desktop.corpus, ProfileAction(action="add", name="推理加速"))
    new = [f"2612.0000{i}" for i in range(4)]
    cards = [outside(aid, f"NewDraft{aid[-1]}: Trees", "spec") for aid in new]
    cards.append(outside("2612.00009", "Migration of Birds", "bird"))
    desktop.sources._remember(cards)  # noqa: SLF001 -- 当作联网收集过
    fresh = [card.arxiv_id for card in cards]
    ExploreStore(desktop.root).write("pool", Pool(at=1, filled=1, fresh=fresh))
    edition = await desktop.edition()
    assert edition.stories == []
    (shelf,) = edition.shelves
    assert sorted(shelf.papers) == [f"arxiv:{aid}" for aid in new]
    reason = edition.papers[shelf.papers[0]].reasons[0]
    assert reason.text == "昨天提交，你关注“推理加速”，它研究投机解码"
    assert edition.headline == "“推理加速”近来的新论文"
    assert edition.intro.startswith("先看看“推理加速”近来的新论文和同行在读的。")


# ---------- 同一天里 ----------


@pytest.mark.asyncio
async def test_editing_directions_changes_shelves_but_not_the_stories_being_read(
    desktop: Desktop,
) -> None:
    before = await desktop.edition()
    assert [shelf.kind for shelf in before.shelves] == ["cocited"]
    (theme,) = themes_of(desktop.corpus)
    edit(desktop.corpus, ProfileAction(action="mute", theme_id=theme.id))
    after = await desktop.edition()
    assert after.shelves == []
    assert (_ids(after), after.built_at) == (_ids(before), before.built_at)


@pytest.mark.asyncio
async def test_story_about_a_paper_you_want_less_of_gives_way_and_comes_back(
    desktop: Desktop,
) -> None:
    spare = paper("d", "LeafDraft: Leaves", "spec", reading=reading(), age=40)
    desktop.corpus = library(*_papers(), spare, groups={})
    before = await desktop.edition()
    lead = before.stories[0].papers[0]
    card = desktop.corpus.papers[lead].card
    desktop.corpus.taste.react(card, "less", "")
    after = await desktop.edition()
    assert (_formats(after)[0], after.stories[0].papers[0]) == ("cover", "task:d")
    assert _ids(after)[1:] == _ids(before)[1:]
    desktop.corpus.taste.react(card, "undo", "")
    assert _ids(await desktop.edition()) == _ids(before)


@pytest.mark.asyncio
async def test_hidden_paper_leaves_its_shelf_at_once(desktop: Desktop) -> None:
    (shelf,) = (await desktop.edition()).shelves
    gone = shelf.papers[0]
    desktop.corpus.taste.react(
        outside(gone.removeprefix("arxiv:"), "DraftRoot0"), "hide", ""
    )
    (left,) = (await desktop.edition()).shelves
    assert gone not in left.papers


@pytest.mark.asyncio
async def test_feedback_shapes_the_next_shelves_until_it_is_taken_back(
    desktop: Desktop,
) -> None:
    new = [outside(f"2612.0000{i}", f"NewDraft{i}: Trees", "spec") for i in range(8)]
    video = outside("2612.00011", "Token Pruning for Long Videos", "video")
    wanted = outside("2611.00009", "LongReel: Videos", "video", days=40)
    desktop.sources._remember([*new, video, wanted])  # noqa: SLF001 -- 当作联网收集过
    fresh = [card.arxiv_id for card in (*new, video)]
    ExploreStore(desktop.root).write("pool", Pool(at=1, filled=1, fresh=fresh))
    before = await desktop.edition()
    assert video.key not in before.papers

    await desktop.papers.react("local", [wanted.key], "more")
    after = await desktop.edition()
    assert video.key in {key for shelf in after.shelves for key in shelf.papers}
    assert after.papers[video.key].reasons[0].text == "因为你想多看LongReel这样的"
    # 理由里提到的那篇也有名片，点开理由找得到它。
    assert after.papers[wanted.key].title == wanted.title
    assert _ids(after) == _ids(before)

    await desktop.papers.react("local", [wanted.key], "undo")
    assert (await desktop.edition()).shelves == before.shelves


@pytest.mark.asyncio
async def test_new_paper_only_adds_what_the_issue_was_missing(desktop: Desktop) -> None:
    before = await desktop.edition()
    refs = tuple(reference(f"Root {i}", f"2501.3000{i}") for i in range(4))
    added = [
        paper(key, f"{key.upper()}Bot: Agents", "agent", refs=refs, reading=reading())
        for key in ("x", "y")
    ]
    desktop.corpus = library(*_papers(), *added, groups={})
    after = await desktop.edition()
    assert _formats(after) == ["cover", "number", "question", "versus"]
    assert set(_ids(before)) < set(_ids(after))
    assert after.built_at > before.built_at


@pytest.mark.asyncio
async def test_stories_are_written_again_only_when_their_original_is_replaced(
    desktop: Desktop, written: list[object]
) -> None:
    before = await desktop.edition()
    papers = desktop.corpus.papers
    (lead, *_) = next(s for s in before.stories if s.format == "number").papers
    told = [s for s in before.stories if lead in s.papers]

    # 只重译了一段：修订号变了，原文没变。
    card = papers[lead].card.model_copy(update={"image": "/cover?rev=2"})
    papers[lead] = replace(papers[lead], row={"published_rev": 2}, card=card)
    after = await desktop.edition()
    assert (_ids(after), after.built_at) == (_ids(before), before.built_at)
    assert [s.blocks for s in after.stories] == [s.blocks for s in before.stories]
    assert after.papers[lead].image == "/cover?rev=2"
    assert len(written) == 1

    new = reading(findings=[("速度提升 3 倍", 3, "2x faster")])
    papers[lead] = replace(papers[lead], original="第二版", reading=new)
    after = await desktop.edition()
    assert len(written) > 1
    assert after.built_at > before.built_at
    assert not [story for story in told if story in after.stories]
    # 没有提到它的，读到一半也不会被换掉。
    rest = [story for story in before.stories if story not in told]
    assert rest
    assert all(story in after.stories for story in rest)


def _cited_pages(edition: Edition) -> set[int | None]:
    return {c.page for story in edition.stories for c in iter_cites(story.blocks)}


async def _moved(*_args: object) -> Pages:
    """重新排版以后，那句话从第3页挪到了第4页。"""
    return Pages({4: "TreeDraft is 2x faster than plain decoding."})


def _typeset_again(desktop: Desktop) -> None:
    papers = desktop.corpus.papers
    for key, each in papers.items():
        papers[key] = replace(each, row={"published_rev": 2})


@pytest.mark.asyncio
@pytest.mark.parametrize("later", [0, 1], ids=["today", "an earlier issue"])
async def test_quotes_follow_their_page_when_a_paper_is_typeset_again(
    desktop: Desktop,
    monkeypatch: pytest.MonkeyPatch,
    written: list[object],
    later: int,
) -> None:
    before = await desktop.edition()
    assert _cited_pages(before) == {3}
    desktop.now += timedelta(days=later)
    await desktop.edition()
    drafted = len(written)
    monkeypatch.setattr(Originals, "pages", _moved)
    _typeset_again(desktop)
    after = (await desktop.read("2026-12-30")).edition
    assert after is not None
    assert _cited_pages(after) == {4}
    assert (_ids(after), after.built_at) == (_ids(before), before.built_at)
    assert len(written) == drafted
    desktop.start()
    assert (await desktop.read("2026-12-30")).edition == after


@pytest.mark.asyncio
async def test_page_numbers_wait_until_the_new_original_can_be_read(
    desktop: Desktop, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def unreadable(*_args: object) -> None: ...

    await desktop.edition()
    _typeset_again(desktop)
    monkeypatch.setattr(Originals, "pages", unreadable)
    assert _cited_pages(await desktop.edition()) == {3}
    monkeypatch.setattr(Originals, "pages", _moved)
    assert _cited_pages(await desktop.edition()) == {4}


@pytest.mark.asyncio
async def test_switching_the_language_writes_the_stories_anew(
    desktop: Desktop,
) -> None:
    before = await desktop.edition()
    desktop.corpus = library(*_papers(), groups={}, lang="en")
    after = await desktop.edition()
    assert after.lang == "en"
    assert _formats(after) == ["cover"]
    assert after.stories[0].kicker == "Read this first"
    assert after.built_at > before.built_at


@pytest.mark.asyncio
async def test_rebuilding_swaps_in_whatever_else_can_be_told(desktop: Desktop) -> None:
    before = await desktop.edition()
    after = (await desktop.today.rebuild("local")).edition
    assert after is not None
    stories = dict(zip(_formats(after), after.stories, strict=True))
    old = dict(zip(_formats(before), before.stories, strict=True))
    assert stories["cover"].id != old["cover"].id
    # 库里只有一个可以追问的问题，没有别的可换。
    assert stories["question"].id == old["question"].id


# ---------- 往期 ----------


@pytest.mark.asyncio
async def test_yesterdays_stories_are_not_told_again(desktop: Desktop) -> None:
    before = await desktop.edition()
    desktop.now += timedelta(days=1)
    after = await desktop.edition()
    assert not set(_ids(before)) & set(_ids(after))
    state = await desktop.read("2026-12-30")
    assert state.dates == ["2026-12-31", "2026-12-30"]
    assert state.edition is not None
    assert _ids(state.edition) == _ids(before)


@pytest.mark.asyncio
@pytest.mark.parametrize("day", ["2020-01-01", "yesterday", "../pool"])
async def test_a_day_without_an_issue_is_empty(desktop: Desktop, day: str) -> None:
    state = await desktop.read(day)
    assert state.edition is None
    assert state.dates == ["2026-12-30"]


@pytest.mark.asyncio
async def test_sixty_issues_are_kept(desktop: Desktop) -> None:
    store = ExploreStore(desktop.root)
    for back in range(1, 65):
        day = f"{(_NOW - timedelta(days=back)).date()}"
        store.write(f"editions/{day}", Past(date=day, stories=[], shelves=[]))
    dates = (await desktop.read()).dates
    assert (len(dates), dates[0], dates[-1]) == (60, "2026-12-30", "2026-11-01")


@pytest.mark.asyncio
async def test_unreadable_issue_is_laid_out_again(desktop: Desktop) -> None:
    before = await desktop.edition()
    path = desktop.root / "explore" / "editions" / "2026-12-30.json"
    path.write_text("{", encoding="utf-8")
    assert _formats(await desktop.edition()) == _formats(before)


# ---------- 联网 ----------


class Net:
    """假的收集过程：停在 ``gate`` 上，直到测试放行。"""

    def __init__(self, desktop: Desktop, monkeypatch: pytest.MonkeyPatch) -> None:
        self.gate, self.begun = asyncio.Event(), asyncio.Event()
        self.rounds = 0
        self.connected = True
        self.cards = [
            outside(f"2612.0000{i}", f"NewDraft{i}: Trees", "spec") for i in range(4)
        ]
        self.desktop = desktop
        monkeypatch.delenv("TEXLATE_OFFLINE")
        monkeypatch.setattr(today_mod, "gather", self._gather)
        monkeypatch.setattr(today_mod, "enrich", self._enrich)
        monkeypatch.setattr(today_mod, "trace", self._trace)
        monkeypatch.setattr(today_mod, "lacking", self._lacking)
        reachable = property(lambda _: self.connected)
        monkeypatch.setattr(AlphaXiv, "reachable", reachable)

    @staticmethod
    def _lacking(
        _corpus: Corpus, _groups: object, _sources: object, pool: Pool, since: float
    ) -> bool:
        return pool.filled < since

    async def _gather(
        self,
        corpus: Corpus,
        _themes: object,
        _sources: object,
        old: Pool,
        report: Report,
        **_since: float,
    ) -> Pool:
        self.rounds += 1
        report("arxiv", 0.1)
        self.begun.set()
        await self.gate.wait()
        if not self.connected:
            return old.model_copy()
        self.desktop.sources._remember(self.cards)  # noqa: SLF001 -- 假装联网查到
        return Pool(at=corpus.now, fresh=[card.arxiv_id for card in self.cards])

    async def _enrich(self, *_args: object) -> None: ...

    async def _trace(self, *_args: object) -> bool:
        return False


@pytest.mark.asyncio
async def test_new_papers_join_the_shelves_without_a_new_issue(
    desktop: Desktop, monkeypatch: pytest.MonkeyPatch
) -> None:
    net = Net(desktop, monkeypatch)
    state = await desktop.read()
    before = state.edition
    assert before is not None
    assert [shelf.kind for shelf in before.shelves] == ["cocited"]
    assert (state.job.status, state.job.stage) == ("running", "正在查arXiv上的新论文")
    net.gate.set()
    state = await desktop.settled()
    after = state.edition
    assert after is not None
    assert [shelf.kind for shelf in after.shelves] == ["fresh", "cocited"]
    assert (_ids(after), after.built_at) == (_ids(before), before.built_at)
    assert net.rounds == 1


@pytest.mark.asyncio
async def test_without_a_connection_the_issue_stands_and_it_does_not_insist(
    desktop: Desktop, monkeypatch: pytest.MonkeyPatch
) -> None:
    net = Net(desktop, monkeypatch)
    net.connected = False
    net.gate.set()
    state = await desktop.settled()
    assert (state.job.status, state.job.error) == ("idle", "")
    assert state.edition is not None
    await desktop.settled()
    assert net.rounds == 1
    desktop.now += timedelta(minutes=11)
    await desktop.settled()
    assert net.rounds == 1 + 1


@pytest.mark.asyncio
async def test_asking_for_a_new_issue_tries_the_network_again_at_once(
    desktop: Desktop, monkeypatch: pytest.MonkeyPatch
) -> None:
    desktop.corpus = library(groups={})
    assert edit(desktop.corpus, ProfileAction(action="add", name="推理加速"))
    net = Net(desktop, monkeypatch)
    net.connected = False
    net.gate.set()
    state = await desktop.settled()
    assert (state.edition, state.job.error, net.rounds) == (None, "", 1)
    net.connected = True
    await desktop.today.rebuild("local")
    state = await desktop.settled()
    assert net.rounds == 1 + 1
    assert state.edition is not None
    assert [shelf.kind for shelf in state.edition.shelves] == ["fresh"]


@pytest.mark.asyncio
async def test_looking_for_changes_does_not_hide_how_far_the_collecting_is(
    desktop: Desktop, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def slow() -> None:
        await asyncio.sleep(60)

    net = Net(desktop, monkeypatch)
    await desktop.read()
    await net.begun.wait()
    desktop.loads = slow
    monkeypatch.setattr(today_mod, "_PATIENCE", 0.01)
    job = (await desktop.read()).job
    assert (job.stage, job.progress) == ("正在查arXiv上的新论文", 0.1)


@pytest.mark.asyncio
async def test_progress_only_moves_forward_while_shelves_are_filled_twice(
    desktop: Desktop, monkeypatch: pytest.MonkeyPatch
) -> None:
    net, seen = Net(desktop, monkeypatch), []

    async def enrich(_ids: object, _sources: object, report: Report) -> None:
        report("details", 0.7)
        seen.append((await desktop.read()).job)

    async def trace(_corpus: object, _sources: object, report: Report) -> bool:
        report("references", 0.85)
        seen.append((await desktop.read()).job)
        return True

    monkeypatch.setattr(today_mod, "enrich", enrich)
    monkeypatch.setattr(today_mod, "trace", trace)
    net.gate.set()
    await desktop.settled()
    assert [job.stage for job in seen] == [
        "正在补全入围论文的资料",
        "正在核对你的论文引用了谁",
        "正在补全入围论文的资料",
    ]
    assert [job.progress for job in seen] == [0.7, 0.85, 0.85]


@pytest.mark.asyncio
async def test_restart_in_the_middle_of_collecting_starts_over(
    desktop: Desktop, monkeypatch: pytest.MonkeyPatch
) -> None:
    net = Net(desktop, monkeypatch)
    while not net.rounds:
        assert (await desktop.read()).job.status == "running"
    await desktop.today.close()
    desktop.start()
    net.gate.set()
    assert (await desktop.settled()).job.status == "idle"
    assert net.rounds == 1 + 1


# ---------- 出错 ----------


@pytest.mark.asyncio
async def test_a_reading_list_that_cannot_be_read_right_now_is_not_replaced(
    desktop: Desktop,
) -> None:
    for key in ("task:a", "task:b"):
        await desktop.papers.react("local", [key], "save")
    kept = desktop.root / "explore" / "taste.json"
    kept.chmod(0)
    with pytest.raises(UnreadableError, match="一时读不出来"):
        await desktop.papers.react("local", ["task:c"], "more")
    kept.chmod(0o600)
    after = ExploreStore(desktop.root).kept(Taste, "taste")
    assert after.saved() == ["task:b", "task:a"]


@pytest.mark.asyncio
async def test_failure_is_admitted_and_earlier_issues_stay_readable(
    desktop: Desktop, monkeypatch: pytest.MonkeyPatch
) -> None:
    await desktop.edition()

    async def broken(*_args: object) -> None:
        raise RuntimeError

    with monkeypatch.context() as patch:
        patch.setattr(today_mod, "compose", broken)
        desktop.now += timedelta(days=1)
        state = await desktop.read()
    assert (state.job.status, state.job.error) == ("error", "编排时出了错。")
    assert state.edition is not None
    assert state.edition.date == "2026-12-30"
    state = await desktop.read()
    assert (state.job.status, state.dates[0]) == ("idle", "2026-12-31")


@pytest.mark.asyncio
@pytest.mark.parametrize("left", [_papers(), []], ids=["unchanged", "emptied"])
async def test_a_failure_is_forgotten_once_a_later_try_goes_well(
    desktop: Desktop, written: list[object], left: list[LibraryPaper]
) -> None:
    async def broken() -> None:
        raise RuntimeError

    before = await desktop.edition()
    desktop.loads = broken
    state = await desktop.read()
    assert (state.job.status, state.edition) == ("error", before)
    desktop.loads, desktop.corpus = None, library(*left, groups={})
    assert (await desktop.read()).job.status == "idle"
    assert len(written) == 1


@pytest.mark.asyncio
async def test_slow_layout_reports_progress_instead_of_blocking(
    desktop: Desktop, monkeypatch: pytest.MonkeyPatch
) -> None:
    gate = asyncio.Event()

    async def wait() -> None:
        await gate.wait()

    desktop.loads = wait
    monkeypatch.setattr(today_mod, "_PATIENCE", 0.01)
    state = await desktop.read()
    assert (state.edition, state.job.status) == (None, "running")
    assert state.job.stage == "正在从你的论文库里找今天的话题"
    gate.set()
    assert (await desktop.settled()).edition is not None


# ---------- 开篇 ----------


def _story(teaser: str) -> Any:  # noqa: ANN401 -- 开篇只看题目与预告
    return SimpleNamespace(title="封面题目", teaser=teaser)


@pytest.mark.parametrize(
    ("moment", "said"),
    [
        ({}, "先读甲，再想想乙。"),
        ({"due": 9}, "先读甲，再想想乙。今天的新论文9点后公布。"),
        ({"quiet": True}, "周末没有新论文，先读甲，再想想乙。"),
        ({"away": 5}, "这几天攒下的，先读甲，再想想乙。"),
    ],
    ids=["weekday", "before the announcement", "weekend", "after some days away"],
)
def test_opening_says_what_to_read_and_what_day_it_is(
    moment: dict[str, Any], said: str
) -> None:
    when = Moment(day="2026-12-30", at=1, **moment)
    stories = [_story("读甲"), _story("想想乙")]
    assert opening(stories, [], when, "zh") == ("封面题目", said)


def test_material_counts_group_their_digits() -> None:
    desk: Any = SimpleNamespace(
        lang="zh",
        corpus=SimpleNamespace(papers=range(20)),
        material=SimpleNamespace(
            fresh=range(1053), heat={"hot": ["a", "b"], "likes": ["b"]}
        ),
    )
    said = ["本机论文库20篇", "arXiv新论文1,053篇", "alphaXiv榜单2篇"]
    assert edition_mod._sources(desk) == said  # noqa: SLF001 -- 只看这一行怎么写
