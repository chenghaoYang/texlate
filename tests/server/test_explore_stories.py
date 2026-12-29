"""今日刊的各种故事：只由数得出来的事实和作者的原话写成，凑不齐就不写。"""

from __future__ import annotations

from datetime import date
from typing import TYPE_CHECKING, Any

import pytest
from dual_kit import marked, write_dual
from explore_library import (
    NOW,
    TODAY,
    Shelf,
    library,
    outside,
    paper,
    reading,
    reference,
)

from texlate.server.explore.excerpt import tight
from texlate.server.explore.stories.cover import covers
from texlate.server.explore.stories.gap import gaps_between
from texlate.server.explore.stories.number import numbers
from texlate.server.explore.stories.primer import primers
from texlate.server.explore.stories.question import questions
from texlate.server.explore.stories.thread import threads
from texlate.server.explore.stories.versus import versus
from texlate.server.schemas.blocks import (
    BarsBlock,
    Cite,
    PapersBlock,
    ProseBlock,
    QuoteBlock,
    Stat,
    StatsBlock,
    TableBlock,
    TimelineBlock,
    iter_cites,
)

if TYPE_CHECKING:
    from pathlib import Path

    from texlate.server.explore.corpus import Corpus, LibraryPaper
    from texlate.server.explore.stories.desk import Desk, Draft
    from texlate.server.schemas.explore import PaperCard
    from texlate.server.schemas.insight import InsightReading

#: 编号、题目、投稿日期，和库内论文介绍它的那句话的译文与原文
_STEPS = (
    (
        "2211.17192",
        "SpecDec: Fast Inference from Transformers",
        "2022-11-30",
        "SpecDec 让小模型先猜几个词元，再由大模型一次验证",
        "SpecDec lets a small model guess several tokens before verification",
    ),
    (
        "2401.10774",
        "Medusa: Multiple Decoding Heads",
        "2024-01-19",
        "Medusa 在主干网络上加了几个解码头来并行起草",
        "Medusa adds several decoding heads on top of the backbone",
    ),
    (
        "2401.15077",
        "EAGLE: Rethinking Feature Uncertainty",
        "2024-01-26",
        "EAGLE 改为在特征层面预测下一个词元",
        "EAGLE predicts the next token at the feature level instead",
    ),
    (
        "2506.11111",
        "Sequoia: Hardware-Aware Trees",
        "2025-06-10",
        "Sequoia 把草稿摆成一棵树再一起验证",
        "Sequoia arranges the drafts as a tree and verifies them together",
    ),
)
_AGAINST = (
    "与 Medusa 不同，我们的草稿树会随上下文改变形状",
    "Unlike Medusa, our draft tree changes its shape with the context",
)


def _cards(*steps: tuple[str, ...]) -> list[PaperCard]:
    return [
        outside(aid, title, "spec", days=(TODAY - date.fromisoformat(day)).days)
        for aid, title, day, *_ in steps
    ]


def _says(zh: str, en: str, key: str) -> dict[str, Any]:
    row = marked(f"{zh} [[CITE_1]]。", CITE_1=rf"\cite{{{key}}}")
    return row | {"en": f"{en} [[CITE_1]]."}


def _teller(
    folder: Path,
    *steps: tuple[str, ...],
    key: str = "a",
    mentions: int = 2,
    **more: Any,  # noqa: ANN401 -- 转交 paper 的可选字段
) -> LibraryPaper:
    """一篇库内论文，正文逐一介绍了 ``steps`` 里的文献。"""
    folder = folder / key
    folder.mkdir()
    refs = [
        reference(title, aid, int(day[:4]), mentions, (aid,))
        for aid, title, day, *_ in steps
    ]
    told = paper(
        key,
        f"TreeDraft{key.upper()}: Faster Decoding",
        "spec",
        refs=tuple(refs),
        **more,
    )
    rows = [_says(zh, en, aid) for aid, _, _, zh, en in steps]
    pages = {f"s{seq}": {"o": seq + 2, "t": seq + 2} for seq in range(len(rows))}
    told.dual = write_dual(folder, rows, **pages)
    return told


def _desk(
    *papers: LibraryPaper,
    cards: list[PaperCard] | None = None,
    **state: Any,  # noqa: ANN401 -- 转交语料的可选字段
) -> Desk:
    corpus: Corpus = library(*papers, groups=state.pop("groups", {}), **state)
    return Shelf(cards or []).desk(corpus)


def _text(draft: Draft) -> str:
    return "\n".join(b.text for b in draft.blocks if isinstance(b, ProseBlock))


