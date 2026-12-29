"""正文里引用一篇文献的那句话：单独拿出来也读得通，才能放到星图上。"""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
from dual_kit import marked, write_dual

from texlate.server.explore.citing import citing_sentences, mentions
from texlate.server.explore.passages import Translation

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
    assert citing_sentences(Translation(dual))["main"] == "我们沿用推测解码的接受规则。"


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
    assert citing_sentences(Translation(write_dual(tmp_path, [row]))) == {}


def test_long_sentence_is_cut_to_the_clause_that_cites(tmp_path: Path) -> None:
    """长句只留引用所在的分句及其前后。"""
    padding = "前面铺垫了许多与引用无关的背景说明用来把句子撑长，" * 4
    row = marked(
        padding + "其中检索增强把外部资料放进提示词里 [[CITE_1]]，效果更好。",
        CITE_1=r"\cite{rag}",
    )
    text = citing_sentences(Translation(write_dual(tmp_path, [row])))["rag"]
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
    assert (
        citing_sentences(Translation(dual))["x"] == "我们改进了它们的视频令牌压缩方式。"
    )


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
    assert citing_sentences(Translation(dual), "en") == {"b": said}


def test_new_edition_is_read_again(tmp_path: Path) -> None:
    """重新发布译本以后不再引用旧译文。"""
    dual = write_dual(
        tmp_path,
        [marked("这一节沿用了旧译文里的接受规则 [[CITE_1]]。", CITE_1=r"\cite{x}")],
    )
    before = citing_sentences(Translation(dual, 1))["x"]
    write_dual(
        tmp_path,
        [marked("这一节改用了新译文里的接受规则 [[CITE_1]]。", CITE_1=r"\cite{x}")],
    )
    assert citing_sentences(Translation(dual, 1))["x"] == before
    assert "新译文" in citing_sentences(Translation(dual, 2))["x"]


def test_unreadable_translation_has_no_sentences(tmp_path: Path) -> None:
    """译本缺失时不报错。"""
    assert citing_sentences(Translation(tmp_path / "dual.json")) == {}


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
    said = citing_sentences(Translation(write_dual(tmp_path, [row])))
    assert said == {"x": "我们的思维词元受到潜在推理技术的启发。"}


def test_translated_sentence_keeps_its_original_and_a_trace(tmp_path: Path) -> None:
    """译文后面跟着原文整句，和其中够在 PDF 里认出它的一段；角标和公式处断开。"""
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
    (said,) = mentions(Translation(dual), "zh")["main"]
    assert said.text == said.whole == "我们沿用推测解码的接受规则，它把步长设为 k。"
    assert said.original == (
        "We follow the acceptance rule of speculative decoding with step k per token."
    )
    trace = "We follow the acceptance rule of speculative decoding"
    assert (said.trace, said.page) == (trace, 4)


def test_trace_follows_the_mark_when_it_comes_after_a_name(tmp_path: Path) -> None:
    """「某某 [1] 训练……」说的事在角标之后，紧挨着角标的是对它的称呼。"""
    row = marked("SPC 用对抗博弈训练一个批评模型 [[CITE_1]]。", CITE_1=r"\cite{Main}")
    row["en"] = "While SPC [[CITE_1]] trains a critic through adversarial games."
    (said,) = mentions(Translation(write_dual(tmp_path, [row])), "zh")["main"]
    assert said.trace == "trains a critic through adversarial games."
    assert said.called == "SPC"


@pytest.mark.parametrize("word", ["models", "GANs", "Recently"])
def test_common_words_before_a_mark_are_not_names(tmp_path: Path, word: str) -> None:
    """一类东西的统称不是对那篇文献的称呼。"""
    row = marked("许多工作都在提高小模型的推理能力 [[CITE_1]]。", CITE_1=r"\cite{a}")
    row["en"] = f"Many efforts improve the reasoning of {word} [[CITE_1]]."
    (said,) = mentions(Translation(write_dual(tmp_path, [row])), "zh")["a"]
    assert not said.called


@pytest.mark.parametrize(
    ("zh", "en"),
    [
        (
            "两者都沿用了推测解码的接受规则 [[CITE_1]]。",
            r"Both \name{} and ours follow the rule of speculative decoding [[CITE_1]].",
        ),
        (
            "两者都沿用了推测解码的接受规则 [[CITE_1]]",
            "Both of them follow the acceptance rule of speculative decoding [[CITE_1]]",
        ),
        (
            "两者都沿用了表里推测解码的接受规则 [[CITE_1]]。",
            "Both follow the rule of speculative decoding [[CITE_1]] in [[REF_1]].",
        ),
        (
            "它也沿用了推测解码的接受规则 [[CITE_1]]。",
            "and it follows the acceptance rule of speculative decoding [[CITE_1]].",
        ),
    ],
    ids=["own command", "no full stop", "points at a table", "starts halfway"],
)
def test_sentence_that_cannot_be_read_in_full_is_not_quoted(
    tmp_path: Path, zh: str, en: str
) -> None:
    """照录的原话必须是完整的一句；读不全的只能转述，仍然留着在 PDF 里认出它的一段。"""
    row = marked(zh, CITE_1=r"\cite{Main}", REF_1=r"\ref{t}") | {"en": en}
    (said,) = mentions(Translation(write_dual(tmp_path, [row])), "zh")["main"]
    assert (said.original, said.whole) == ("", "")
    assert said.text
    assert "speculative decoding" in said.trace


