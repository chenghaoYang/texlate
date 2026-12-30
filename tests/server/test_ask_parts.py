"""提问的几个环节单独看：安排读什么、逐篇摘录、逐块写作。"""

from __future__ import annotations

import asyncio
from dataclasses import replace
from typing import TYPE_CHECKING

import pytest
from ask_kit import Assistant, plan_line, spelled
from explore_library import library, paper

from texlate.server.evidence import TABLES, Pages
from texlate.server.explore.answer import Progress, write
from texlate.server.explore.brief import Brief, recap, spans
from texlate.server.explore.extract import Assignment, Evidence, extract
from texlate.server.explore.plan import Inquiry, Plan, make_plan
from texlate.server.explore.retrieval import called
from texlate.server.explore.threads import Reading
from texlate.server.local_agents import AgentError
from texlate.server.schemas.explore import AskTurn, PaperCard

if TYPE_CHECKING:
    from collections.abc import Sequence

    from ask_kit import Line

_CORPUS = library(
    paper("spec", "Draft Again: Cheap Decoding", "spec"),
    paper("attn", "Sparse Attention for Long Context", "attn"),
    paper("video", "LiteFrame: Faster Video Encoding", "video"),
    groups={},
)
_RANKED = ("task:video", "task:attn", "task:spec")


@pytest.fixture
def assistant(monkeypatch: pytest.MonkeyPatch) -> Assistant:
    return Assistant(monkeypatch)


def _plan(
    question: str, scope: Sequence[str] = (), heard: list[object] | None = None
) -> Plan:
    """安排读什么；``heard`` 依次收到想了多少词元和挑中的论文。"""
    inquiry = Inquiry(question=question, corpus=_CORPUS, ranked=_RANKED, scope=scope)
    tell = ([] if heard is None else heard).append
    return asyncio.run(make_plan(inquiry, "claude", thinking=tell, picking=tell))


def _keys(plan: Plan) -> list[str]:
    return [pick.paper for pick in plan.papers]


class TestPlanning:
    def test_the_assistant_picks_papers_and_the_words_to_look_for(
        self, assistant: Assistant
    ) -> None:
        assistant.plan = [plan_line("Sparse Attention for Long Context")]
        plan = _plan("长上下文怎么省显存？")
        assert (plan.kind, plan.title) == ("compare", "两种提速")
        assert _keys(plan) == ["task:attn"]
        assert plan.papers[0].look == ["latency"]
        assert not plan.guessed

    def test_each_paper_is_reported_as_soon_as_it_is_picked(
        self, assistant: Assistant
    ) -> None:
        reply = spelled(plan_line("论文2", "论文9", "论文1"))
        assistant.plan = [120, *(reply[i : i + 7] for i in range(0, len(reply), 7))]
        heard: list[object] = []
        plan = _plan("谁更快？", heard=heard)
        assert heard == [120, ["task:attn"], ["task:attn", "task:video"]]
        assert _keys(plan) == heard[-1]

    def test_papers_it_made_up_are_ignored(self, assistant: Assistant) -> None:
        assistant.plan = [plan_line("论文9", "LiteFrame: Faster Video Encoding")]
        assert _keys(_plan("谁更快？")) == ["task:video"]

    @pytest.mark.parametrize("reply", [AgentError("没有登录"), "我觉得可以读第一篇。"])
    def test_local_search_stands_in_when_the_assistant_cannot(
        self, assistant: Assistant, reply: str | Exception
    ) -> None:
        assistant.plan = [reply]
        plan = _plan("LiteFrame 和投机解码哪个更省时间？")
        assert plan.kind == "compare"
        assert _keys(plan)[0] == "task:video"
        assert "speculative decoding" in plan.search
        assert plan.title
        assert plan.guessed

    def test_papers_read_together_look_for_the_same_measures(
        self, assistant: Assistant
    ) -> None:
        titles = [item.card.title for item in _CORPUS.papers.values()]
        assistant.plan = [plan_line(*titles[:2], measures=["latency (ms)"])]
        assert _plan("谁更快？").measures == ["latency (ms)"]
        assistant.plan = [plan_line(titles[0], measures=["latency (ms)"])]
        assert _plan("它多快？").measures == []

    def test_every_paper_the_reader_chose_is_read(self, assistant: Assistant) -> None:
        assistant.plan = [plan_line("Sparse Attention for Long Context")]
        chosen = ("task:spec", "task:attn")
        assert _keys(_plan("它们差在哪？", scope=chosen)) == [*chosen]

    @pytest.mark.parametrize(
        ("question", "kind"),
        [
            ("对比这两篇", "compare"),
            ("解释一下它的损失函数", "explain"),
            ("这几篇的结论一致吗？", "conflict"),
            ("综述我的库", "survey"),
            ("接下来读什么？", "next"),
            ("它要多少显存？", "estimate"),
        ],
    )
    def test_the_kind_is_guessed_from_how_it_is_asked(
        self, assistant: Assistant, question: str, kind: str
    ) -> None:
        assistant.plan = [AgentError("没有登录")]
        assert _plan(question).kind == kind


