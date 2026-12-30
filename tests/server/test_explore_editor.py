"""请助手编一期：选题单上有什么，定下的题目合不合规矩，备的料找不找得到出处。"""

from __future__ import annotations

from types import SimpleNamespace
from typing import TYPE_CHECKING, Any

import pytest
from editor_kit import Assistant, topic
from explore_library import Shelf, library, outside, paper, reading
from story_kit import AGAINST, STEPS, cards_of, desk_of, pair, teller

from texlate.server.evidence import Pages
from texlate.server.explore.edition import Moment, Told
from texlate.server.explore.editor import dossier as dossier_module
from texlate.server.explore.editor.dossier import Archive
from texlate.server.explore.editor.lineup import Topic, choose
from texlate.server.explore.editor.menu import menu_of
from texlate.server.explore.editor.prompt import writing_prompt
from texlate.server.explore.memory import Taste
from texlate.server.local_agents import AgentError
from texlate.server.schemas.explore import PaperFigure

if TYPE_CHECKING:
    from collections.abc import Sequence
    from pathlib import Path

    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.editor.dossier import Dossier
    from texlate.server.explore.editor.lineup import Lineup
    from texlate.server.explore.editor.menu import Menu
    from texlate.server.explore.stories.desk import Desk

WEDNESDAY = Moment(day="2026-12-30", at=0)
SEEN = Told(
    format="cover", about="task:a", title="上次讲的那件事", papers=["task:a", "task:z"]
)


def _papers() -> list[LibraryPaper]:
    return [
        *pair(),
        paper("c", "NodeDraft: Nodes", "spec", reading=reading(), age=3),
        paper("d", "BirdMap: Birds", "bird", age=400),
    ]


def _desk(**state: Any) -> Desk:  # noqa: ANN401 -- 转交语料的可选字段
    news = outside("2612.00001", "LeafDraft: Leaves", "spec", days=2)
    corpus = library(*_papers(), groups=state.pop("groups", {}), **state)
    return Shelf([news]).desk(corpus)


def _menu(desk: Desk, moment: Moment = WEDNESDAY, *told: Told) -> Menu:
    return menu_of(desk, moment, told)


# ---------- 选题单 ----------


def test_the_menu_lists_the_library_and_the_news() -> None:
    menu = _menu(_desk())
    listed = {*menu.papers.values()}
    assert {"task:a", "task:b", "task:c", "task:d", "arxiv:2612.00001"} <= listed
    news = menu.text.partition("<近10天的新论文, 只有摘要>")[2]
    assert "LeafDraft" in news.partition("\n<")[0]
    # 每篇只编一个代号，正文里提到的代号都查得到。
    assert len(menu.papers) == len(listed)


def test_the_menu_says_what_kind_of_day_it_is() -> None:
    desk = _desk()
    opening = _menu(desk).text.splitlines()[0]
    assert opening == "今天是2026-12-30, 星期三。今天的新论文已经公布。"
    early = _menu(desk, Moment(day="2026-12-30", at=0, due=9)).text.splitlines()[0]
    assert "今天的新论文9点后才公布" in early
    away = Moment(day="2027-01-02", at=0, quiet=True, away=6)
    opening = _menu(desk, away).text.splitlines()[0]
    assert "这两天没有新论文公布" in opening
    assert "上次打开这份日报是6天前" in opening


def test_the_menu_leaves_out_what_the_reader_does_not_want() -> None:
    taste = Taste()
    taste.react(_papers()[2].card, "less", "")
    assert "task:c" not in _menu(_desk(taste=taste)).papers.values()


def test_what_ran_lately_is_named_so_it_is_not_told_again() -> None:
    menu = _menu(_desk(), WEDNESDAY, SEEN, SEEN)
    ran = menu.text.partition("<近来登过的, 不要重复>\n")[2]
    code = next(code for code, key in menu.papers.items() if key == "task:a")
    # 登了几天只列一次；已经不在单子上的论文没有代号可写。
    assert ran == f"上次讲的那件事 | {code}"


