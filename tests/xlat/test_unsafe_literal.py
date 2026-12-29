"""新增网址和文本域下划线必须同时通过翻译校验与缓存否决检查。"""

from __future__ import annotations

import pytest

from texlate.xlat.validate import (
    check_veto,
    pair_feedback,
    tex_pair_feedback,
    validate_pair,
)


@pytest.mark.parametrize(
    ("src", "zh"),
    [
        ("See [[REF_1]].", "见 [[REF_1]](https://example.org/ref_1)。"),
        ("See [[MATH_1]].", "见 [[MATH_1]](https://example.org/math1)。"),
        ("Download here.", "下载地址为 https://example.org/info。"),
        ("See https://a.io/x", "见 https://a.io/y"),
        ("See https://a.io/x", "见 https://a.io/x 和 https://a.io/x"),
        (r"Use a\_b.", "使用 a_b。"),
        (r"Line \\ next.", r"换行 \\_next。"),
        (r"Given $x_i$.", r"给定 $x$ 和 x_i。"),
        (r"Set \texttt{a\_b}.", r"设置 \texttt{a_b}。"),
    ],
)
def test_unsafe_literal_rejected(src: str, zh: str) -> None:
    assert any(i.rule == "unsafe_literal" for i in validate_pair(src, zh).issues)
    veto = check_veto(src, zh)
    assert veto
    assert veto[0] == "unsafe_literal"


@pytest.mark.parametrize(
    ("src", "zh"),
    [
        (r"Check \url{https://a.io/a_b}.", r"查看 \url{https://a.io/a_b}。"),
        ("See https://a.io/x.", "见 https://a.io/x。"),
        (r"Use a\_b.", r"使用 a\_b 和 c\_d。"),
        ("Existing a_b.", "已有 a_b。"),
        ("See [[MATH_1]] and [[CITE_2]].", "参见 [[CITE_2]] 和 [[MATH_1]]。"),
        (r"Use \foo_bar:n{a}.", r"用 \foo_bar:n{a}。"),
        (r"Set $x$, $$y$$, \(z\), \[w\].", r"设 $x_i$、$$y_j$$、\(z_k\)、\[w_l\]。"),
        (
            r"Here \begin{equation}x\end{equation}",
            r"这里 \begin{equation}x_i\end{equation}",
        ),
        (r"Set \ensuremath{x}.", r"设 \ensuremath{x_{i_j}}。"),
        (r"Use \verb|x|.", r"用 \verb|a_b|。"),
        ("New line.", "新行。% https://example.org/a_b\n"),
        ("Here too.", "这里 также。"),
    ],
)
def test_unsafe_literal_preserves_valid_source(src: str, zh: str) -> None:
    assert not any(i.rule == "unsafe_literal" for i in validate_pair(src, zh).issues)
    veto = check_veto(src, zh)
    assert not veto or veto[0] != "unsafe_literal"


@pytest.mark.parametrize(
    ("src", "zh"),
    [
        (r"Research \& development.", "研发 R&D。"),
        ("Version five.", "版本 #5。"),
        ("Squared error.", "平方误差 x^2。"),
        ("Next line.", r"下一行 \\& 更多。"),
        (r"$x^2$ is squared.", r"$x$ 是 x^2。"),
    ],
)
def test_tex_rejects_added_text_symbols(src: str, zh: str) -> None:
    assert "文本域裸字符" in tex_pair_feedback(src, zh)


@pytest.mark.parametrize(
    ("src", "zh"),
    [
        (r"Read \& \# \^{}.", r"读取 \& \# \^{}。"),
        (r"Given $x$ and \ensuremath{x}.", r"设 $x^2$ 和 \ensuremath{x^3}。"),
        (r"See \verb|x| and \lstinline|y|.", r"见 \verb|#x| 和 \lstinline|x^y&z|。"),
        (r"See \href{a?x=1&y=2#z}{text}.", r"见 \href{a?x=1&y=2#z}{文本}。"),
        (
            r"\begin{tabular}{cc}A & B\end{tabular}",
            r"\begin{tabular}{cc}甲 & 乙\end{tabular}",
        ),
        ("Read [[VERB_1]].", "见 [[VERB_1]]。% # & ^\n"),
    ],
)
def test_tex_allows_protected_symbols(src: str, zh: str) -> None:
    assert not tex_pair_feedback(src, zh)


def test_non_tex_feedback_and_shared_cache_allow_plain_symbols() -> None:
    src, zh = "Research and development.", "研发 R&D #5。"
    assert not pair_feedback(src, zh)
    assert check_veto(src, zh) is None