def _block[Kind](draft: Draft, kind: type[Kind]) -> Kind:
    return next(block for block in draft.blocks if isinstance(block, kind))


# ---------- 一条脉络 ----------


def test_thread_orders_the_steps_by_date_in_the_words_of_your_papers(
    tmp_path: Path,
) -> None:
    desk = _desk(_teller(tmp_path, *reversed(_STEPS)), cards=_cards(*_STEPS))
    draft = next(threads(desk))
    assert draft.title == "投机解码：从SpecDec到Sequoia"
    assert draft.dek == "2022年11月到2025年6月，4篇论文各改了哪一步。"
    line = _block(draft, TimelineBlock)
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


def test_three_steps_are_not_a_thread(tmp_path: Path) -> None:
    desk = _desk(_teller(tmp_path, *_STEPS[:3]), cards=_cards(*_STEPS[:3]))
    assert list(threads(desk)) == []


def test_what_a_paper_says_of_itself_is_not_a_step(tmp_path: Path) -> None:
    aid, title, day, *_ = _STEPS[1]
    steps = (*_STEPS[:1], (aid, title, day, *_AGAINST), *_STEPS[2:])
    desk = _desk(_teller(tmp_path, *steps), cards=_cards(*steps))
    assert list(threads(desk)) == []


# ---------- 两种做法 ----------


def test_contrast_quotes_the_one_who_makes_it_and_says_so(tmp_path: Path) -> None:
    aid, title, day, *_ = _STEPS[1]
    step = (aid, title, day, *_AGAINST)
    desk = _desk(_teller(tmp_path, step, mentions=6), cards=_cards(step))
    draft = next(versus(desk))
    assert draft.title == "TreeDraftA和Medusa，差在哪"
    assert draft.dek == "《TreeDraftA》里有一句直接的比较，全文6次提到对方。"
    quote = _block(draft, QuoteBlock)
    assert quote.translation == f"{_AGAINST[0]}。"
    assert (quote.cite.paper, quote.cite.page) == ("task:a", 2)
    assert quote.text.startswith(_AGAINST[1])
    assert "这是《TreeDraftA》一方的说法。" in _text(draft)


def _pair() -> list[LibraryPaper]:
    roots = tuple(reference(f"Root {i}", f"2501.3000{i}") for i in range(4))
    return [
        paper("a", "TreeDraft: Drafting Trees", "spec", refs=roots, reading=reading()),
        paper("b", "LineDraft: Drafting Lines", "spec", refs=roots, reading=reading()),
    ]


def test_two_library_papers_are_laid_side_by_side() -> None:
    draft = next(versus(_desk(*_pair())))
    assert draft.title == "投机解码，两种做法"
    assert draft.dek == (
        "你库里的两篇都研究它，有4篇相同的参考文献，却谁也没有引用谁。"
    )
    table = _block(draft, TableBlock)
    assert [column.paper for column in table.columns] == ["task:a", "task:b"]
    found = next(row for row in table.rows if row.label == "测到的")
    assert found.cells[1].text == "速度提升2倍。"
    assert found.cells[1].cite is not None
    assert found.cells[1].cite.paper == "task:b"


def test_distant_papers_are_not_compared() -> None:
    far = paper("b", "BirdPath: Migration", "bird", reading=reading())
    near, _ = _pair()
    assert list(versus(_desk(near, far))) == []


# ---------- 封面 ----------


def test_cover_is_a_library_paper_you_have_not_opened() -> None:
    doubt = "增益可能主要来自更密的标签，未必来自选择器。"
    unread = paper(
        "a", "TreeDraft: Drafting Trees", "spec", reading=reading(doubt), age=3
    )
    opened = paper(
        "b", "LineDraft: Drafting Lines", "spec", reading=reading(), opened=NOW
    )
    (draft,) = covers(_desk(unread, opened))
    assert draft.leads == ["task:a"]
    assert draft.dek == "收进来3天了，还没打开过。省时但不涨点。"
    assert "速度提升2倍" in _text(draft)
    assert {cite.paper for cite in iter_cites(draft.blocks)} == {"task:a"}
    near = _block(draft, PapersBlock)
    assert [(p.paper, p.reason) for p in near.items] == [
        ("task:b", "和《TreeDraft》都研究投机解码")
    ]