def test_clues_point_at_papers_on_the_menu(tmp_path: Path) -> None:
    desk = desk_of(teller(tmp_path, *STEPS), cards=cards_of(*STEPS))
    menu = _menu(desk)
    clue = next(each for each in menu.clues.values() if each.format == "thread")
    assert {*clue.papers} <= {*menu.papers.values()}
    assert f"[一条脉络] {clue.title}" in menu.text


# ---------- 定题 ----------


async def _choose(
    monkeypatch: pytest.MonkeyPatch,
    desk: Desk,
    *lines: Any,  # noqa: ANN401 -- 助手的各行
    told: Sequence[Told] = (),
    today: str | None = "两篇省的不是同一笔账。",
) -> Lineup:
    assistant = Assistant(monkeypatch)
    assistant.topics = [*lines, *([] if today is None else [{"today": today}])]
    return await choose(desk, menu_of(desk, WEDNESDAY, told), told, "claude")


GOOD = (
    topic("number", "TreeDraft"),
    topic("question", "LineDraft"),
    topic("cover", "NodeDraft", "LineDraft"),
)


@pytest.mark.asyncio
async def test_the_cover_comes_first_whatever_the_order(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    lineup = await _choose(monkeypatch, _desk(), *GOOD)
    assert [each.format for each in lineup.topics] == ["cover", "number", "question"]
    assert lineup.topics[0].papers == ("task:c", "task:b")
    assert lineup.today == "两篇省的不是同一笔账。"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "bad",
    [
        topic("essay", "NodeDraft"),
        topic("number", "NodeDraft"),
        topic("versus", "NodeDraft"),
        topic("versus", "LeafDraft", "MissingDraft"),
        topic("thread", "TreeDraft", "LineDraft"),
        topic("primer", "NodeDraft", "TreeDraft"),
        topic("gap", "NodeDraft", "BirdMap"),
        topic("versus", "TreeDraft", "NodeDraft"),
        topic("versus", "NodeDraft", "BirdMap", point=""),
        "{坏掉的一行}\n",
    ],
    ids=[
        "no such kind",
        "a second number",
        "only one side",
        "unknown paper",
        "too short a thread",
        "already in the library",
        "a gap nobody counted",
        "the same lead twice",
        "nothing to argue",
        "garbled",
    ],
)
async def test_topics_that_break_the_rules_are_left_out(
    monkeypatch: pytest.MonkeyPatch,
    bad: Any,  # noqa: ANN401 -- 一行题目，或写坏的一行
) -> None:
    lineup = await _choose(monkeypatch, _desk(), *GOOD, bad)
    assert [each.format for each in lineup.topics] == ["cover", "number", "question"]


@pytest.mark.asyncio
async def test_a_topic_told_lately_is_not_chosen_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    told = Told(format="cover", about="cover task:b task:c")
    with pytest.raises(AgentError, match="没有选出够写一期的题目"):
        await _choose(monkeypatch, _desk(), *GOOD, told=[told])


