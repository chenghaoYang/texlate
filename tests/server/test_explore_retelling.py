"""转述论文自己的话，和从几种说法里挑没读过的人也看得懂的一句。"""

from __future__ import annotations

import pytest

from texlate.server.explore.stories.plainest import jargon, plainest
from texlate.server.explore.stories.retelling import retold

_TITLE = "TreeDraft: Faster Decoding 树状草稿加速解码"


@pytest.mark.parametrize(
    ("said", "told"),
    [
        (
            "我们提出了TreeDraft，这是一种把草稿摆成树的方法。",
            "TreeDraft是一种把草稿摆成树的方法。",
        ),
        (
            "来自某大学的研究人员开发了TreeDraft（TD），一个轻量级模块，能并行起草。",
            "TreeDraft（TD）是一个轻量级模块，能并行起草。",
        ),
        (
            "TreeDraft引入了一种起草框架，用树来验证。",
            "TreeDraft是一种起草框架，用树来验证。",
        ),
        (
            "本文评估了 3 种做法，我们的结论不变。",
            "作者评估了3种做法，作者的结论不变。",
        ),
        ("加速 8×，与本文方法相近。", "加速8倍，与这篇论文方法相近。"),
        (
            "To speed it up, we present TreeDraft (TD), a tree of drafts.",
            "TreeDraft (TD) is a tree of drafts.",
        ),
        (
            "We address these limits by introducing TreeDraft, a new tree of drafts.",
            "TreeDraft is a new tree of drafts.",
        ),
        (
            "We introduce TreeDraft, which verifies a tree at once.",
            "TreeDraft verifies a tree at once.",
        ),
        (
            "We introduce Hard-STEM, a benchmark, and develop a verifier.",
            "The authors introduce Hard-STEM, a benchmark, and develop a verifier.",
        ),
        (
            "In our tests we find that it works.",
            "In their tests the authors find that it works.",
        ),
    ],
)
def test_a_paper_is_spoken_of_in_the_third_person(said: str, told: str) -> None:
    assert retold(said) == told


def _plainest(told: str, *texts: str, name: str = "TreeDraft") -> str:
    return plainest(told, texts, _TITLE, name)


def test_a_measured_result_beats_a_verdict_full_of_jargon() -> None:
    summary = (
        "针对解码太慢的问题，论文提出TreeDraft。"
        "实验表明，该方法把端到端延迟降低了35%，并且显存略有下降。"
    )
    verdict = "Qwen-VL上drafter换成TD，prefill省三成。"
    assert _plainest(verdict, summary) == "TreeDraft把端到端延迟降低了35%。"
    assert _plainest(verdict, summary, name="") == "文中的办法把端到端延迟降低了35%。"
    assert _plainest(verdict) == verdict


@pytest.mark.parametrize(
    ("drawback", "told"),
    [
        ("但显存翻倍", "TreeDraft把延迟降低了35%，但显存翻倍。"),
        (
            "但部署时还要另外准备一份更大的词表、配套的索引和一台专门用来验证草稿的机器",
            "论文提出TreeDraft，把草稿摆成一棵树一起验证。",
        ),
    ],
    ids=["short enough to tell", "too long, so neither is told"],
)
def test_a_result_is_not_told_without_its_drawback(drawback: str, told: str) -> None:
    summary = "论文提出TreeDraft，把草稿摆成一棵树一起验证。"
    result = f"TreeDraft把延迟降低了35%，{drawback}。"
    assert _plainest("", summary + result) == told


def test_half_of_a_pair_is_not_told() -> None:
    long = (
        "又在十二个公开的评测集合上全面超过了规模是它两到十二倍的各种专用模型和通用模型"
    )
    summary = f"TreeDraft是一种把草稿摆成一棵树再一起验证的解码方法。TreeDraft既优于专用模型，{long}。"
    assert _plainest("", summary).startswith("TreeDraft是一种")


def test_what_it_does_beats_what_it_asks() -> None:
    summary = "论文研究如何在不增加显存的前提下让大语言模型解码得更快。"
    abstract = "本文提出TreeDraft，把几个词元的草稿摆成一棵树再一起验证。"
    assert _plainest("", summary, abstract) == (
        "作者提出TreeDraft，把几个词元的草稿摆成一棵树再一起验证。"
    )
    assert _plainest("", summary) == summary


def test_words_a_newcomer_knows_are_not_jargon() -> None:
    assert jargon("用LLM在GPU上跑（KV缓存）") == 0
    assert jargon("TreeDraft的prefill", {"treedraft"}) < jargon("TTFT和prefill")