def test_cover_can_be_what_your_paper_keeps_mentioning(tmp_path: Path) -> None:
    step = _STEPS[1]
    told = _teller(tmp_path, step, mentions=12, opened=NOW)
    draft = next(covers(_desk(told, cards=_cards(step))))
    assert draft.title == "《TreeDraftA》提到12次的《Medusa》"
    assert draft.papers == ["arxiv:2401.10774", "task:a"]
    assert f"{tight(step[3])}。[1]" in _text(draft)
    assert draft.dek.startswith("你还没有收进来。")


def test_new_paper_is_a_cover_only_when_it_can_be_introduced() -> None:
    owned = paper("b", "LineDraft: Drafting Lines", "spec", opened=NOW)
    new = outside("2612.00001", "NodeDraft: Growing Drafts", "spec", days=1)
    assert list(covers(_desk(owned, cards=[new]))) == []
    new.summary = "本文提出 NodeDraft，让草稿逐个节点长出来。"
    draft = next(covers(_desk(owned, cards=[new])))
    assert draft.dek == (
        "昨天提交，和《LineDraft》都研究投机解码。本文提出NodeDraft，让草稿逐个节点长出来。"
    )
    new.summary = ""
    english = next(covers(_desk(owned, cards=[new], lang="en")))
    assert english.title == "NodeDraft: Growing Drafts"


# ---------- 一个数字 ----------


def test_number_comes_with_what_it_measures_and_its_discount() -> None:
    cite = Cite(page=6, quote="3.3x faster on average")
    stat = Stat(value="3.3x", label="平均加速", note="比自回归解码", cite=cite)
    read = reading(stats=[stat], limitations=["3.3 倍是平均值：长文本只有 1.4 倍。"])
    (draft,) = numbers(_desk(paper("a", "TreeDraft", "spec", reading=read)))
    assert (draft.title, draft.dek) == ("3.3×", "平均加速，比自回归解码")
    assert _block(draft, StatsBlock).items[0].cite == Cite(
        paper="task:a", page=6, quote=cite.quote
    )
    assert "长文本只有1.4倍" in str(draft.blocks[-1])


def test_older_readings_give_the_number_in_their_claims() -> None:
    findings = [
        ("延迟从 90 降至 30 ms，降低 67%", 4, "latency drops from 90 to 30, 67%")
    ]
    read = reading(findings=findings)
    (draft,) = numbers(_desk(paper("a", "TreeDraft", "spec", reading=read)))
    assert draft.title == "67%"
    bars = _block(draft, BarsBlock)
    assert [(bar.label, bar.value) for bar in bars.items] == [
        ("之前", 90),
        ("之后", 30),
    ]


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
    assert list(numbers(_desk(paper("a", "TreeDraft", "spec", reading=read)))) == []


# ---------- 想一想、补一课、空白 ----------


def test_question_shows_how_to_tell_and_whose_guess_it_is() -> None:
    doubt = (
        "收益可能来自加深，而非挑得准。可固定权重，只换选点策略。"
        "若随机选点接近现方案，说明排序可以简化；若明显更差，挑选才有价值。"
    )
    (draft,) = questions(_desk(paper("a", "TreeDraft", "spec", reading=reading(doubt))))
    assert draft.title == "TreeDraft的收益来自加深，还是挑得准？"
    table = _block(draft, TableBlock)
    assert [[cell.text for cell in row.cells] for row in table.rows] == [
        ["随机选点接近现方案", "排序可以简化"],
        ["明显更差", "挑选才有价值"],
    ]
    assert "不是论文的结论" in _text(draft)


def test_primer_collects_what_each_paper_says_about_it(tmp_path: Path) -> None:
    step = _STEPS[1]
    tellers = [_teller(tmp_path, step, key=key) for key in "abc"]
    (draft,) = primers(_desk(*tellers, cards=_cards(step)))
    assert draft.title == "Medusa"
    assert draft.dek.endswith("都引用了它，你还没有收进来。")
    assert _text(draft).count(tight(step[3])) == len(tellers)
    assert {cite.paper for cite in iter_cites(draft.blocks)} == {
        "task:a",
        "task:b",
        "task:c",
    }
    assert list(primers(_desk(*tellers[:2], cards=_cards(step)))) == []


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
    draft = next(gaps_between(_desk(*fast, *video, groups=groups)))
    assert draft.title.startswith("投机解码，能不能用在")
    assert "这里只看了你库里的论文。" in _text(draft)


def test_stories_from_chinese_readings_are_not_told_in_english() -> None:
    desk = _desk(*_pair(), lang="en")
    assert [list(kind(desk)) for kind in (numbers, questions, versus)] == [[], [], []]
