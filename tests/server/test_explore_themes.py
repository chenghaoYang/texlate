"""研究方向：颜色稳定、用户的设置优先、检索词不泄露本机内容。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import pytest
from explore_library import DAY, NOW, library, paper, reading

from texlate.server.explore.memory import Direction, ProfileState, Taste
from texlate.server.explore.profile import edit, settle_hues, themes_of, trend_of
from texlate.server.schemas.explore import Month, PaperCard, ProfileAction

if TYPE_CHECKING:
    from texlate.server.explore.corpus import Corpus
    from texlate.server.schemas.explore import Theme

_GROUPS = {"g1": "我的推理笔记", "g2": "后训练"}
_HUES = {"g1": 145, "g2": 25}


def _library(**state: Any) -> Corpus:  # noqa: ANN401 -- 转交语料的可选字段
    return library(
        paper("a", "Faster Speculative Decoding", "spec", group="g1", age=2),
        paper("b", "Sparse Attention for Long Context", "attn", group="g1", age=3),
        paper("c", "GRPO with Verifiable Rewards", "rl", group="g2", age=200),
        paper("v", "Long Video Understanding", "video"),
        groups=_GROUPS,
        hues=_HUES,
        **state,
    )


def _act(corpus: Corpus, action: str, theme: str = "", **fields: Any) -> bool:  # noqa: ANN401 -- 请求字段
    body = {"action": action, "theme_id": theme, **fields}
    return edit(corpus, ProfileAction.model_validate(body))


def _by_id(corpus: Corpus) -> dict[str, Theme]:
    return {theme.id: theme for theme in themes_of(corpus)}


def test_groups_keep_their_library_colour_and_new_directions_get_a_free_one() -> None:
    themes = _by_id(_library())
    assert (themes["g1"].hue, themes["g2"].hue) == (145, 25)
    assert themes["g1"].name == "我的推理笔记"
    assert themes["auto-vision-language"].hue not in _HUES.values()


def test_remembered_colour_survives_other_directions_coming_and_going() -> None:
    corpus = _library()
    assert settle_hues(corpus)
    assert not settle_hues(corpus)
    hue = _by_id(corpus)["auto-vision-language"].hue
    crowded = library(
        *corpus.papers.values(),
        paper("t", "Tool Calling Agents", "agent"),
        groups={**_GROUPS, "g3": "新分组"},
        hues={**_HUES, "g3": hue},
        profile=corpus.profile,
    )
    assert _by_id(crowded)["auto-vision-language"].hue == hue


def test_recent_and_opened_papers_make_a_direction_weigh_more() -> None:
    themes = _by_id(_library())
    assert themes["g1"].weight == 1
    assert themes["g2"].weight < themes["auto-vision-language"].weight
    read = library(
        paper("a", "Faster Speculative Decoding", "spec", group="g1", age=100),
        paper("c", "GRPO", "rl", group="g2", age=100, opened=NOW - DAY),
        groups=_GROUPS,
    )
    assert [theme.id for theme in themes_of(read)] == ["g2", "g1"]


def test_user_settings_override_the_automatic_result() -> None:
    corpus = _library()
    assert _act(corpus, "weight", "g1", weight=0.2)
    assert _act(corpus, "rename", "g2", name="强化学习")
    assert _act(corpus, "pin", "g2")
    assert _act(corpus, "mute", "g1")
    first, *_, last = themes_of(corpus)
    assert (first.id, first.name, first.pinned) == ("g2", "强化学习", True)
    assert (last.id, last.weight, last.muted) == ("g1", 0.2, True)
    assert not _act(corpus, "pin", "没有这个方向")


def test_weight_set_by_hand_can_be_told_apart_and_handed_back() -> None:
    corpus = _library()
    before = _by_id(corpus)["g1"]
    assert not before.tuned
    assert _act(corpus, "weight", "g1", weight=before.weight)
    assert _by_id(corpus)["g1"].tuned
    assert _act(corpus, "weight", "g1", weight=0.2)
    assert _act(corpus, "weight", "g1", weight=None)
    after = _by_id(corpus)["g1"]
    assert (after.weight, after.tuned) == (before.weight, False)


def test_removed_direction_returns_with_its_settings_when_added_again() -> None:
    corpus = _library()
    before = _by_id(corpus)["auto-vision-language"]
    assert _act(corpus, "weight", before.id, weight=0.4)
    assert _act(corpus, "remove", before.id)
    assert before.id not in _by_id(corpus)
    assert _act(corpus, "add", name=before.name)
    after = _by_id(corpus)[before.id]
    assert (after.weight, after.hue) == (0.4, before.hue)


def test_added_direction_starts_high_and_searches_with_generic_terms() -> None:
    corpus = _library()
    assert _act(corpus, "add", name="给老板看的扩散模型")
    assert _act(corpus, "add", name="给老板看的扩散模型")
    (added,) = [theme for theme in themes_of(corpus) if theme.id.startswith("own-")]
    assert added.name == "给老板看的扩散模型"
    assert added.weight > 0.5  # noqa: PLR2004 -- 主动加的方向起点要高
    assert added.queries
    assert all(query.isascii() for query in added.queries)


def test_renamed_direction_stays_when_its_old_name_is_added_again() -> None:
    corpus = _library()
    assert _act(corpus, "add", name="蛋白质设计")
    (first,) = corpus.profile.wanted()
    assert _act(corpus, "rename", first, name="抗体设计")
    assert _act(corpus, "pin", first)
    assert _act(corpus, "add", name="蛋白质设计")
    added = [theme for theme in themes_of(corpus) if theme.id.startswith("own-")]
    assert {(theme.name, theme.pinned) for theme in added} == {
        ("抗体设计", True),
        ("蛋白质设计", False),
    }
    # 改名后又移除的那个也留着，用现在的名字还能找回来
    assert _act(corpus, "remove", first)
    assert _act(corpus, "add", name="抗体设计")
    assert _by_id(corpus)[first].pinned


def test_queries_never_carry_titles_group_names_or_the_users_words() -> None:
    corpus = _library()
    _act(corpus, "add", name="Project Falcon 视频")
    _act(corpus, "rename", "g1", name="Falcon decoding")
    private = ["falcon", "faster", "笔记", "with verifiable", "后训练", "视频"]
    sent = " | ".join(q for theme in themes_of(corpus) for q in theme.queries).lower()
    assert "speculative decoding" in sent
    assert not [word for word in private if word in sent]


def test_disliking_suggestions_lowers_the_direction_until_undone() -> None:
    card = PaperCard(key="arxiv:2612.1", title="Yet Another Draft Model")
    corpus = _library()
    plain = _by_id(corpus)["auto-vision-language"].weight
    corpus.taste.react(card, "less", "auto-vision-language")
    assert _by_id(corpus)["auto-vision-language"].weight < plain
    corpus.taste.react(card, "undo", "auto-vision-language")
    assert _by_id(corpus)["auto-vision-language"].weight == plain
    assert corpus.taste == Taste()


def test_model_summary_yields_to_the_users_own_name() -> None:
    state = ProfileState(
        directions={
            "auto-vision-language": Direction(
                title="长视频", summary="让模型看完整段视频。"
            ),
            "g1": Direction(title="省钱的推理"),
        }
    )
    themes = _by_id(_library(profile=state))
    assert themes["auto-vision-language"].name == "长视频"
    assert themes["auto-vision-language"].summary == "让模型看完整段视频。"
    assert themes["g1"].name == "我的推理笔记"


def test_questions_come_from_what_the_insight_left_open() -> None:
    unsure = reading("收益可能来自加深，而非挑得准。可做对照。")
    corpus = library(
        paper("a", "Drafter: Second Chance", "spec", reading=unsure),
        paper("b", "Drafts", "spec", reading=reading("复现它只需要一张卡。")),
        groups={},
    )
    (theme,) = themes_of(corpus)
    assert theme.questions == ["Drafter的收益来自加深，还是挑得准？"]


@pytest.mark.parametrize(
    ("counts", "trend"),
    [
        ([10, 10, 10, 10, 20, 24], "rising"),
        ([20, 20, 22, 20, 10, 9], "fading"),
        ([20, 21, 19, 20, 21, 20], "steady"),
        ([0, 0, 1, 0, 8, 9], "new"),
        ([5, 9], None),
        ([], None),
    ],
)
def test_trend_compares_recent_months_with_earlier_ones(
    counts: list[int], trend: str | None
) -> None:
    """月份不够时不下结论，不能写成「平稳」。"""
    months = [Month(month=f"2026-{i + 1:02}", count=n) for i, n in enumerate(counts)]
    assert trend_of(months) == trend


def test_english_library_names_directions_and_keywords_in_english() -> None:
    corpus = _library(lang="en")
    auto = _by_id(corpus)["auto-vision-language"]
    assert auto.name.isascii()
    assert all(word.isascii() for word in auto.keywords)
