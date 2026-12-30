"""助手写的一则逐句逐格核对：查不到出处的话和数去掉，剩下的读得通、撑得住才登。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import pytest
from explore_library import outside, paper

from texlate.server.evidence import Pages
from texlate.server.explore.brief import Brief
from texlate.server.explore.editor.dossier import Dossier
from texlate.server.explore.editor.ledger import Ledger
from texlate.server.explore.editor.lineup import Topic
from texlate.server.explore.editor.proofs import Proofs
from texlate.server.explore.editor.writer import _proofread
from texlate.server.explore.extract import Evidence
from texlate.server.explore.stories.desk import Draft
from texlate.server.explore.threads import Reading
from texlate.server.schemas.blocks import (
    BarsBlock,
    CalloutBlock,
    FigureBlock,
    FlowBlock,
    PapersBlock,
    ProseBlock,
    StatsBlock,
    TableBlock,
    TimelineBlock,
)
from texlate.server.schemas.explore import PaperFigure

if TYPE_CHECKING:
    from texlate.server.explore.editor.writer import Written
    from texlate.server.explore.stories.desk import Format
    from texlate.server.schemas.blocks import Block

#: 编号依次是 E1、E2……；前三条在 TreeDraft 的第 3 页，第四条在 LineDraft 的第 5 页
_QUOTES = {
    "task:a": (
        "TreeDraft is 2.3x faster than plain decoding on code.",
        "TreeDraft  71.2  412",
        "Vanilla  70.8  950",
    ),
    "task:b": ("LineDraft halves the draft cost but loses 1.4 points of accuracy.",),
    "arxiv:2612.00001": ("LeafDraft verifies leaves before it expands a branch.",),
}
_PAGES = {"task:a": 3, "task:b": 5, "arxiv:2612.00001": 0}
#: TreeDraft 第 3 页上还印着的，和另一页上印着的
_MORE = "\nWe train on 4,096 prompts in batches of 8 and stop at 0.35 acceptance."
_FURTHER = "On math problems the latency falls by 37.5%."
_FIGURE = PaperFigure(
    id="tree",
    label="2",
    caption="TreeDraft verifies 5 leaves per step.",
    caption_zh="",
    seq=None,
    after_seq=None,
    images=[],
)


def _dossier(kind: Format = "cover", *facts: str, clue: Draft | None = None) -> Dossier:
    cards = {
        "task:a": paper("a", "TreeDraft: Trees").card,
        "task:b": paper("b", "LineDraft: Lines").card,
        "arxiv:2612.00001": outside("2612.00001", "LeafDraft: Leaves"),
    }
    cards["task:a"].published, cards["task:b"].published = "2025-03-01", "2025-09-01"
    readings = [
        Reading(
            paper=key,
            pages=[page] if (page := _PAGES[key]) else [],
            quotes=[Evidence(paper=key, page=page, quote=text) for text in quotes],
        )
        for key, quotes in _QUOTES.items()
    ]
    brief = Brief(
        question="两种猜法",
        kind="other",
        readings=readings,
        cards=cards,
        names={key: card.title.partition(":")[0] for key, card in cards.items()},
        originals={
            key: Pages(
                {_PAGES[key]: "\n".join(quotes) + _MORE * (key == "task:a")}
                | ({9: _FURTHER} if key == "task:a" else {})
            )
            for key, quotes in _QUOTES.items()
        },
        figures={"task:a": [_FIGURE]},
    )
    topic = Topic(kind, tuple(_QUOTES), "两种猜法", clue=clue)
    return Dossier(topic, brief, "zh", facts)


def _block(record: dict[str, Any], *facts: str, kind: Format = "cover") -> Any:  # noqa: ANN401 -- 各种块，由测试自己认
    return next(iter(Proofs(_dossier(kind, *facts)).blocks([record])), None)


def _prose(text: str, *facts: str) -> str:
    block = _block({"type": "prose", "text": text}, *facts)
    assert block is None or isinstance(block, ProseBlock)
    return block.text if block else ""


# ---------- 正文 ----------


def test_a_quoted_sentence_keeps_its_source() -> None:
    block = _block({"type": "prose", "text": "TreeDraft写代码快2.3倍。[E1]"})
    assert block.text == "TreeDraft写代码快2.3倍[1]。"
    (cite,) = block.cites
    assert (cite.paper, cite.page, cite.found, cite.numbers) == (
        "task:a",
        3,
        True,
        True,
    )


@pytest.mark.parametrize(
    "said",
    [
        "它快了9.7倍[E1]。",
        "它快了9.7倍。",
        "它在代码上更快[E99]。",
        "错误率降到0.36%[E1]。",
    ],
    ids=["not in the quote", "no quote at all", "unknown source", "not in the paper"],
)
def test_a_sentence_that_cannot_be_checked_is_removed(said: str) -> None:
    proofs = Proofs(_dossier())
    (block,) = proofs.blocks([{"type": "prose", "text": f"两种猜法各有代价。{said}"}])
    assert isinstance(block, ProseBlock)
    assert (block.text, proofs.dropped) == ("两种猜法各有代价。", 1)


def test_what_leaned_on_a_removed_sentence_goes_with_it() -> None:
    text = "它快了9.7倍[E1]。这说明树比链划算。LineDraft省下一半草稿[E4]。"
    assert _prose(text) == "LineDraft省下一半草稿[1]。"
    # 换了一行接着往下说的也一样。
    text = "它快了9.7倍[E1]。\n\n因此树比链划算。\n\n两种猜法各有代价。"
    assert _prose(text) == "两种猜法各有代价。"


def test_a_number_must_be_printed_on_the_quoted_page() -> None:
    # 不在引文里、印在同一页上的，读者点开就看得到。
    assert _prose("它用4,096条提示训练，批量为8，快2.3倍[E1]。")
    # 印在别的页、别的论文里的，只是碰巧有这个数。
    assert _prose("它做数学题省37.5%[E1]。") == ""
    assert _prose("它用4,096条提示训练[E4]。") == ""
    assert _prose("批量为6时快2.3倍[E1]。") == ""


def test_a_result_without_a_source_must_be_in_a_sentence_the_story_quotes() -> None:
    cited = {"type": "prose", "text": "TreeDraft快2.3倍[E1]。"}
    text = "2.3倍听着不少。\n\n4,096条提示不算多。\n\n掉1.4个点不算少。"
    blocks = Proofs(_dossier()).blocks([{"type": "prose", "text": text}, cited])
    assert [block.text for block in blocks if isinstance(block, ProseBlock)] == [
        "2.3倍听着不少。",
        "TreeDraft快2.3倍[1]。",
    ]


def test_inferences_and_suggestions_may_name_sizes_of_their_own() -> None:
    assert _prose("推断：换成6层的草稿模型也成立。")
    assert _prose("换成6层的草稿模型也成立。") == ""
    # 结果仍然要有依据。
    assert _prose("推断：换成6层的草稿模型能快9.7倍。") == ""
    advice = {"type": "callout", "tone": "idea", "text": "拿6个种子各跑一遍。"}
    assert _block(advice)
    assert _block(advice | {"tone": "warning"}) is None


def test_prices_are_not_mistaken_for_formulas() -> None:
    assert _prose("每题 $8，另一篇 $4,096[E1]。")
    assert _prose("每题 $6，另一篇 $4,096[E1]。") == ""
    # 公式里的小数目不查。
    assert _prose("取$k=6$时快2.3倍[E1]。")


def test_figure_numbers_and_dates_are_not_results() -> None:
    text = "2025年3月的TreeDraft见图4和第3.2节[E1]。"
    assert _prose(text) == "2025年3月的TreeDraft见图4和第3.2节[1]。"


@pytest.mark.parametrize(
    ("said", "holds"),
    [
        ("《把成本降到1/100》留了退路。", True),
        ("《把成本降到 1/100：用代理模型》留了退路。", True),
        ("“Cut Costs 100x With Proxies” keeps a fallback.", True),
        ("《把成本降到1/100》在12个任务上留了退路。", False),
        ("《把成本降到1/50》留了退路。", False),
        ("它把成本降到1/100。", False),
        ("It cuts costs 100x.", False),
    ],
)
def test_only_numbers_inside_a_papers_title_are_not_claims(
    said: str, *, holds: bool
) -> None:
    titles = ["把成本降到 1/100：用代理模型", "Cut Costs 100x With Proxies"]
    assert Ledger(lambda _: "", (), titles).holds(said) is holds


def test_counted_facts_need_no_source() -> None:
    fact = "两篇有17条相同的参考文献"
    said = "两篇引了17条相同的文献。"
    assert _prose(said, fact) == said
    assert _prose(said) == ""


def test_headings_left_with_nothing_below_are_removed() -> None:
    text = (
        "### 快在哪\n\n它快了9.7倍[E1]。\n\n### 贵在哪\n\nLineDraft省下一半草稿[E4]。"
    )
    assert _prose(text) == "### 贵在哪\n\nLineDraft省下一半草稿[1]。"


def test_a_heading_with_a_made_up_number_is_removed() -> None:
    text = "### 快了9.7倍\n\nLineDraft省下一半草稿[E4]。"
    assert _prose(text) == "LineDraft省下一半草稿[1]。"


def test_a_list_loses_only_the_items_that_fail() -> None:
    text = "- 快2.3倍[E1]。\n- 快9.7倍[E1]。\n- 掉1.4个点[E4]。"
    assert _prose(text) == "- 快2.3倍[1]。\n- 掉1.4个点[2]。"


def test_codes_and_hand_typed_spaces_are_cleaned_up() -> None:
    text = "「论文1」 用 tree 猜, 论文2 用 line 猜 [E4]。"
    assert _prose(text) == "“TreeDraft”用tree猜，LineDraft用line猜[1]。"


def test_nothing_left_means_no_block() -> None:
    proofs = Proofs(_dossier())
    assert not proofs.blocks([{"type": "prose", "text": "它快了9.7倍[E1]。"}])
    assert proofs.dropped


def test_a_callout_title_is_checked_too() -> None:
    record = {"type": "callout", "tone": "idea", "title": "先省9.7倍", "text": "试试。"}
    block = _block(record)
    assert isinstance(block, CalloutBlock)
    assert (block.title, block.text) == ("", "试试。")


# ---------- 图表 ----------


def _bars(*bars: tuple[str, float, str]) -> dict[str, Any]:
    items = [{"label": name, "value": x, "cite": code} for name, x, code in bars]
    return {"type": "bars", "title": "延迟", "unit": "ms", "items": items}


def test_bars_showing_each_others_numbers_are_removed() -> None:
    right = [("TreeDraft", 412.0, "E2"), ("Vanilla", 950.0, "E3")]
    block = _block(_bars(*right))
    assert isinstance(block, BarsBlock)
    assert [item.label for item in block.items] == ["TreeDraft", "Vanilla"]
    swapped = [("TreeDraft", 950.0, "E3"), ("Vanilla", 412.0, "E2")]
    assert _block(_bars(*swapped)) is None
    # 只剩一根柱子，没有对照，也不画。
    assert _block(_bars(right[0], ("Vanilla", 777.0, "E3"))) is None


_PAIR = (("TreeDraft", 412.0, "E2"), ("Vanilla", 950.0, "E3"))


def test_a_bar_whose_name_cannot_be_checked_is_removed() -> None:
    tree, plain = _PAIR
    named = _block(_bars(tree, (f"{plain[0]}，批量8", *plain[1:])))
    assert isinstance(named, BarsBlock)
    assert named.items[1].label == "Vanilla，批量8"
    assert _block(_bars(tree, (f"{plain[0]}，批量6", *plain[1:]))) is None


def test_a_chart_title_with_a_made_up_number_gives_way_to_the_names() -> None:
    block = _block(_bars(*_PAIR) | {"title": "延迟少了3倍"})
    assert isinstance(block, BarsBlock)
    assert block.title == "TreeDraft · Vanilla"


def test_a_chart_note_may_compute_as_long_as_it_says_so() -> None:
    note = "批量为8。批量为6。推算相差538毫秒；批量为7。推算相差538毫秒。"
    block = _block(_bars(*_PAIR) | {"note": note})
    assert isinstance(block, BarsBlock)
    # 只有写着推算的那半句不查。
    assert block.note == "批量为8。推算相差538毫秒。"


def test_words_beside_a_figure_may_use_its_caption() -> None:
    figure = {"type": "figure", "paper": "论文1", "figure": "tree"}
    block = _block(figure | {"text": "每步验5片叶子。每步验6片叶子。"})
    assert isinstance(block, FigureBlock)
    assert block.text == "每步验5片叶子。"


def test_blocks_nobody_asked_for_are_refused() -> None:
    quote = {"type": "quote", "text": "TreeDraft is 2.3x faster", "cite": "E1"}
    assert _block(quote) is None


def test_one_figure_alone_may_be_shown() -> None:
    item = {"value": "2.3×", "label": "写代码提速", "cite": "E1"}
    block = _block({"type": "stats", "title": "", "items": [item]})
    assert isinstance(block, StatsBlock)
    assert block.items[0].cite
    assert block.items[0].cite.numbers


def _table(*rows: tuple[str, str, str]) -> dict[str, Any]:
    columns = [{"label": "甲", "paper": "论文1"}, {"label": "乙", "paper": "论文2"}]
    return {
        "type": "table",
        "title": "",
        "columns": columns,
        "rows": [
            {
                "label": label,
                "cells": [{"text": one, "cite": "E1"}, {"text": other, "cite": "E4"}],
            }
            for label, one, other in rows
        ],
    }


def test_a_table_is_headed_by_the_papers_names() -> None:
    block = _block(_table(("快多少", "2.3倍", ""), ("代价", "多一个模型", "掉1.4分")))
    assert block is None
    rows = [("做法", "猜一棵树", "猜一条链"), ("代价", "多一个模型", "掉1.4分")]
    block = _block(_table(*rows))
    assert isinstance(block, TableBlock)
    assert [column.label for column in block.columns] == ["TreeDraft", "LineDraft"]


def test_unproven_cells_are_emptied_and_empty_rows_dropped() -> None:
    record = _table(
        ("做法", "猜一棵树", "猜一条链"),
        ("代价", "多一个模型", "掉1.4分"),
        ("提速", "9.7倍", "一半草稿"),
    )
    record["rows"][1]["cells"][0]["cite"] = "E99"
    record["rows"].append(record["rows"][0] | {"label": "什么时候不灵"})
    block = _block(record)
    assert isinstance(block, TableBlock)
    assert [row.label for row in block.rows] == ["做法", "什么时候不灵"]


def test_words_around_a_table_are_checked() -> None:
    rows = [
        ("做法", "猜一棵树", "猜一条链"),
        ("代价", "多一个模型", "掉1.4分"),
        ("批量为6时", "多一个模型", "掉1.4分"),
    ]
    block = _block(_table(*rows) | {"title": "省3倍", "note": "批量为8。批量为6。"})
    assert isinstance(block, TableBlock)
    assert (block.title, block.note) == ("", "批量为8。")
    assert [row.label for row in block.rows] == ["做法", "代价"]


def test_a_name_written_in_place_of_a_code_still_finds_its_paper() -> None:
    record = _table(("做法", "猜一棵树", "猜一条链"), ("代价", "多一个模型", "掉1.4分"))
    record["columns"] = [{"label": x, "paper": x} for x in ("TreeDraft", "LineDraft")]
    block = _block(record)
    assert isinstance(block, TableBlock)
    assert [column.paper for column in block.columns] == ["task:a", "task:b"]


def test_a_proposed_experiment_may_name_sizes_of_its_own() -> None:
    cells = [("拿什么改", "6层的草稿模型"), ("跟谁比", "不带草稿的解码")]
    record = {
        "type": "table",
        "title": "两周做得完",
        "columns": [{"label": "怎么做"}],
        "rows": [{"label": x, "cells": [{"text": y}]} for x, y in cells],
    }
    assert _block(record, kind="gap")
    # 别的版式里，没有出处的格子不能自己写数。
    assert _block(record, kind="versus") is None


def _step(code: str, detail: str, cite: str) -> dict[str, str]:
    return {
        "date": "1999-01",
        "title": "随手写的",
        "detail": detail,
        "paper": code,
        "cite": cite,
    }


def test_every_step_of_a_thread_names_its_paper_and_source() -> None:
    steps = [
        _step("论文3", "先验叶子再展开", "E5"),
        _step("论文1", "猜一棵树", "E1"),
        _step("论文2", "只猜一条链", "E4"),
        _step("论文2", "没有出处", "E99"),
        _step("", "不知道是哪篇", "E1"),
    ]
    block = _block({"type": "timeline", "title": "猜得越来越省", "items": steps})
    assert isinstance(block, TimelineBlock)
    # 年月和称呼以名片为准，按先后排。
    assert [(item.date, item.title) for item in block.items] == [
        ("2025-03", "TreeDraft"),
        ("2025-09", "LineDraft"),
        ("2026-12", "LeafDraft"),
    ]
    assert _block({"type": "timeline", "title": "", "items": steps[1:]}) is None


def test_a_timeline_title_with_a_made_up_number_is_replaced() -> None:
    steps = [
        _step("论文1", "猜一棵树", "E1"),
        _step("论文2", "只猜一条链", "E4"),
        _step("论文3", "先验叶子", "E5"),
    ]
    block = _block({"type": "timeline", "title": "两年快9.7倍", "items": steps})
    assert isinstance(block, TimelineBlock)
    assert block.title == "TreeDraft → LeafDraft"


def _flow(**changes: str) -> dict[str, Any]:
    nodes = [
        {"id": "a", "label": "小模型", "detail": "先猜一棵树", "cite": "E1"},
        {"id": "b", "label": "大模型", "detail": "一次验完", "cite": "E1"},
        {"id": "c", "label": "输出"} | changes,
    ]
    edges = [{"source": "a", "target": "b"}, {"source": "b", "target": "c"}]
    return {"type": "flow", "title": "先猜再验", "nodes": nodes, "edges": edges}


def test_a_flow_drops_unproven_notes_but_not_unproven_names() -> None:
    block = _block(_flow(detail="快9.7倍", cite="E1"))
    assert isinstance(block, FlowBlock)
    assert [node.detail for node in block.nodes] == ["先猜一棵树", "一次验完", ""]
    block = _block(_flow(detail="写出答案", cite="E99"))
    assert isinstance(block, FlowBlock)
    assert (block.nodes[2].detail, block.nodes[2].cite) == ("", None)
    # 画上去的名称里有查不到的数，这张图就不画。
    assert _block(_flow(label="快9.7倍")) is None


def test_reading_advice_keeps_only_reasons_that_hold() -> None:
    items = [
        {"paper": "论文1", "reason": "看它怎么猜一棵树"},
        {"paper": "论文2", "reason": "看它怎么快9.7倍"},
        {"paper": "论文9", "reason": "没有这一篇"},
    ]
    block = _block({"type": "papers", "title": "按这个顺序读", "items": items})
    assert isinstance(block, PapersBlock)
    assert [item.paper for item in block.items] == ["task:a"]


# ---------- 标题、说明和整则 ----------

_SAID = {"type": "prose", "text": "TreeDraft快2.3倍[E1]，LineDraft省一半草稿[E4]。"}
_SHOWN = {
    "type": "stats",
    "title": "",
    "items": [{"value": "2.3×", "label": "提速", "cite": "E1"}],
}
_COMPARED = _table(("做法", "猜一棵树", "猜一条链"), ("代价", "多一个模型", "掉1.4分"))


def _story(
    kind: Format,
    *blocks: dict[str, Any],
    headline: str = "猜得准不如验得快",
    spare: str = "",
    dek: str = "两种猜法在同一道题上比。",
    **dossier: Any,  # noqa: ANN401 -- 原样转交
) -> Written:
    ending = {"headline": headline, "spare": spare, "dek": dek}
    records = [*(blocks or (_SAID, _SHOWN)), ending]
    return _proofread(_dossier(kind, **dossier), records, "test", 0)


def test_the_first_title_short_enough_is_used() -> None:
    long = "这是一个长得在卡片上根本放不下的标题，它一直说个不停不肯结束"
    assert _story("cover").title == "猜得准不如验得快"
    assert _story("cover", headline=long, spare="先验再猜。").title == "先验再猜"
    # 写着查不到的数的标题不用。
    assert _story("cover", headline="快了9.7倍", spare="先验再猜").title == "先验再猜"
    assert _story("cover", headline="快了2.3倍", spare="先验再猜").title == "快了2.3倍"
    assert not _story("cover", headline=long).sound


def test_a_title_may_only_use_numbers_the_reader_can_find_in_the_story() -> None:
    said = {"type": "prose", "text": "TreeDraft快2.3倍[E1]。"}
    titles = {"headline": "掉了1.4个点", "spare": "先验再猜"}
    assert _story("cover", **titles).title == "掉了1.4个点"
    # 原文里有，这一则却没有引到。
    assert _story("cover", said, _SHOWN, **titles).title == "先验再猜"


def test_a_story_titled_by_a_question_has_more_room() -> None:
    asked = "把检索和重排合在一次前向里做，长文档上还能不能保住准确率？"
    assert _story("question", headline=asked).title == asked
    assert _story("gap", headline=asked).title == asked
    assert _story("cover", headline=asked).title == ""


def test_a_number_story_is_titled_by_the_number() -> None:
    assert _story("number", headline="快2.3倍", spare="2.3倍").title == "2.3倍"
    assert _story("number", headline="2.3×").title == "2.3×"
    assert not _story("number", headline="快一倍多", spare="很快").sound


def test_the_first_sentence_stands_in_for_a_lost_explanation() -> None:
    assert _story("cover", dek="快了9.7倍。").dek.startswith("TreeDraft快2.3倍")


def test_papers_the_story_never_mentions_are_not_listed() -> None:
    assert _story("cover").papers == ["task:a", "task:b"]
    only = {"type": "prose", "text": "TreeDraft快2.3倍[E1]。"}
    assert _story("cover", only, _SHOWN).papers == ["task:a"]


@pytest.mark.parametrize(
    ("kind", "blocks", "sound"),
    [
        ("cover", (_SAID, _SHOWN), True),
        ("cover", (_SAID,), False),
        ("cover", (_SHOWN,), False),
        ("versus", (_SAID, _SHOWN), False),
        ("versus", (_SAID, _COMPARED), True),
        ("thread", (_SAID, _SHOWN), False),
        ("gap", (_SAID,), True),
        ("question", ({"type": "prose", "text": "值得想想。"}, _SHOWN), False),
        ("primer", ({"type": "prose", "text": "值得想想。"}, _SHOWN), True),
    ],
)
def test_each_kind_of_story_needs_its_own_parts(
    kind: Format, blocks: tuple[dict[str, Any], ...], *, sound: bool
) -> None:
    assert _story(kind, *blocks).sound is sound


def test_a_gap_says_it_only_looked_at_this_library() -> None:
    note: Block = CalloutBlock(
        type="callout", tone="insight", text="只看了你的论文库。"
    )
    clue = Draft(
        format="gap",
        title="",
        dek="",
        papers=[],
        blocks=[note],
        about="gap",
        teaser="",
    )
    assert _story("gap", _SAID, clue=clue).blocks[-1] == note
