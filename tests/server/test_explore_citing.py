"""正文里引用一篇文献的那句话：单独拿出来也读得通，才能放到星图上。"""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
from dual_kit import marked, write_dual

from texlate.server.explore.citing import Said, citations, citing_sentences

if TYPE_CHECKING:
    from pathlib import Path


def test_citing_sentence_prefers_the_most_dedicated_mention(tmp_path: Path) -> None:
    """一次引一串的不如专门说它的那一句。"""
    dual = write_dual(
        tmp_path,
        [
            marked(
                "相关工作很多，都在提高解码速度 [[CITE_1]]。", CITE_1=r"\cite{a,b,Main}"
            ),
            marked(
                "我们沿用推测解码的接受规则 [[CITE_2]]。", CITE_2=r"\citep[见][]{Main}"
            ),
        ],
    )
    assert citing_sentences(dual, 1)["main"] == "我们沿用推测解码的接受规则。"


@pytest.mark.parametrize(
    "zh",
    [
        "结果见表 [[REF_1]] 的最后一行 [[CITE_1]]。",
        "我们的方法 [[CMD_1]] 沿用了同样的设置 [[CITE_1]]。",
        "这一步的做法与 [[CITE_1]] 等人的完全一致，没有区别。",
        "太短 [[CITE_1]]。",
    ],
)
def test_sentences_that_need_context_are_not_quoted(tmp_path: Path, zh: str) -> None:
    """指向图表、缺了方法名或把引用当人名的句子，单独拿出来读不懂。"""
    row = marked(zh, CITE_1=r"\cite{x}", REF_1=r"\ref{t}", CMD_1=r"\ours{}")
    assert citing_sentences(write_dual(tmp_path, [row]), 1) == {}


def test_long_sentence_is_cut_to_the_clause_that_cites(tmp_path: Path) -> None:
    """长句只留引用所在的分句及其前后。"""
    padding = "前面铺垫了许多与引用无关的背景说明用来把句子撑长，" * 4
    row = marked(
        padding + "其中检索增强把外部资料放进提示词里 [[CITE_1]]，效果更好。",
        CITE_1=r"\cite{rag}",
    )
    text = citing_sentences(write_dual(tmp_path, [row]), 1)["rag"]
    assert "检索增强把外部资料放进提示词里" in text
    assert len(text) < len(padding)


def test_sentence_that_states_a_relation_wins_over_a_longer_one(tmp_path: Path) -> None:
    """说明「改进」「不同于」的一句，比只是顺带提到的长句更有用。"""
    dual = write_dual(
        tmp_path,
        [
            marked(
                "视频理解模型在过去两年里进展很快，出现了许多新的数据集和评测 [[CITE_1]]。",
                CITE_1=r"\cite{x}",
            ),
            marked("我们改进了它们的视频令牌压缩方式 [[CITE_1]]。", CITE_1=r"\cite{x}"),
        ],
    )
    assert citing_sentences(dual, 1)["x"] == "我们改进了它们的视频令牌压缩方式。"


def test_english_interface_quotes_the_original(tmp_path: Path) -> None:
    """英文界面用原文，引用充当句子成分的不取。"""
    dual = write_dual(
        tmp_path,
        [
            marked(
                "Following [[CITE_1]], we train the drafter on model outputs only.",
                side="en",
                CITE_1=r"\citet{a}",
            ),
            marked(
                "We build on speculative decoding with a learned stopping rule"
                " [[CITE_1]]. It works.",
                side="en",
                CITE_1=r"\citep{b}",
            ),
        ],
    )
    said = "We build on speculative decoding with a learned stopping rule."
    assert citing_sentences(dual, 1, "en") == {"b": said}


def test_new_edition_is_read_again(tmp_path: Path) -> None:
    """重新发布译本以后不再引用旧译文。"""
    dual = write_dual(
        tmp_path,
        [marked("这一节沿用了旧译文里的接受规则 [[CITE_1]]。", CITE_1=r"\cite{x}")],
    )
    before = citing_sentences(dual, 1)["x"]
    write_dual(
        tmp_path,
        [marked("这一节改用了新译文里的接受规则 [[CITE_1]]。", CITE_1=r"\cite{x}")],
    )
    assert citing_sentences(dual, 1)["x"] == before
    assert "新译文" in citing_sentences(dual, 2)["x"]


def test_unreadable_translation_has_no_sentences(tmp_path: Path) -> None:
    """译本缺失时不报错。"""
    assert citing_sentences(tmp_path / "dual.json", 1) == {}


@pytest.mark.parametrize(
    "lead", [r"\textbf{Latent Reasoning.}", "[[CMD_2]]"], ids=["plain", "own command"]
)
def test_run_in_heading_is_not_part_of_the_sentence(tmp_path: Path, lead: str) -> None:
    """段首与正文连写的小标题不算那句话的一部分。"""
    row = marked(
        lead + " 我们的思维词元受到潜在推理技术的启发 [[CITE_1]]。",
        CITE_1=r"\cite{x}",
        CMD_2=r"\xhdr{Latent Reasoning.}",
    )
    said = citing_sentences(write_dual(tmp_path, [row]), 1)
    assert said == {"x": "我们的思维词元受到潜在推理技术的启发。"}


def test_translated_sentence_keeps_a_trace_of_the_original(tmp_path: Path) -> None:
    """译文后面跟着原文里最长的一段和页码，供到 PDF 里核对；公式和角标处断开。"""
    row = marked(
        "我们沿用推测解码的接受规则 [[CITE_1]]，它把步长设为 [[MATH_1]]。",
        CITE_1=r"\cite{Main}",
        MATH_1="$k$",
    )
    row["en"] = (
        "Drafts are cheap. We follow the acceptance rule of speculative decoding"
        " [[CITE_1]] with step [[MATH_1]] per token."
    )
    dual = write_dual(tmp_path, [row], s0={"o": 4, "t": 5})
    assert citations(dual, 1, "zh")["main"] == Said(
        text="我们沿用推测解码的接受规则，它把步长设为 k。",
        original="We follow the acceptance rule of speculative decoding",
        page=4,
    )


def test_original_too_short_to_find_is_left_out(tmp_path: Path) -> None:
    """几个词的片段在 PDF 里到处都是，不当出处。"""
    row = marked("我们沿用推测解码的接受规则 [[CITE_1]]。", CITE_1=r"\cite{Main}")
    row["en"] = "We use it [[CITE_1]] as is."
    said = citations(write_dual(tmp_path, [row]), 1, "zh")["main"]
    assert said.text
    assert said.original == ""
