"""今日刊各种故事共同的写法：小标题单独一行，一篇论文从头到尾一种写法。"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING

import pytest
from explore_library import NOW, outside, paper, reading, reference
from story_kit import AGAINST, STEPS, cards_of, desk_of, pair, teller

from texlate.server.explore.compose import running_order
from texlate.server.explore.excerpt import width
from texlate.server.explore.stories.cover import covers
from texlate.server.explore.stories.gap import gaps_between
from texlate.server.explore.stories.number import numbers
from texlate.server.explore.stories.primer import primers
from texlate.server.explore.stories.question import questions
from texlate.server.explore.stories.sentences import sentences
from texlate.server.explore.stories.thread import threads
from texlate.server.explore.stories.versus import versus
from texlate.server.schemas.blocks import (
    Cite,
    ProseBlock,
    Stat,
    TableBlock,
    TimelineBlock,
)

if TYPE_CHECKING:
    from collections.abc import Iterator
    from pathlib import Path

    from texlate.server.explore.stories.desk import Desk, Draft

_KINDS = (covers, numbers, threads, questions, versus, primers, gaps_between)
#: 这么宽的才算一整句话；出处的标签最宽这么多。都以汉字计
_WHOLE, _LABEL = 8, 14
#: 没有给自己起名字的论文，题目又很长
_NAMELESS = {
    "title": "Training Language Models to Draft Several Tokens at Once in the Wild",
    "title_zh": "面向真实负载的多词元并行起草：语言模型训练方法的系统研究",
}
_DOUBT = (
    "收益可能来自加深，而非挑得准。可固定权重，只换选点策略。"
    "若随机选点接近现方案，说明排序可以简化；若明显更差，挑选才有价值。"
)


def _cited_a_lot(folder: Path, lang: str) -> Desk:
    """三篇都介绍了同样几篇文献，其中一篇还拿自己和 Medusa 比。"""
    aid, title, day, *_ = STEPS[1]
    against = (STEPS[0], (aid, title, day, *AGAINST), *STEPS[2:])
    stat = Stat(value="3.3x", label="平均加速", cite=Cite(page=6, quote="3.3x faster"))
    papers = [
        teller(
            folder,
            *steps,
            key=key,
            mentions=6,
            reading=reading(_DOUBT, stats=[stat]),
        )
        for key, steps in (("a", STEPS), ("b", STEPS), ("c", against))
    ]
    papers[1].card = papers[1].card.model_copy(update=_NAMELESS)
    return desk_of(*papers, cards=cards_of(*STEPS), lang=lang)


def _two_groups(lang: str) -> Desk:
    """两组论文引用同样几篇旧文献，却各谈各的。"""
    roots = tuple(reference(f"Root {i}", f"2501.3000{i}") for i in range(4))
    titles = {"spec": "FastDraft{}: Drafting", "video": "LongClip{}: Watching"}
    papers = [
        paper(f"{group}{i}", title.format(i), group, group=group, refs=roots)
        for group, title in titles.items()
        for i in range(2)
    ]
    groups = {"spec": "推理加速", "video": "视频理解"}
    return desk_of(*papers, groups=groups, lang=lang)


def _just_out(lang: str) -> Desk:
    """一篇打开过的论文，和同方向刚投稿的一篇。"""
    new = outside("2612.00001", "NodeDraft: Growing Drafts", "spec", days=1)
    new.summary = "本文提出 NodeDraft，让草稿逐个节点长出来。" if lang == "zh" else ""
    owned = paper("b", "LineDraft: Drafting Lines", "spec", opened=NOW)
    return desk_of(owned, cards=[new], lang=lang)


@pytest.fixture(params=["zh", "en"])
def drafts(tmp_path: Path, request: pytest.FixtureRequest) -> list[Draft]:
    """几个小论文库写得出的全部草稿；精读只有中文的，英文界面少几种故事。"""
    lang = request.param
    desks = [_cited_a_lot(tmp_path, lang), _two_groups(lang), _just_out(lang)]
    desks.append(desk_of(*pair(), lang=lang))
    found = [draft for desk in desks for kind in _KINDS for draft in kind(desk)]
    fewer = {"zh": set(), "en": {"number", "question"}}[lang]
    assert {draft.format for draft in found} == {*running_order(quiet=False)} - fewer
    return found


def _prose(draft: Draft) -> list[str]:
    return [block.text for block in draft.blocks if isinstance(block, ProseBlock)]


def _words(value: object) -> Iterator[str]:
    """一则故事里的每一处文字。"""
    if isinstance(value, dict):
        value = [*value.values()]
    if isinstance(value, list):
        for item in value:
            yield from _words(item)
    elif isinstance(value, str):
        yield value


def _all_text(draft: Draft) -> str:
    blocks = [block.model_dump() for block in draft.blocks]
    return "\n".join((draft.title, draft.dek, draft.teaser, *_words(blocks)))


def _called(draft: Draft) -> Iterator[str]:
    """称呼论文的各处：脉络的每一步、表格的每一列，和加了书名号的。"""
    for block in draft.blocks:
        if isinstance(block, TimelineBlock):
            yield from (item.title for item in block.items)
        elif isinstance(block, TableBlock):
            yield from (column.label for column in block.columns)
    yield from re.findall(r"《([^》]+)》", _all_text(draft))


def test_no_paper_is_called_by_a_title_cut_short(drafts: list[Draft]) -> None:
    for draft in drafts:
        assert not re.search(r"(?:…|\.\.\.)(?:[》”]|$)", _all_text(draft), re.MULTILINE)


def test_every_name_fits_on_a_citation_label(drafts: list[Draft]) -> None:
    names = {name for draft in drafts for name in _called(draft)}
    assert names
    assert not [name for name in names if width(name) > _LABEL]


def test_sub_headings_stand_on_a_line_of_their_own(drafts: list[Draft]) -> None:
    texts = [text for draft in drafts for text in _prose(draft)]
    assert any(text.startswith("### ") for text in texts)
    for text in texts:
        assert not re.search(r"^(?:\*\*[^*]+\*\* |#+ .*\n.)", text, re.MULTILINE)


def test_method_names_are_written_without_quotes_throughout(
    drafts: list[Draft],
) -> None:
    for draft in drafts:
        assert not re.search(r"[《“][A-Z][\w-]+[》”]", _all_text(draft))


def test_nothing_said_under_the_title_is_said_again_below(drafts: list[Draft]) -> None:
    for draft in drafts:
        body = "\n".join(_prose(draft))
        said = [x for x in sentences(draft.dek) if width(x) >= _WHOLE]
        assert not [x for x in said if x.rstrip("。.") in body], draft.title