@pytest.mark.asyncio
async def test_choosing_must_reach_the_closing_line(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with pytest.raises(AgentError, match="Claude Code没有定完题目就停了"):
        await _choose(monkeypatch, _desk(), *GOOD, today=None)


@pytest.mark.asyncio
async def test_an_opening_with_a_number_nobody_can_check_is_dropped(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    lineup = await _choose(monkeypatch, _desk(), *GOOD, today="一篇快了2.8倍。")
    assert lineup.today == ""


def test_a_pair_is_the_same_story_whichever_comes_first() -> None:
    one = Topic("versus", ("arxiv:2612.00001", "task:a"), "谁更省")
    other = Topic("versus", ("task:a", "arxiv:2612.00001"), "谁更省")
    assert one.about() == other.about() == "versus task:a arxiv:2612.00001"


def test_the_paper_a_story_is_about_can_only_lead_once() -> None:
    assert Topic("cover", ("task:a", "task:b"), "").leads == ("task:a",)
    assert Topic("versus", ("task:a", "task:b"), "").leads == ("task:a", "task:b")
    assert Topic("thread", ("task:a", "task:b", "task:c"), "").leads == ()


# ---------- 备料 ----------

_PAGES = {
    "task:a": Pages(
        {
            2: "We draft a whole tree of tokens. The tree adapts to the context.",
            3: f"The tree wins on code by a wide margin. {AGAINST[1]} [7].",
        }
    ),
    "task:b": Pages({4: "LineDraft drafts one line at a time to save memory."}),
}


async def _gather(
    monkeypatch: pytest.MonkeyPatch,
    desk: Desk,
    chosen: Topic,
    pages: dict[str, Pages] | None = None,
) -> Dossier | None:
    held = _PAGES if pages is None else pages

    async def originals(item: LibraryPaper) -> Pages | None:
        return held.get(item.key)

    async def pictures(_deps: object, task_id: str) -> list[PaperFigure]:
        caption = "Overview of the tree." if task_id == "a" else ""
        return [
            PaperFigure(
                id="fig-1",
                label="1",
                caption=caption,
                caption_zh="",
                seq=None,
                after_seq=None,
                images=[],
            )
        ]

    monkeypatch.setattr(dossier_module, "paper_figures", pictures)
    archive = Archive(None, SimpleNamespace(pages=originals), desk)  # ty: ignore[invalid-argument-type] -- 只用到这两样
    return await archive.gather(chosen)


@pytest.mark.asyncio
async def test_the_writer_gets_numbered_sentences_of_the_papers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    chosen = Topic("cover", ("task:a", "task:b"), "一次猜一棵树更划算", ("tree",))
    found = await _gather(monkeypatch, _desk(), chosen)
    assert found
    text = writing_prompt(found, ["另一则的角度"])
    assert "论文1 称呼 TreeDraft" in text
    assert "E1 [第 2 页] 原文: We draft a whole tree of tokens." in text
    assert "原文: LineDraft drafts one line at a time to save memory." in text
    assert "一次猜一棵树更划算" in text
    assert "- 另一则的角度" in text
    # 两篇引了几条相同的文献，由程序数好了给它。
    assert found.facts == ("LineDraft：和TreeDraft有4篇相同的参考文献",)
    # 没有图注的图说不清是什么，不列。
    assert [*map(len, found.brief.figures.values())] == [1, 0]


@pytest.mark.asyncio
async def test_a_paper_outside_the_library_comes_with_what_yours_say_of_it(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    medusa = (*STEPS[1][:3], *AGAINST)
    desk = desk_of(teller(tmp_path, medusa), cards=cards_of(medusa))
    chosen = Topic("versus", ("task:a", "arxiv:2401.10774"), "树该不该变形")
    found = await _gather(monkeypatch, desk, chosen)
    assert found
    mine, other = found.brief.readings
    assert mine.pages == [2, 3]
    assert other.pages == []
    abstract, said = other.quotes[0], other.quotes[-1]
    assert (abstract.paper, abstract.page) == ("arxiv:2401.10774", None)
    # 页码以原文为准，引到整句。
    assert (said.paper, said.page) == ("task:a", 3)
    assert said.quote.startswith("Unlike Medusa, our draft tree changes its shape")
    assert said.at == "TreeDraftA谈到它"


@pytest.mark.asyncio
async def test_a_story_without_a_readable_original_is_not_written(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    chosen = Topic("cover", ("task:a",), "一次猜一棵树更划算")
    assert await _gather(monkeypatch, _desk(), chosen, pages={}) is None


@pytest.mark.asyncio
async def test_a_thread_is_laid_out_by_date(monkeypatch: pytest.MonkeyPatch) -> None:
    desk = _desk()
    for key, day in (
        ("task:a", "2025-09"),
        ("task:b", "2024-02"),
        ("task:c", "2026-01"),
    ):
        desk.corpus.papers[key].card.published = f"{day}-01"
    chosen = Topic("thread", ("task:c", "task:a", "task:b"), "越猜越省")
    found = await _gather(monkeypatch, desk, chosen)
    assert found
    order = [each.paper for each in found.brief.readings]
    assert order == ["task:b", "task:a", "task:c"]


@pytest.mark.asyncio
async def test_an_english_reader_gets_an_english_story(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 角度是用中文定的也一样。
    chosen = Topic("cover", ("task:a",), "一次猜一棵树更划算")
    found = await _gather(monkeypatch, _desk(lang="en"), chosen)
    assert found
    assert "全部用英文写" in writing_prompt(found, [])
