"""今日刊的各种故事：只由数得出来的事实和作者的原话写成，凑不齐就不写。"""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
from explore_library import NOW, outside, paper, reading, reference
from reading_kit import write_paper
from story_kit import (
    AGAINST,
    STEPS,
    block_of,
    cards_of,
    desk_of,
    pair,
    teller,
    text_of,
)

from texlate.server.explore.excerpt import tight
from texlate.server.explore.stories.cover import covers
from texlate.server.explore.stories.gap import gaps_between
from texlate.server.explore.stories.labels import labels_of
from texlate.server.explore.stories.number import numbers
from texlate.server.explore.stories.primer import primers
from texlate.server.explore.stories.question import questions
from texlate.server.explore.stories.series import series_with
from texlate.server.explore.stories.sheets import main_number
from texlate.server.explore.stories.thread import threads
from texlate.server.explore.stories.versus import versus
from texlate.server.explore.tables import read_tables
from texlate.server.schemas.blocks import (
    BarsBlock,
    CalloutBlock,
    Cite,
    PapersBlock,
    QuoteBlock,
    Stat,
    StatsBlock,
    TableBlock,
    TimelineBlock,
    iter_cites,
)

if TYPE_CHECKING:
    from pathlib import Path

    from texlate.server.schemas.insight import InsightReading


# ---------- 一条脉络 ----------


def test_thread_orders_the_steps_by_date_in_the_words_of_your_papers(
    tmp_path: Path,
) -> None:
    desk = desk_of(teller(tmp_path, *reversed(STEPS)), cards=cards_of(*STEPS))
    draft = next(threads(desk))
    assert draft.title == "投机解码：从SpecDec到Sequoia"
    assert draft.dek == "2022年11月到2025年6月，4篇论文各改了哪一步。"
    line = block_of(draft, TimelineBlock)
    assert [item.title for item in line.items] == [
        "SpecDec",
        "Medusa",
        "EAGLE",
        "Sequoia",
    ]
    assert line.items[1].detail == "Medusa在主干网络上加了几个解码头来并行起草。"
    cites = iter_cites(draft.blocks)
    assert [cite.paper for cite in cites] == ["task:a"] * 4
    assert cites[1].quote.startswith("Medusa adds several decoding heads")


def test_a_step_that_gave_two_names_goes_by_the_first(tmp_path: Path) -> None:
    aid, _, day, *words = STEPS[3]
    steps = (*STEPS[:3], (aid, "SEQUOIA and TreeV: Hardware-Aware Trees", day, *words))
    desk = desk_of(teller(tmp_path, *steps), cards=cards_of(*steps))
    draft = next(threads(desk))
    assert draft.title == "投机解码：从SpecDec到SEQUOIA"
    assert block_of(draft, TimelineBlock).items[-1].title == "SEQUOIA"


def test_a_sentence_about_two_papers_is_a_step_for_the_one_it_names_first(
    tmp_path: Path,
) -> None:
    both = (
        "Medusa 和 Medusa-2 都在主干网络上加几个解码头来并行起草",
        "Medusa and Medusa-2 add several decoding heads on top of the backbone",
    )
    first = (*STEPS[1][:3], *both)
    second = ("2404.09999", "Medusa-2: More Decoding Heads", "2024-04-15", *both)
    steps = (STEPS[0], first, second, *STEPS[2:])
    desk = desk_of(teller(tmp_path, *steps), cards=cards_of(*steps))
    line = block_of(next(threads(desk)), TimelineBlock)
    assert [item.title for item in line.items] == [
        "SpecDec",
        "Medusa",
        "EAGLE",
        "Sequoia",
    ]


def test_a_step_drops_words_that_only_lead_on_from_the_sentence_before(
    tmp_path: Path,
) -> None:
    aid, title, day, *_ = STEPS[0]
    leading = "近期，SpecDec 则让小模型先猜几个词元，再由大模型一次验证"
    steps = ((aid, title, day, leading, STEPS[0][4]), *STEPS[1:])
    desk = desk_of(teller(tmp_path, *steps), cards=cards_of(*steps))
    first = block_of(next(threads(desk)), TimelineBlock).items[0]
    assert first.detail == "SpecDec让小模型先猜几个词元，再由大模型一次验证。"