def test_name_the_author_defined_is_read_from_the_source(tmp_path: Path) -> None:
    """译文里照抄了作者自定义的命令：源码里查得到就换成名字，查不到就不拿给读者看。"""
    row = marked(
        r"我们在 \systemname 里沿用了推测解码的接受规则 [[CITE_1]]。",
        CITE_1=r"\cite{Main}",
    )
    row["en"] = (
        r"We follow the rule of speculative decoding [[CITE_1]] in \systemname{}."
    )
    dual = write_dual(tmp_path, [row])
    assert mentions(Translation(dual), "zh") == {}
    (tmp_path / "main.tex").write_text(
        r"\documentclass{article}\newcommand{\systemname}{\textsc{TreeDraft}\xspace}"
        r"\begin{document}Hello.\end{document}"
    )
    (said,) = mentions(Translation(dual, 1, tmp_path, "main.tex"), "zh")["main"]
    assert said.text == "我们在 TreeDraft 里沿用了推测解码的接受规则。"
    assert said.original == "We follow the rule of speculative decoding in TreeDraft."


_SCORE = "TreeDraft 在同一套题上取得了 54.1 的得分。"
_BETTER = "这一得分超过了此前表现最好的方法 Medusa [[CITE_1]]。"


@pytest.mark.parametrize(
    ("before", "quoted"),
    [
        ("TreeDraft scores 54.1 on the same tasks.", True),
        ("We also report the speed of every baseline.", False),
        ("", False),
    ],
    ids=["same sentence", "another sentence", "nothing before it"],
)
def test_sentence_pointing_back_is_quoted_with_the_one_before_it(
    tmp_path: Path, before: str, *, quoted: bool
) -> None:
    """「这一得分」说的是上一句里的事，要连上一句一起照录，两种语言得是同一句。"""
    row = marked(_SCORE + _BETTER, CITE_1=r"\cite{Main}")
    better = "This surpasses the previous best method, Medusa [[CITE_1]]."
    row["en"] = f"{before} {better}"
    (said,) = mentions(Translation(write_dual(tmp_path, [row])), "zh")["main"]
    assert said.text == "这一得分超过了此前表现最好的方法 Medusa。"
    assert said.original == (
        f"{before} This surpasses the previous best method, Medusa." if quoted else ""
    )
    assert said.whole == (f"{_SCORE}{said.text}" if quoted else "")


def test_abbreviation_does_not_end_a_sentence(tmp_path: Path) -> None:
    """``et al.``、``vs.`` 后面的大写字母不是下一句。"""
    row = marked("我们的方法比 Medusa 的做法快一倍 [[CITE_1]]。", CITE_1=r"\cite{Main}")
    row["en"] = (
        "Ours is faster in the setting of Cai et al. A100 vs. Medusa [[CITE_1]]."
    )
    (said,) = mentions(Translation(write_dual(tmp_path, [row])), "zh")["main"]
    assert said.original.startswith("Ours is faster")


def test_original_too_short_to_find_has_no_trace(tmp_path: Path) -> None:
    """几个词的片段在 PDF 里到处都是，不当出处。"""
    row = marked("我们沿用推测解码的接受规则 [[CITE_1]]。", CITE_1=r"\cite{Main}")
    row["en"] = "We use it [[CITE_1]] as is."
    (said,) = mentions(Translation(write_dual(tmp_path, [row])), "zh")["main"]
    assert said.text
    assert said.trace == ""


def test_every_mention_is_kept_with_the_clearest_first(tmp_path: Path) -> None:
    """一篇文献引用过几次就有几句，专门说它的排在一串里顺带提到的前面。"""
    dual = write_dual(
        tmp_path,
        [
            marked(
                "相关工作很多，都在提高解码速度 [[CITE_1]]。", CITE_1=r"\cite{a,Main}"
            ),
            marked("我们沿用推测解码的接受规则 [[CITE_2]]。", CITE_2=r"\cite{Main}"),
        ],
    )
    first, second = mentions(Translation(dual), "zh")["main"]
    assert first.alone
    assert not second.alone
    assert first.weight > second.weight


def test_sentence_whose_subject_was_the_mark_is_not_quoted(tmp_path: Path) -> None:
    """角标自己当了主语，去掉以后这句话没头没尾。"""
    row = marked("[[CITE_1]] 提出了一种新的推测解码接受规则。", CITE_1=r"\citet{Main}")
    assert mentions(Translation(write_dual(tmp_path, [row])), "zh") == {}
