"""译本段落：占位符还原成能读的文字，页码取自原文。"""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
from _locked import lock, unlock
from dual_kit import write_dual

from texlate.server.explore.passages import (
    Translation,
    hide_names,
    read_passages,
    readable,
)
from texlate.server.reading import limits

if TYPE_CHECKING:
    from pathlib import Path


@pytest.mark.parametrize(
    ("text", "marks", "shown"),
    [
        (
            "速度提升 [[MATH_1]] 倍",
            {"[[MATH_1]]": r"$2.4\times$"},
            "速度提升 2.4× 倍",
        ),
        ("见前作 [[CITE_1]]。", {"[[CITE_1]]": r"~\cite{a,b}"}, "见前作。"),
        (r"准确率 95\% 以上", {}, "准确率 95% 以上"),
        (r"\textbf{重点}在这里", {}, "重点在这里"),
        (r"\mypar{结论}一致\vspace{2mm}", {}, "结论一致"),
        ("共 [[MATH_1]] 份", {"[[MATH_1]]": r"$\frac{1}{4}$"}, "共 1/4 份"),
        (
            "奖励 [[MATH_1]] 是二元的",
            {"[[MATH_1]]": r"$r_i\in\{0,1\}$"},
            "奖励 r_i∈{0,1} 是二元的",
        ),
        ("参数 [[MATH_1]]", {"[[MATH_1]]": r"$\bar{\vtheta}$"}, "参数 θ"),
        ("一种``廉价''的做法", {}, "一种“廉价”的做法"),
        ("一种做法---很便宜", {}, "一种做法——很便宜"),
        (
            "a cheap draft---one token at a time",
            {},
            "a cheap draft—one token at a time",
        ),
        ("pages 3--5", {}, "pages 3–5"),
        (r"methods, \eg{} drafting", {}, "methods, e.g. drafting"),
        ("（[[CITE_1]]；[[CITE_2]]）结论", {}, "结论"),
        (None, {}, ""),
    ],
)
def test_placeholders_and_commands_become_readable_text(
    text: str | None, marks: dict[str, str], shown: str
) -> None:
    """公式保留含义，引用、编号与排版命令不留痕迹。"""
    assert readable(text, marks) == shown


@pytest.mark.parametrize(
    ("text", "hidden"),
    [
        (r"\systemname{} is fast", "[[OWN_0]] is fast"),
        (r"Both \ours and \eg{} drafting", r"Both [[OWN_0]] and \eg{} drafting"),
        (r"\textbf{Drafts} are cheap", r"\textbf{Drafts} are cheap"),
        (r"a step of \alpha", r"a step of \alpha"),
        (r"like \ours [[CITE_1]]", "like [[OWN_0]] [[CITE_1]]"),
        (r"\linebreak[2] here", r"\linebreak[2] here"),
    ],
)
def test_names_only_the_author_knows_are_marked_as_unknown(
    text: str, hidden: str
) -> None:
    """作者自定义的名字换成占位符；排版命令、符号与带参数的命令照旧。"""
    assert hide_names(text) == hidden


def test_passages_know_their_section_and_original_page(tmp_path: Path) -> None:
    """没有定位的段落沿用上一段的页码；译文 PDF 的页码不拿来顶替。"""
    dual = write_dual(
        tmp_path,
        [
            {"kind": "section_title", "en": "Method", "zh": "方法"},
            {"en": "First.", "zh": "第一段。"},
            {"en": "Second.", "zh": "第二段。"},
            {"en": "Third.", "zh": "第三段。"},
        ],
        s1={"o": 3, "t": 5},
        s3={"t": 9},
    )
    passages = read_passages(Translation(dual))
    assert [(p.section, p.page) for p in passages] == [
        ("方法", None),
        ("方法", 3),
        ("方法", 3),
        ("方法", 3),
    ]


def test_page_does_not_carry_over_to_another_source_file(tmp_path: Path) -> None:
    """换了源文件，上一段的页码说明不了什么。"""
    chunks = [{"zh": "正文。"}, {"zh": "附录。", "src_file": "appendix.tex"}]
    passages = read_passages(Translation(write_dual(tmp_path, chunks, s0={"o": 4})))
    assert [p.page for p in passages] == [4, None]


@pytest.mark.parametrize("content", [None, "", "[]", '{"chunks": null}'])
def test_missing_or_damaged_translation_reads_as_empty(
    tmp_path: Path, content: str | None
) -> None:
    """译本读不出来时不报错。"""
    dual = tmp_path / "dual.json"
    if content is not None:
        dual.write_text(content)
    assert read_passages(Translation(dual)) == []


def test_translation_that_cannot_be_read_right_now_is_not_empty(tmp_path: Path) -> None:
    dual = write_dual(tmp_path, [{"zh": "正文。"}])
    lock(dual)
    with pytest.raises(PermissionError):
        read_passages(Translation(dual))
    unlock(dual)
    assert len(read_passages(Translation(dual))) == 1


_PREAMBLE = r"""\documentclass{article}
\newcommand{\ours}{\texorpdfstring{\textsc{TreeDraft}}{TreeDraft}\xspace}
\def\small{\fontsize{9}{10}\selectfont}
\newcommand{\mark}{\tikz\draw (0,0) circle (1pt);}
\newcommand{\loss}{$\mathcal{L}$}
\begin{document}\input{body}\end{document}
"""


@pytest.mark.parametrize(
    ("text", "shown"),
    [
        (r"\ours{}-7B is fast", "TreeDraft-7B is fast"),
        (
            "We train [[CMD_1]]and [[CMD_2]] here",
            "We train TreeDraft and TreeDraft here",
        ),
        (r"\small The \ours\ draft", "The TreeDraft draft"),
        (r"the \loss of \mark here", "the loss of mark here"),
    ],
    ids=["in the text", "in a placeholder", "layout", "not a name"],
)
def test_names_defined_by_the_author_read_as_printed(
    tmp_path: Path, text: str, shown: str
) -> None:
    r"""``\ours`` 在论文里印的是方法名；排版命令照旧去掉，公式和图形不当名字。"""
    (tmp_path / "main.tex").write_text(_PREAMBLE)
    marks = {"[[CMD_1]]": r"\ours{} ", "[[CMD_2]]": r"\ours"}
    dual = write_dual(tmp_path, [{"en": text, "zh": text, "ph": marks}])
    (passage,) = read_passages(Translation(dual, 1, tmp_path, "main.tex"))
    assert (passage.en, passage.zh) == (shown, shown)


def test_passages_stay_readable_when_the_source_takes_too_long(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "main.tex").write_text(_PREAMBLE)
    dual = write_dual(tmp_path, [{"en": r"\ours{} is fast", "zh": "很快"}])
    monkeypatch.setattr(limits, "SECONDS", 0)
    (passage,) = read_passages(Translation(dual, 1, tmp_path, "main.tex"))
    assert (passage.en, passage.zh) == ("is fast", "很快")