def test_naming_a_paper_in_passing_does_not_make_it_a_step(tmp_path: Path) -> None:
    aid, title, day, *_ = STEPS[1]
    passing = ("随后，两组都通过 Medusa 起草", "Both groups then draft with Medusa")
    steps = (STEPS[0], (aid, title, day, *passing), *STEPS[2:])
    desk = desk_of(teller(tmp_path, *steps), cards=cards_of(*steps))
    assert list(threads(desk)) == []


def test_three_steps_are_not_a_thread(tmp_path: Path) -> None:
    desk = desk_of(teller(tmp_path, *STEPS[:3]), cards=cards_of(*STEPS[:3]))
    assert list(threads(desk)) == []


def test_what_a_paper_says_of_itself_is_not_a_step(tmp_path: Path) -> None:
    aid, title, day, *_ = STEPS[1]
    steps = (*STEPS[:1], (aid, title, day, *AGAINST), *STEPS[2:])
    desk = desk_of(teller(tmp_path, *steps), cards=cards_of(*steps))
    assert list(threads(desk)) == []


# ---------- 两种做法 ----------


def test_contrast_quotes_the_one_who_makes_it_and_says_so(tmp_path: Path) -> None:
    aid, title, day, *_ = STEPS[1]
    step = (aid, title, day, *AGAINST)
    desk = desk_of(teller(tmp_path, step, mentions=6), cards=cards_of(step))
    draft = next(versus(desk))
    assert draft.title == "TreeDraftA和Medusa，差在哪"
    assert draft.dek == "TreeDraftA里有一句直接的比较，全文6次提到对方。"
    quote = block_of(draft, QuoteBlock)
    assert quote.translation == "与Medusa不同，我们的草稿树会随上下文改变形状。"
    assert (quote.cite.paper, quote.cite.page) == ("task:a", 2)
    assert quote.text == f"{AGAINST[1]}."
    assert "这是TreeDraftA一方的说法。" in text_of(draft)


def test_contrast_that_cannot_be_quoted_in_full_is_not_told(tmp_path: Path) -> None:
    """原文里夹着认不出的命令，照录就缺了词；掐头去尾的半句不如不登。"""
    aid, title, day, *_ = STEPS[1]
    step = (aid, title, day, AGAINST[0], rf"{AGAINST[1]} of \systemname")
    desk = desk_of(teller(tmp_path, step, mentions=6), cards=cards_of(step))
    assert list(versus(desk)) == []


def test_two_library_papers_are_laid_side_by_side() -> None:
    draft = next(versus(desk_of(*pair())))
    assert draft.title == "投机解码，两种做法"
    assert draft.dek == (
        "你库里的两篇都研究它，有4篇相同的参考文献，却谁也没有引用谁。"
    )
    table = block_of(draft, TableBlock)
    assert [column.paper for column in table.columns] == ["task:a", "task:b"]
    found = next(row for row in table.rows if row.label == "测到的")
    assert found.cells[1].text == "速度提升2倍。"
    assert found.cells[1].cite is not None
    assert found.cells[1].cite.paper == "task:b"


def test_distant_papers_are_not_compared() -> None:
    far = paper("b", "BirdPath: Migration", "bird", reading=reading())
    near, _ = pair()
    assert list(versus(desk_of(near, far))) == []


# ---------- 封面 ----------


def test_cover_is_a_library_paper_you_have_not_opened() -> None:
    doubt = "增益可能主要来自更密的标签，未必来自选择器。"
    unread = paper(
        "a", "TreeDraft: Drafting Trees", "spec", reading=reading(doubt), age=3
    )
    opened = paper(
        "b", "LineDraft: Drafting Lines", "spec", reading=reading(), opened=NOW
    )
    (draft,) = covers(desk_of(unread, opened))
    assert draft.leads == ["task:a"]
    assert draft.dek == "收进来3天了，还没打开过。省时但不涨点。"
    assert "速度提升2倍" in text_of(draft)
    assert {cite.paper for cite in iter_cites(draft.blocks)} == {"task:a"}
    near = block_of(draft, PapersBlock)
    assert [(p.paper, p.reason) for p in near.items] == [
        ("task:b", "和TreeDraft都研究投机解码")
    ]


