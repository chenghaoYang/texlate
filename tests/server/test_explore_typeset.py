"""助手写的字和全站排得一样：中文配全角标点，公式里的反斜杠不丢，原文不动。"""

from __future__ import annotations

import pytest

from texlate.server.explore.typeset import formula, typeset, unescaped


@pytest.mark.parametrize(
    ("written", "shown"),
    [
        ("先别继续加长:摘要称,在中等预算停下", "先别继续加长：摘要称，在中等预算停下"),
        ("**原因**: 因为慢;为什么?", "**原因**：因为慢；为什么？"),
        ("快 20%,而虚假相关[1], GRPO 不会", "快 20%，而虚假相关[1]，GRPO 不会"),
        ("模型(给步骤打分)当验证器", "模型（给步骤打分）当验证器"),
        ("准确率(%)和 Full Image (32帧)", "准确率（%）和 Full Image（32帧）"),
        ("成本（a)只看「精读」", "成本（a）只看“精读”"),
        ("先看[1](见表 2)。 再看", "先看[1]（见表 2）。再看"),
    ],
)
def test_punctuation_beside_chinese_is_full_width(written: str, shown: str) -> None:
    assert typeset(written) == shown
    assert typeset(shown) == shown


@pytest.mark.parametrize(
    "text",
    [
        "He said, “yes”: fine (really)?",
        "共 1,536 个，比例 3:7，复杂度 O(n)，见图 3(b)",
        "[论文](https://a.b/c?d=1)说 LookWhen?的做法更快",
        "- （一）先做\n- （二）再做",
        "`f(甲,乙)` 返回 `a:中`",
        r"取 $f(x,\text{中,文})$ 与 $$\text{甲:乙}$$ 相比",
    ],
    ids=["英文", "数和英文之间", "链接和英文名", "列表记号后的空格", "代码", "公式"],
)
def test_everything_else_keeps_its_own_punctuation(text: str) -> None:
    assert typeset(text) == text


def test_backslashes_eaten_by_json_come_back_inside_formulas() -> None:
    """公式里只写了一个反斜杠，读出来就成了制表符和换行。"""
    eaten = (
        "当 $\theta$ 与 $\nabla L \times \rho$ 相等，\n而 $$\tau \neq \nu$$，\beta 不变"
    )
    whole = (
        r"当 $\theta$ 与 $\nabla L \times \rho$ 相等，"
        "\n"
        r"而 $$\tau \neq \nu$$，\beta 不变"
    )
    assert typeset(eaten) == unescaped(eaten) == whole
    assert formula("\text{甲:乙}\times\nabla") == r"\text{甲:乙}\times\nabla"


def test_prices_and_line_breaks_are_not_formulas() -> None:
    text = "从 $5 到 $6，\tn 次\nu 形"
    assert typeset(text) == text


def test_a_quote_is_never_repunctuated() -> None:
    assert unescaped("准确率(%),见表 2:「甲」") == "准确率(%),见表 2:「甲」"
