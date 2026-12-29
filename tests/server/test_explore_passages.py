"""译本段落：占位符还原成能读的文字，页码取自原文，引用句单独拿出来也读得通。"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any

import pytest

from texlate.server.explore.passages import citing_sentences, read_passages, readable

if TYPE_CHECKING:
    from pathlib import Path


def _write(folder: Path, chunks: list[dict[str, Any]], **pages: dict[str, int]) -> Path:
    """译本与定位缓存；``pages`` 每项是 ``s段号={"o": 原文页, "t": 译文页}``。"""
    rows = [
        {"seq": seq, "src_file": "main.tex", "kind": "para", "en": "", "ph": {}} | chunk
        for seq, chunk in enumerate(chunks)
    ]
    dual = folder / "dual.json"
    dual.write_text(json.dumps({"chunks": rows}), encoding="utf-8")
    places = {
        name[1:]: {side: {"page": page, "fraction": 0} for side, page in sides.items()}
        for name, sides in pages.items()
    }
    dual.with_name("seqpos.json").write_text(json.dumps({"seqpos": places}))
    return dual


def _cite(zh: str, **marks: str) -> dict[str, Any]:
    return {"zh": zh, "ph": {f"[[{name}]]": value for name, value in marks.items()}}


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
        ("（[[CITE_1]]；[[CITE_2]]）结论", {}, "结论"),
        (None, {}, ""),
    ],
)
def test_placeholders_and_commands_become_readable_text(
    text: str | None, marks: dict[str, str], shown: str
) -> None:
    """公式保留含义，引用、编号与排版命令不留痕迹。"""
    assert readable(text, marks) == shown


def test_passages_know_their_section_and_original_page(tmp_path: Path) -> None:
    """没有定位的段落沿用上一段的页码；译文 PDF 的页码不拿来顶替。"""
    dual = _write(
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
    passages = read_passages(dual)
    assert [(p.section, p.page) for p in passages] == [
        ("方法", None),
        ("方法", 3),
        ("方法", 3),
        ("方法", 3),
    ]


def test_page_does_not_carry_over_to_another_source_file(tmp_path: Path) -> None:
    """换了源文件，上一段的页码说明不了什么。"""
    chunks = [{"zh": "正文。"}, {"zh": "附录。", "src_file": "appendix.tex"}]
    passages = read_passages(_write(tmp_path, chunks, s0={"o": 4}))
    assert [p.page for p in passages] == [4, None]


@pytest.mark.parametrize("content", [None, "", "[]", '{"chunks": null}'])
def test_missing_or_damaged_translation_reads_as_empty(
    tmp_path: Path, content: str | None
) -> None:
    """译本读不出来时不报错。"""
    dual = tmp_path / "dual.json"
    if content is not None:
        dual.write_text(content)
    assert read_passages(dual) == []
    assert citing_sentences(dual, 1) == {}


def test_citing_sentence_prefers_the_most_dedicated_mention(tmp_path: Path) -> None:
    """一次引一串的不如专门说它的那一句。"""
    dual = _write(
        tmp_path,
        [
            _cite(
                "相关工作很多，都在提高解码速度 [[CITE_1]]。", CITE_1=r"\cite{a,b,Main}"
            ),
            _cite(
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
    row = _cite(zh, CITE_1=r"\cite{x}", REF_1=r"\ref{t}", CMD_1=r"\ours{}")
    assert citing_sentences(_write(tmp_path, [row]), 1) == {}


def test_long_sentence_is_cut_to_the_clause_that_cites(tmp_path: Path) -> None:
    """长句只留引用所在的分句及其前后。"""
    padding = "前面铺垫了许多与引用无关的背景说明用来把句子撑长，" * 4
    row = _cite(
        padding + "其中检索增强把外部资料放进提示词里 [[CITE_1]]，效果更好。",
        CITE_1=r"\cite{rag}",
    )
    text = citing_sentences(_write(tmp_path, [row]), 1)["rag"]
    assert "检索增强把外部资料放进提示词里" in text
    assert len(text) < len(padding)