def test_cover_can_be_what_your_paper_keeps_mentioning(tmp_path: Path) -> None:
    step = STEPS[1]
    told = teller(tmp_path, step, mentions=12, opened=NOW)
    draft = next(covers(desk_of(told, cards=cards_of(step))))
    assert draft.title == "TreeDraftA提到12次的Medusa"
    assert draft.papers == ["arxiv:2401.10774", "task:a"]
    assert f"{tight(step[3])}。[1]" in text_of(draft)
    assert draft.dek == "你还没有收进来，先看TreeDraftA怎么说它。"


def test_cover_does_not_say_the_same_sentence_twice(tmp_path: Path) -> None:
    told = teller(tmp_path, STEPS[1], mentions=12, opened=NOW)
    (known,) = cards_of(STEPS[1])
    known.summary = "Medusa引入了一种解码框架，并行起草。它在7B模型上快2倍。"
    draft = next(covers(desk_of(told, cards=[known])))
    assert draft.dek == "你还没有收进来。Medusa是一种解码框架，并行起草。"
    assert "### 它讲了什么\n\n它在7B模型上快2倍。" in text_of(draft)
    assert "并行起草" not in text_of(draft).partition("怎么说它")[0]


def test_new_paper_is_a_cover_only_when_it_can_be_introduced() -> None:
    owned = paper("b", "LineDraft: Drafting Lines", "spec", opened=NOW)
    new = outside("2612.00001", "NodeDraft: Growing Drafts", "spec", days=1)
    assert list(covers(desk_of(owned, cards=[new]))) == []
    new.summary = "本文提出 NodeDraft，让草稿逐个节点长出来。"
    draft = next(covers(desk_of(owned, cards=[new])))
    assert draft.dek == (
        "昨天提交，和LineDraft都研究投机解码。作者提出NodeDraft，让草稿逐个节点长出来。"
    )
    new.summary = ""
    english = next(covers(desk_of(owned, cards=[new], lang="en")))
    assert english.title == "NodeDraft: Growing Drafts"


# ---------- 一个数字 ----------


def test_number_comes_with_what_it_measures_and_its_discount() -> None:
    cite = Cite(page=6, quote="3.3x faster on average", found=True)
    stat = Stat(value="3.3x", label="平均加速", note="比自回归解码", cite=cite)
    read = reading(stats=[stat], limitations=["3.3 倍是平均值：长文本只有 1.4 倍。"])
    (draft,) = numbers(desk_of(paper("a", "TreeDraft", "spec", reading=read)))
    assert (draft.title, draft.dek) == ("3.3×", "TreeDraft的平均加速：比自回归解码。")
    owned = cite.model_copy(update={"paper": "task:a"})
    assert block_of(draft, StatsBlock).items[0].cite == owned
    assert draft.grounds is not None
    assert draft.grounds.what == stat.label
    assert draft.grounds.finding.evidence.quote == cite.quote
    assert "长文本只有1.4倍" in str(draft.blocks[-1])


def test_older_readings_give_the_number_in_their_claims() -> None:
    findings = [
        ("延迟从 90 降至 30 ms，降低 67%", 4, "latency drops from 90 to 30, 67%")
    ]
    read = reading(findings=findings)
    (draft,) = numbers(desk_of(paper("a", "TreeDraft", "spec", reading=read)))
    assert (draft.title, draft.dek) == ("67%", "TreeDraft把延迟从90 ms降到30 ms。")
    assert draft.grounds is not None
    assert draft.grounds.finding.claim == findings[0][0]
    bars = block_of(draft, BarsBlock)
    assert [(bar.label, bar.value) for bar in bars.items] == [
        ("之前", 90),
        ("之后", 30),
    ]


def test_number_comparisons_use_a_single_table_column(tmp_path: Path) -> None:
    row = write_paper(
        tmp_path,
        r"""\begin{table}\caption{Validation results.}
        \begin{tabular}{lcc}\toprule
        Method & \multicolumn{2}{c}{Validation}\\
         & Cost & Accuracy\\ \midrule
        Baseline & 11.5 & 65.2\\
        Solver & 10.8 & 73.1\\
        Ours & 9.2 & $81.2\pm 1.2$\\ \bottomrule
        \end{tabular}\end{table}""",
        r"\usepackage{booktabs}",
    )
    tables = read_tables(tmp_path, row, [], None)
    assert series_with(tables, "81.2", "", "", "MethodX") is None
    claim = "准确率为81.2，成本为9.2。"
    series = series_with(tables, "81.2", claim, "Ours 9.2 81.2 ± 1.2", "MethodX")
    assert series
    assert labels_of(series, claim, "MethodX") == ["Baseline", "Solver", "MethodX"]
    assert [c.number.value for c in series.cells() if c.number] == [65.2, 73.1, 81.2]