class TestNaming:
    @pytest.mark.parametrize(
        ("question", "proposed", "name"),
        [
            ("image first 和它比呢？", "image first", "Image-First"),
            ("图像优先那篇怎么做的？", "图像优先", "图像优先"),
            ("IFVE 快在哪？", "IFVE", "IFVE"),
            ("FastVID 快在哪？", "FastVID", ""),
            ("视频编码怎么更快？", "这篇", ""),
            ("怎么更快？", "Image-First", ""),
        ],
    )
    def test_only_a_name_from_the_title_that_the_reader_used_counts(
        self, question: str, proposed: str, name: str
    ) -> None:
        item = paper("v", "Image-First Video Encoding")
        item.card.title_zh = "图像优先视频编码"
        assert called(question, item.card, proposed) == name

    def test_a_method_name_needs_no_help_but_a_pasted_title_is_no_name(self) -> None:
        item = paper("v", "LiteFrame: Efficient Vision Encoders Unlock Frame Scaling")
        assert called("liteframe 为什么快？", item.card) == "LiteFrame"
        assert called(f"{item.card.title} 讲了什么？", item.card) == "LiteFrame"
        long = paper("v", "Learning to Encode Very Long Videos on One Card")
        assert called(f"{long.card.title} 讲了什么？", long.card) == ""


_PAGES = Pages(
    {
        2: "The encoder takes 532.3 ms per clip on one GPU.",
        5: "We only test clips shorter than an hour. The longest needs 41.5 GB.\n"
        "Table 1\nOurs 65.7 532.3",
    }
)


def _task(measures: Sequence[str] = ()) -> Assignment:
    return Assignment(
        paper="task:video",
        title="LiteFrame",
        pages=_PAGES,
        chosen=[2, 5],
        question="多快？",
        kind="other",
        measures=measures,
    )


def _extract(assistant: Assistant, *lines: Line) -> tuple[list[Evidence], str]:
    assistant.quotes = {"LiteFrame": list(lines)}
    task = _task()
    found: list[Evidence] = []
    return found, asyncio.run(extract(task, "claude", found.append))


class TestExtraction:
    def test_a_quote_is_filed_under_the_page_it_is_really_on(
        self, assistant: Assistant
    ) -> None:
        found, note = _extract(
            assistant,
            {"page": 9, "quote": "takes 532.3 ms per clip", "says": "时延"},
            {"note": "每段 532.3 毫秒"},
        )
        assert [(item.page, item.says) for item in found] == [(2, "时延")]
        assert note == "每段 532.3 毫秒"

    def test_quotes_not_in_the_paper_and_repeats_are_dropped(
        self, assistant: Assistant
    ) -> None:
        real = {"page": 5, "quote": "Ours 65.7 532.3"}
        found, _ = _extract(assistant, {"page": 5, "quote": "Ours 99 1"}, real, real)
        assert [item.quote for item in found] == ["Ours 65.7 532.3"]

    def test_a_quote_with_words_left_out_keeps_its_longest_real_piece(
        self, assistant: Assistant
    ) -> None:
        quote = "We only test clips shorter than an hour. ... Ours 65.7"
        found, _ = _extract(assistant, {"page": 5, "quote": quote})
        assert [item.quote for item in found] == [
            "We only test clips shorter than an hour."
        ]

    @pytest.mark.parametrize(
        ("says", "added"),
        [
            ("要 41.5 GB", " The longest needs 41.5 GB."),
            ("准确率 65.7", ""),
            ("准确率 99.9", ""),
            ("最长 1 小时", ""),
        ],
        ids=["数在下一句", "数在后面的表里", "这一页没有这个数", "不是实测值"],
    )
    def test_a_quote_grows_to_hold_the_value_its_note_gives(
        self, assistant: Assistant, says: str, added: str
    ) -> None:
        short = "We only test clips shorter than an hour."
        (item,), _ = _extract(assistant, {"page": 5, "quote": short, "says": says})
        assert item.quote == short + added
        assert _PAGES.locate(item.quote, 5) == item.page

    def test_what_was_found_before_a_failure_is_kept(
        self, assistant: Assistant
    ) -> None:
        assistant.quotes = {
            "LiteFrame": [{"quote": "Ours 65.7 532.3"}, AgentError("断了")]
        }
        found: list[Evidence] = []
        with pytest.raises(AgentError):
            asyncio.run(extract(_task(), "claude", found.append))
        assert len(found) == 1

    def test_a_passage_about_a_baseline_says_whose_it_is(
        self, assistant: Assistant
    ) -> None:
        found, _ = _extract(
            assistant,
            {"quote": "Ours 65.7 532.3", "of": "本文", "says": "时延"},
            {"quote": "takes 532.3 ms", "of": "基线 原编码器", "says": "每段时延"},
        )
        assert [item.says for item in found] == ["时延", "基线 原编码器：每段时延"]

    def test_a_reader_starting_midway_sees_how_the_page_before_ended(self) -> None:
        pages = Pages({4: f"4.2 Baselines\n{TABLES}\nOurs 1 2", 5: "We use one token."})
        task = replace(_task(), pages=pages, chosen=[5])
        assert "[第 4 页末尾]\n4.2 Baselines\n[第 5 页]\nWe use" in task.prompt()
        assert "Ours 1 2" not in task.prompt()
        assert "页末尾" not in replace(task, chosen=[4, 5]).prompt()

    def test_notes_are_written_in_the_language_of_the_interface(self) -> None:
        assert "英文界面" in replace(_task(), lang="en").prompt()
        assert "英文界面" not in _task().prompt()

    def test_the_reader_is_told_which_measures_to_bring_back(self) -> None:
        assert "peak memory (GB)" in _task(["peak memory (GB)"]).prompt()
        assert "同时在读的几篇" not in _task().prompt()


