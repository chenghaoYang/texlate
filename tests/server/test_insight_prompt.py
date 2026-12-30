"""精读与追问的提示词：标点就是回答该有的样子，库里相近的论文只写查得到的关系。"""

from __future__ import annotations

import re

from explore_library import library, paper, reference

from texlate.server.insight_prompt import (
    Material,
    answer_prompt,
    neighbours,
    reading_prompt,
)
from texlate.server.schemas.explore import PaperFigure

#: 挨着汉字的、落在行尾的半角标点，和里面写着汉字的半角括号
_HALF = re.compile(
    r"[一-鿿」》][,:;?!]|[,:;]\s*[一-鿿「《]|[,:;]$|\([^()\n]*[一-鿿][^()\n]*\)",
    re.MULTILINE,
)

_FIGURE = PaperFigure(
    id="1",
    label="1",
    caption="Overview.",
    caption_zh="",
    seq=None,
    after_seq=None,
    images=[],
)


def _library() -> dict[str, str]:
    """一篇引用了本文、又和它引用同样两篇的论文。"""
    shared = (reference("Sparse Heads"), reference("Long Memory"))
    mine = paper("mine", "Fast Attention", "attn", aid="2601.00001", refs=shared)
    cites = (*shared, reference("Fast Attention", "2601.00001"))
    other = paper("other", "Faster Attention", "attn", refs=cites)
    return neighbours(library(mine, other, groups={}), mine.key)


def test_prompts_are_punctuated_the_way_answers_should_be() -> None:
    """助手照着说明的样子写：说明里用半角标点，读出来的也就是半角。"""
    material = Material(
        key="task:mine",
        title="Fast Attention",
        pages={1: "We propose a fast attention, 2x cheaper."},
        abstract_only=True,
        figures=[_FIGURE],
        related=_library(),
    )
    prompts = [
        reading_prompt(material, 'claim: {"type":"prose","text":"省一半"}', ["证据"]),
        answer_prompt(material, "多快？", "省一半。", "问：多快？\n答：两倍。"),
    ]
    assert [_HALF.findall(prompt) for prompt in prompts] == [[], []]


def test_neighbours_are_told_with_the_references_the_papers_share() -> None:
    (line,) = _library().values()
    assert line.startswith("task:other | Faster Attention | ")
    told = line.rsplit(" | ", 1)[1]
    assert told == "它引用了本文；共同引用 2 篇，如《Long Memory》《Sparse Heads》"