@pytest.mark.parametrize(
    ("text", "value"),
    [
        ("81.2", 81.2),
        ("81.2_±0.3", 81.2),
        ("81.2 ± 0.3", 81.2),
        ("81.2 +/- 0.3", 81.2),
        ("81.2 (0.3)", 81.2),
        ("81.2†", 81.2),
        ("81.2**", 81.2),
        ("81.2^a", 81.2),
        ("81.2% ↑", 81.2),
        ("1,204", 1204),
        ("–", None),
        ("82–84", None),
        ("> 24 h", None),
        ("81.2 / 79.3", None),
    ],
)
def test_a_cell_says_one_number_whatever_is_written_around_it(
    text: str, value: float | None
) -> None:
    found = main_number(text)
    assert (found.value if found else None) == value


@pytest.mark.parametrize(
    "read",
    [
        reading(findings=[("速度提升 5 倍", 3, "it is much faster")]),
        reading(limitations=[]),
    ],
    ids=["not in the quote", "nothing to discount"],
)
def test_number_that_cannot_be_checked_or_questioned_is_not_told(
    read: InsightReading,
) -> None:
    assert list(numbers(desk_of(paper("a", "TreeDraft", "spec", reading=read)))) == []


def test_number_is_told_once_and_the_body_starts_with_how_it_was_measured() -> None:
    claim = "单张 H200 上：延迟从 90 降至 30 ms，降低 67%；长文本没有测。"
    read = reading(findings=[(claim, 4, "latency drops from 90 to 30, 67%")])
    (draft,) = numbers(desk_of(paper("a", "TreeDraft", "spec", reading=read)))
    assert text_of(draft) == "测试条件：单张H200。长文本没有测。[1]"
    alone = reading(findings=[("速度提升 2 倍", 3, "2x faster")])
    (draft,) = numbers(desk_of(paper("a", "TreeDraft", "spec", reading=alone)))
    assert draft.dek == "TreeDraft：速度提升2倍。"
    assert text_of(draft) == "点开这里的角标，可以看到原文怎么说。[1]"


def test_number_is_followed_alone_when_a_claim_pairs_it_with_another() -> None:
    claim = "先算好时成本/时延增益从 1 万行的 9×/1.6× 升至 1000 万行的 728×/320×。"
    read = reading(
        findings=[(claim, 8, "10,000,000 2.5x 5x 728x 320x")],
        limitations=["1000 万行的时延/成本增益在表1为 991×/792×。"],
    )
    held = paper("a", "TreeDraft", "spec", reading=read)
    (draft,) = numbers(desk_of(held))
    assert (draft.title, draft.dek) == (
        "728×",
        "TreeDraft：先算好时成本增益从1万行的9× 升至1000万行的728×。",
    )
    assert "1000万行的成本增益在表1为792×。" in str(draft.blocks[-1])
    # 封面不专讲其中一个，就说完一个再说下一个。
    cover = next(covers(desk_of(held)))
    assert "成本增益从1万行的9× 升至1000万行的728×，时延增益从1万行的1.6×" in (
        text_of(cover)
    )


def test_reservation_about_something_else_is_not_called_a_discount() -> None:
    findings = [("速度提升 5.3 倍", 3, "5.3x faster")]
    about, other = "5.3 倍只在长文本上成立。", "只测了一个模型。"
    drafts = numbers(
        desk_of(
            *(
                paper(
                    key,
                    name,
                    "spec",
                    reading=reading(findings=findings, limitations=[x]),
                )
                for key, name, x in (
                    ("a", "TreeDraft", other),
                    ("b", "LineDraft", about),
                )
            )
        )
    )
    told = [(draft.papers, draft.teaser, str(draft.blocks[-1])) for draft in drafts]
    assert [papers for papers, *_ in told] == [["task:b"], ["task:a"]]
    assert ["打什么折扣" in teaser for _, teaser, _ in told] == [True, False]
    assert ["打什么折扣" in block for *_, block in told] == [True, False]


