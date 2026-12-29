"""没有细读的论文：论点里原文撑得住的那一半当依据，其余只进小结。"""

from __future__ import annotations

import pytest
from explore_library import paper, reading

from texlate.server.evidence import Pages
from texlate.server.explore.skimming import backed, summary

_ROW = "FrameLite 65.7 532.3"
_PAGES = Pages(
    {
        1: "We distill a small video encoder from a large one.",
        3: f"Table 1: Latency\n{_ROW}\nTeacher 65.3 814.5",
    }
)


@pytest.mark.parametrize(
    ("claim", "quote", "kept", "rest"),
    [
        (
            "时延降到 532.3 毫秒；显存也省了 40%。",
            _ROW,
            "时延降到 532.3 毫秒",
            "显存也省了 40%。",
        ),
        (
            "准确率 65.7（原模型 65.3；差 0.4）。",
            _ROW,
            "准确率 65.7（原模型 65.3；差 0.4）。",
            "",
        ),
        (
            "学生直接预测合并后的词元；因此不必再压缩。",
            "The student predicts merged tokens directly.",
            "学生直接预测合并后的词元",
            "因此不必再压缩。",
        ),
        (
            "时延大降：从 814.5 到 532.3 毫秒。",
            "FrameLite is much faster than its teacher.",
            "时延大降",
            "从 814.5 到 532.3 毫秒。",
        ),
        (
            "分 3 步训练；其中 2 步是蒸馏。",
            "We distill the encoder in two steps.",
            "分 3 步训练",
            "其中 2 步是蒸馏。",
        ),
        ("", _ROW, "", ""),
    ],
    ids=[
        "数字各有出处",
        "括号里的话不拆开",
        "不带数的只认第一句",
        "冒号后的数对不上",
        "小整数说明不了什么",
        "没有论点",
    ],
)
def test_a_claim_keeps_only_what_its_quote_supports(
    claim: str, quote: str, kept: str, rest: str
) -> None:
    assert backed(claim, quote) == (kept, rest)


def test_the_rest_of_a_claim_is_told_without_a_source() -> None:
    finding = ("时延降到 532.3 毫秒；显存也省了 40%。", 3, _ROW)
    invented = ("快了十倍", 3, "ten times faster")
    lite = paper("lite", "FrameLite", reading=reading(findings=[finding, invented]))
    skimmed = summary(lite, _PAGES)
    (quote,) = skimmed.quotes
    assert (quote.page, quote.quote, quote.says) == (3, _ROW, "时延降到 532.3 毫秒")
    assert skimmed.note == "省时但不涨点\n显存也省了 40%。"
    assert skimmed.pages == []


def test_a_paper_nobody_studied_speaks_through_its_abstract() -> None:
    known, unprinted = _PAGES.pages[1], "The training data will never be released."
    lite = paper("lite", "FrameLite", f"{known} It is fast. {unprinted}")
    unread, printed = summary(lite, None), summary(lite, _PAGES)
    assert [(q.page, q.quote) for q in unread.quotes] == [
        (None, known),
        (None, unprinted),
    ]
    assert [(q.page, q.quote) for q in printed.quotes] == [(1, known)]
