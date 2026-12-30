"""论文的称呼：有名字用名字，没有就取题目里能单独看懂的一截，各处都一样。"""

from __future__ import annotations

from typing import Literal

import pytest

from texlate.server.explore.excerpt import (
    clip,
    naming,
    nickname,
    short_title,
    titled,
)
from texlate.server.schemas.explore import PaperCard


@pytest.mark.parametrize(("title", "name"), [
    ("LiteFrame: Efficient Vision Encoders", "LiteFrame"),
    ("Absolute Zero: Reinforced Self-play Reasoning with Zero Data", "Absolute Zero"),
    ("Qwen3 Technical Report", "Qwen3"),
    ("INTELLECT-4: Technical Report", "INTELLECT-4"),
    ("Nemotron 3 Nano Omni: Efficient and Open Intelligence", "Nemotron 3 Nano Omni"),
    ("LookWhen? Fast Video Recognition by Learning When to Compute", "LookWhen"),
    ("iPDB -- Optimizing Semantic SQL Queries", "iPDB"),
    ("Self-Play Fine-Tuning Converts Weak Language Models to Strong Language Models", "SPIN"),
    ("Who Watches the Drafter: A Study of Verification", ""),
    ("GTPO and GRPO-S: Token and Sequence-Level Reward Shaping", "GTPO"),
    ("Encoder-Heavy and Sparse: Allocating Capacity", ""),
    ("Beyond Consensus: Anchoring Self-Evolving Reasoning in Code Execution", ""),
    ("Position: Will We Run Out of Data?", ""),
    ("Image-First Video Encoding", ""),
])  # fmt: skip
def test_a_name_is_what_the_authors_or_everyone_calls_the_paper(
    title: str, name: str
) -> None:
    assert nickname(title) == name
    assert PaperCard(key="k", title=title, title_zh="中文题目：说明").nick == name


@pytest.mark.parametrize(("title_zh", "short"), [
    ("弹性阈值注意力：面向长上下文解码的可学习稀疏性", "弹性阈值注意力"),
    ("通过扩散模型实现与目标属性对齐的高效扇出检索", "高效扇出检索"),
    ("面向大语言模型的样本高效的自训练与自博弈", "自训练与自博弈"),
    ("多粒度时空令牌合并用于视频大语言模型的免训练加速", "多粒度时空令牌合并"),
    ("模型应以多快的速度采信监督信号？在 Tsallis 损失连续谱上训练推理模型", "Tsallis损失连续谱"),
    ("少即是多，但何在？：基于引导关键帧先验的动态标记压缩", "少即是多，但何在？"),
])  # fmt: skip
def test_a_nameless_paper_goes_by_a_telling_part_of_its_chinese_title(
    title_zh: str, short: str
) -> None:
    title = "How Fast Should a Model Commit to Supervision?"
    card = PaperCard(key="k", title=title, title_zh=title_zh)
    assert card.short_zh == short_title(card, "zh") == short


@pytest.mark.parametrize(("title", "short"), [
    ("Give the Drafter a Second Chance to Guess", "Give the Drafter a Second Chance"),
    ("Efficient, Property-Aligned Fan-Out Retrieval via Diffusion", "Property-Aligned Fan-Out Retrieval"),
    ("Position: Will We Run Out of Data? Limits of Scaling", "Will We Run Out of Data?"),
    # 「语言模型训练」说的是领域，不是这篇论文
    ("Training Language Models to Reason Efficiently", "Training Language Models to Reason Efficiently"),
    # 放不下时宁可写完整的一段，也不截断
    ("Are Image Generators Zero-Shot Perceivers? A Rigorous Evaluation", "Are Image Generators Zero-Shot Perceivers?"),
])  # fmt: skip
def test_a_nameless_paper_goes_by_a_telling_part_of_its_english_title(
    title: str, short: str
) -> None:
    card = PaperCard(key="k", title=title)
    assert card.short == card.short_zh == short


def test_a_named_paper_goes_by_its_name_in_both_languages() -> None:
    card = PaperCard(
        key="k", title="CLIP: Learning", title_zh="对比语言图像预训练：学习"
    )
    assert (card.nick, card.short, card.short_zh) == ("CLIP", "CLIP", "CLIP")


@pytest.mark.parametrize(("name", "zh", "en"), [
    ("LiteFrame", "LiteFrame", "LiteFrame"),
    ("π0.5", "π0.5", "π0.5"),
    ("Nemotron 3 Nano Omni", "Nemotron 3 Nano Omni", "Nemotron 3 Nano Omni"),
    ("Property-Aligned Fan-Out Retrieval", "《Property-Aligned Fan-Out Retrieval》", "“Property-Aligned Fan-Out Retrieval”"),
    ("自训练与自博弈", "《自训练与自博弈》", "“自训练与自博弈”"),
])  # fmt: skip
def test_only_titles_are_quoted_in_a_sentence(name: str, zh: str, en: str) -> None:
    assert (titled(name, "zh"), titled(name, "en")) == (zh, en)


def test_naming_many_papers_stops_after_a_few_and_says_how_many() -> None:
    def called(lang: Literal["zh", "en"], *titles: str) -> str:
        return naming([PaperCard(key=t, title=t) for t in titles], lang)

    assert called("zh", "SPIN: Self-Play") == "SPIN"
    assert (
        called("zh", "SPIN: Self-Play", "自训练与自博弈") == "SPIN和《自训练与自博弈》"
    )
    assert called("zh", "自训练与自博弈", "高效扇出检索", "SPIN: x") == (
        "《自训练与自博弈》《高效扇出检索》等3篇"
    )
    assert called("en", "SPIN: x", "MARS: x", "CLIP: x") == (
        "SPIN, MARS and others (3 in all)"
    )


def test_clipped_text_ends_on_a_whole_word() -> None:
    assert clip("自训练与自博弈在大模型中的应用", 8) == "自训练与自博弈…"
    assert clip("The Cost of Reasoning in the Wild", 9) == "The Cost…"
    assert clip("短句", 8) == "短句"