# ---------- 想一想、补一课、空白 ----------


def test_question_shows_how_to_tell_and_whose_guess_it_is() -> None:
    doubt = (
        "收益可能来自加深，而非挑得准。可固定权重，只换选点策略。"
        "若随机选点接近现方案，说明排序可以简化；若明显更差，挑选才有价值。"
    )
    (draft,) = questions(
        desk_of(paper("a", "TreeDraft", "spec", reading=reading(doubt)))
    )
    assert draft.title == "TreeDraft的收益来自加深，还是挑得准？"
    table = block_of(draft, TableBlock)
    assert [[cell.text for cell in row.cells] for row in table.rows] == [
        ["随机选点接近现方案", "排序可以简化"],
        ["明显更差", "挑选才有价值"],
    ]
    assert "不是论文的结论" in text_of(draft)


def test_primer_collects_what_each_paper_says_about_it(tmp_path: Path) -> None:
    step = STEPS[1]
    tellers = [teller(tmp_path, step, key=key) for key in "abc"]
    (draft,) = primers(desk_of(*tellers, cards=cards_of(step)))
    assert draft.title == "Medusa"
    assert draft.dek == "你库里有3篇引用了它，你还没有收进来。"
    assert text_of(draft).count(tight(step[3])) == len(tellers)
    citing = ["task:a", "task:b", "task:c"]
    assert sorted({cite.paper for cite in iter_cites(draft.blocks)}) == citing
    assert sorted(x.paper for x in block_of(draft, PapersBlock).items) == citing
    assert list(primers(desk_of(*tellers[:2], cards=cards_of(step)))) == []


@pytest.mark.parametrize(
    "said",
    [
        "最后，我们又增加了第三个阶段来优化潜在的思考过程",
        "最后，我们沿用 Medusa 的做法又加了一个阶段",
        "这与 Medusa 在主干网络上加解码头的做法一致",
    ],
    ids=["does not name it", "goes on from before", "points back"],
)
def test_primer_uses_only_sentences_that_make_sense_alone(
    tmp_path: Path, said: str
) -> None:
    """没点它的名，或要靠上文才懂的话不算；剩一篇说得清的，就不列各自的说法。"""
    aid, title, day, *told = STEPS[1]
    tellers = [teller(tmp_path, STEPS[1], key="a")] + [
        teller(tmp_path, (aid, title, day, said, told[1]), key=key) for key in "bc"
    ]
    bare, known = cards_of(STEPS[1], STEPS[1])
    assert list(primers(desk_of(*tellers, cards=[bare]))) == []
    known.summary = "本文提出 Medusa，在主干网络上加几个解码头。"
    (draft,) = primers(desk_of(*tellers, cards=[known]))
    assert "各自是怎么说的" not in text_of(draft)
    assert "作者提出Medusa" in text_of(draft)


def test_gap_names_both_sides_and_says_where_it_holds() -> None:
    roots = tuple(reference(f"Root {i}", f"2501.3000{i}") for i in range(4))
    fast = [
        paper(f"f{i}", f"FastDraft{i}: Drafting", "spec", group="fast", refs=roots)
        for i in range(2)
    ]
    video = [
        paper(f"v{i}", f"LongClip{i}: Watching", "video", group="video", refs=roots)
        for i in range(2)
    ]
    groups = {"fast": "推理加速", "video": "视频理解"}
    draft = next(gaps_between(desk_of(*fast, *video, groups=groups)))
    assert draft.title.startswith("投机解码，能不能用在")
    assert "这里只看了你库里的论文。" in text_of(draft)
    ask = block_of(draft, CalloutBlock)
    # 界面给每种语气配了说法：idea 是「可以试试」，question 是「没说清」。
    assert (ask.tone, ask.title) == ("idea", "可以这样问下去")


def test_stories_from_chinese_readings_are_not_told_in_english() -> None:
    desk = desk_of(*pair(), lang="en")
    assert [list(kind(desk)) for kind in (numbers, questions, versus)] == [[], [], []]