def _turn() -> AskTurn:
    return AskTurn(
        question="多快？",
        status="running",
        steps=[],
        blocks=[],
        followups=[],
        started_at=0,
    )


def _brief(question: str = "多快？") -> Brief:
    quote = Evidence(paper="task:video", page=5, quote="Ours 65.7 532.3", says="时延")
    return Brief(
        question=question,
        kind="compare",
        readings=[Reading(paper="task:video", pages=[2, 5], quotes=[quote])],
        cards={"task:video": PaperCard(key="task:video", title="LiteFrame")},
        names={"task:video": "《LiteFrame》"},
        originals={"task:video": _PAGES},
    )


def _write(
    assistant: Assistant, brief: Brief, turn: AskTurn, *lines: Line
) -> list[tuple[str, ...]]:
    assistant.blocks = list(lines)
    heard: list[tuple[str, ...]] = []
    progress = Progress(
        wrote=turn.blocks.append,
        thinking=lambda tokens: heard.append(("想", str(tokens))),
        writing=lambda *now: heard.append(now),
    )
    asyncio.run(write(brief, [], turn, "claude", progress))
    return heard


class TestWriting:
    def test_code_names_never_reach_the_reader(self, assistant: Assistant) -> None:
        turn = _turn()
        text = "论文1 每段 532.3 毫秒，《论文1》没测更长的。[E1]"
        _write(assistant, _brief(), turn, {"type": "prose", "text": text})
        assert turn.blocks[0].text == (
            "《LiteFrame》每段 532.3 毫秒，《LiteFrame》没测更长的[1]。"
        )

    def test_source_numbers_used_as_names_become_the_paper(
        self, assistant: Assistant
    ) -> None:
        turn = _turn()
        text = "E1是单卡时延，E9 和 E2E 不动。[E1]"
        equation = {"type": "equation", "latex": "E1 + b", "text": "E1 的时延"}
        _write(assistant, _brief(), turn, {"type": "prose", "text": text}, equation)
        prose, formula = turn.blocks
        assert prose.text == "《LiteFrame》是单卡时延，E9 和 E2E 不动[1]。"
        assert (formula.latex, formula.text) == ("E1 + b", "《LiteFrame》的时延")

    @pytest.mark.parametrize(
        "text",
        [
            "检索器用 E1-base，不是 BGE",
            "E1-base 是检索器",
            "向量模型换成 E1 后更慢",
            "CPU 是 Xeon E1-2680 v4",
            "三个基线：E2-TTS、E1 和 F5",
        ],
    )
    def test_models_and_chips_named_like_a_source_number_keep_their_names(
        self, assistant: Assistant, text: str
    ) -> None:
        turn, items = _turn(), [{"label": text, "value": "65.7", "cite": "E1"}]
        _write(
            assistant,
            _brief(),
            turn,
            {"type": "prose", "text": f"{text}。[E1]"},
            {"type": "stats", "items": items},
        )
        prose, stats = turn.blocks
        assert prose.text == f"{text}[1]。"
        assert stats.items[0].label == text

    def test_a_name_that_the_paper_itself_uses_is_not_a_source_number(
        self, assistant: Assistant
    ) -> None:
        turn = _turn()
        pages = Pages({5: "Ours 65.7 532.3 with E1 as the retriever"})
        brief = replace(_brief(), originals={"task:video": pages})
        _write(assistant, brief, turn, {"type": "prose", "text": "E1是检索器。[E1]"})
        assert turn.blocks[0].text == "E1是检索器[1]。"

    def test_a_chart_in_the_wrong_shape_says_so_in_place(
        self, assistant: Assistant
    ) -> None:
        turn = _turn()
        chart = {"type": "bars", "title": "「更快」只说了一半", "items": "都快"}
        _write(assistant, _brief(), turn, chart, {"followups": ["「快」指什么？"]})
        (note,) = turn.blocks
        assert note.title == "没有画出：“更快”只说了一半"
        assert "格式" in note.text
        # 已经在原处说明，不再计进去。
        assert (turn.dropped, turn.garbled) == (0, 0)
        assert turn.followups == ["“快”指什么？"]

    def test_one_oddly_shaped_block_does_not_cost_the_rest(
        self, assistant: Assistant
    ) -> None:
        turn = _turn()
        text = {"type": "prose", "text": "每段 532.3 毫秒。[E1]"}
        odd = {"type": ["bars"], "title": "更快", "items": []}
        _write(assistant, _brief(), turn, text, odd, text)
        assert [block.type for block in turn.blocks] == ["prose", "prose"]
        assert (turn.dropped, turn.garbled) == (0, 1)

    def test_an_english_question_gets_english_notes(self, assistant: Assistant) -> None:
        turn = _turn()
        brief = _brief("How fast is it?")
        _write(assistant, brief, turn, {"type": "bars", "title": "Faster", "items": 1})
        assert turn.blocks[0].title == "Not drawn: Faster"
        assert "英文" in brief.prompt([])

    def test_what_is_being_written_is_reported_as_it_comes(
        self, assistant: Assistant
    ) -> None:
        items = [{"label": name, "value": 65.7} for name in ("准确率", "时延")]
        line = spelled({"type": "bars", "title": "论文1 更快", "items": items})
        heard = _write(
            assistant,
            _brief(),
            _turn(),
            *(line[i : i + 9] for i in range(0, len(line), 9)),
        )
        title = "《LiteFrame》更快"
        assert heard == [
            ("bars", "", "", ""),
            ("bars", title, "", ""),
            ("bars", title, "准确率", ""),
            ("bars", title, "时延", ""),
        ]

    @pytest.mark.parametrize(
        ("kind", "item", "said"),
        [
            ("papers", {"paper": "论文1", "reason": "先读"}, "《LiteFrame》"),
            ("timeline", {"date": "2026", "title": "论文1 发布"}, "《LiteFrame》发布"),
        ],
    )
    def test_a_long_list_says_which_item_it_has_reached(
        self, assistant: Assistant, kind: str, item: dict[str, str], said: str
    ) -> None:
        line = spelled({"type": kind, "title": "先后", "items": [item]})
        heard = _write(assistant, _brief(), _turn(), line)
        assert heard == [(kind, "先后", said, "")]

    def test_a_value_the_quote_does_not_state_is_pointed_out_to_the_writer(
        self,
    ) -> None:
        brief = _brief()
        (reading,) = brief.readings
        reading.quotes[0].says = "准确率 65.7，比别人高 3.25 分"
        assert "高 3.25 分（这条原文里没有 3.25） 原文：Ours 65.7" in brief.prompt([])

    def test_continuing_shows_what_is_already_there_without_its_sources(
        self, assistant: Assistant
    ) -> None:
        turn = _turn()
        line = {"type": "prose", "text": "每段 532.3 毫秒。[E1]"}
        _write(assistant, _brief(), turn, line)
        prompt = _brief().prompt(turn.blocks)
        written = prompt.split("<已经写好的部分>")[1]
        assert "每段 532.3 毫秒" in written
        assert "Ours 65.7" not in written


def test_the_last_answer_is_recalled_in_full_and_older_ones_in_brief(
    assistant: Assistant,
) -> None:
    first, second = _turn(), _turn()
    chart = {
        "type": "bars",
        "title": "更快",
        "items": [
            {"label": "准确率", "value": 65.7, "cite": "E1"},
            {"label": "时延", "value": 532.3, "cite": "E1"},
        ],
    }
    for turn in (first, second):
        _write(assistant, _brief(), turn, chart)
    told = recap([first, second], lambda key: f"《{key}》")
    before, after = told.split("\n\n")
    assert "更快" in before
    assert "532.3" not in before
    assert "532.3" in after
    assert "Ours 65.7" not in after


@pytest.mark.parametrize(
    ("pages", "text"),
    [([1, 2, 3, 6], "1–3、6"), ([4], "4"), ([], "")],
)
def test_page_numbers_are_shortened(pages: Sequence[int], text: str) -> None:
    assert spans(pages) == text
