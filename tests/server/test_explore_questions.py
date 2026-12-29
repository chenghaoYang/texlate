"""从精读的推断里提问：改写成问句，不补充原文没有的内容。"""

from __future__ import annotations

import pytest
from explore_library import paper, reading

from texlate.server.explore.questions import puzzles, remarks
from texlate.server.schemas.blocks import Cite, ProseBlock
from texlate.server.schemas.insight import InsightReading, InsightSection


@pytest.mark.parametrize(
    ("doubt", "question"),
    [
        (
            "增益可能主要来自更密的标签，未必来自选择器。",
            "Drafter的增益来自更密的标签，还是选择器？",
        ),
        (
            "比较式记忆若确有收益，可能更多来自记住试过什么，而非归因正确。",
            "比较式记忆的收益来自记住试过什么，还是归因正确？",
        ),
        (
            "价值在“蒸馏成生成器”，RL 是否必要仍待验证。",
            "RL真的必要吗？",
        ),
        (
            "值得迁移的是这一思路，但收益有多少来自“挑得准”仍未知。",
            "Drafter的收益有多少来自“挑得准”？",
        ),
        ("“共训优势”还需检验。", "“共训优势”站得住吗？"),
        (
            "能否安全部署，关键在于不看全量结果就能判断代理是否学会了。",
            "不看全量结果，怎么判断代理是否学会了？",
        ),
        (
            "学生可能尚未追平自己的蒸馏目标，价值主要在省时。",
            "学生追平自己的蒸馏目标了吗？",
        ),
    ],
)
def test_doubt_becomes_a_question(doubt: str, question: str) -> None:
    found = puzzles(paper("a", "Drafter: Second Chance", reading=reading(doubt)))
    assert [puzzle.question for puzzle in found] == [question]


@pytest.mark.parametrize(
    "settled", ["复现它只需要一张卡。", "延迟只算了预填充，没有算解码。"]
)
def test_plain_statement_is_not_turned_into_a_question(settled: str) -> None:
    assert puzzles(paper("a", "Drafter", reading=reading(settled))) == []


def test_question_says_how_to_tell_and_what_each_outcome_means() -> None:
    doubt = (
        "收益可能来自加深，而非挑得准。可固定权重，只换选点策略。"
        "若随机选点接近现方案，说明排序可以简化；若明显更差，挑选才有价值。"
    )
    (puzzle,) = puzzles(paper("a", "Drafter: Two", reading=reading(doubt)))
    assert puzzle.doubt.plain == "收益可能来自加深，而非挑得准。"
    assert puzzle.test == "可固定权重，只换选点策略。"
    assert puzzle.outcomes == (
        ("随机选点接近现方案", "排序可以简化"),
        ("明显更差", "挑选才有价值"),
    )


def test_question_the_insight_asked_brings_the_doubt_about_the_same_numbers() -> None:
    read = reading(
        "基线偏弱：没有同等调参。",
        "延迟对不上：表 5 是 87.4 毫秒，表 3 是 272.6 毫秒。",
        followups=["训练要多久？", "表 5 的 87.4 与表 3 的 272.6 差在哪？"],
    )
    (puzzle,) = puzzles(paper("a", "Drafter", reading=read))
    assert puzzle.question == "表 5 的 87.4 与表 3 的 272.6 差在哪？"
    assert puzzle.doubt.plain.startswith("延迟对不上")


def test_caveats_know_who_raised_them_and_keep_their_sources() -> None:
    text = "### 推断\n- **优势很薄**：只高 0.4。[1]\n\n### 作者承认\n- 只测了视频。[2]"
    cites = [
        Cite(page=8, quote="+0.4", found=True),
        Cite(page=22, quote="only video", found=True),
    ]
    block = ProseBlock(type="prose", text=text, cites=cites)
    sections = [InsightSection(name="trust", blocks=[block])]
    read = InsightReading(status="done", sections=sections)
    found = list(remarks(paper("a", "Drafter", reading=read)))
    assert [(each.text, each.inferred) for each in found] == [
        ("优势很薄：只高 0.4。", True),
        ("只测了视频。", False),
    ]
    assert [each.note.cites[0].page for each in found] == [8, 22]


def test_paper_without_an_insight_has_no_questions() -> None:
    assert puzzles(paper("a", "Drafter")) == []
