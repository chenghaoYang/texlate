"""一条论点拆成三份：接在论文名字后面的一句话、测试条件、其余的话。"""

from __future__ import annotations

import pytest

from texlate.server.explore.stories.finding import Told, changes, tell
from texlate.server.explore.stories.sentences import split


def _told(claim: str, number: str, quote: str = "") -> Told:
    """从 ``number`` 第一次出现的地方说起；``quote`` 是原文，两个数都在里面才算变化。"""
    said = split(claim, "；。")
    nth = next(i for i, sentence in enumerate(said) if number in sentence)
    return tell(said, nth, said[nth].index(number), changes(said, quote))


@pytest.mark.parametrize(
    ("claim", "number", "quote", "said"),
    [
        (
            "首token时间（含选择）从212.8降至128.2 ms（1.66倍）",
            "1.66",
            "from 212.8 to 128.2",
            "把等第一个字的时间从212.8 ms降到128.2 ms",
        ),
        (
            "通过率63.8%→99.8%（+36个百分点）",
            "99.8",
            "63.8 vs 99.8",
            "把通过率从63.8%提高到99.8%",
        ),
        (
            "延迟从90降至30秒，降低67%",
            "67",
            "90 down to 30",
            "把延迟从90秒降到30秒",
        ),
        (
            "去掉检索：基线的得分从40降至30",
            "30",
            "40 to 30",
            "：去掉检索，基线的得分从40降到30",
        ),
    ],
    ids=["latency", "percent", "a number worked out from it", "someone else's score"],
)
def test_a_change_names_both_ends_with_their_unit(
    claim: str, number: str, quote: str, said: str
) -> None:
    told = _told(claim, number, quote)
    assert (told.said, told.setting, told.rest) == (said, "", "")


def test_conditions_and_the_result_are_told_apart() -> None:
    told = _told(
        "单张H200（8B、32帧）相对Full Image：单卡每秒输出的词元是原来的1.66倍，显存略降。",
        "1.66",
    )
    assert told.said == "：单卡每秒输出的词元是原来的1.66倍"
    assert told.setting == "单张H200（8B、32帧），对比Full Image"
    assert told.rest == "显存略降。"


def test_what_was_done_stays_with_the_result() -> None:
    told = _told(
        "FinQA冷启动下，将20%训练答案随机换错：三项指标下降6个百分点，另一项不变。",
        "6",
    )
    assert told.said.startswith("：将20%训练答案随机换错，三项指标下降6个百分点")
    assert told.setting == "FinQA冷启动"


def test_clause_without_a_subject_is_not_told_alone() -> None:
    told = _told("不用强化学习时总均分53.9，比直接微调高3.05个百分点。", "3.05")
    assert told.said == "：不用强化学习时总均分53.9，比直接微调高3.05个百分点"


def test_comparisons_in_brackets_move_to_the_body_when_the_line_is_long() -> None:
    aside = "一批8条时：0.07秒对约1.46秒；一批1024条时：4.21秒对近50秒"
    told = _told(
        f"五千万参数的扩散扇出比自回归扇出快约12–20倍（{aside}）。代价是训练更久。",
        "20倍",
    )
    assert told.said == "：五千万参数的扩散扇出比自回归扇出快约12–20倍"
    assert told.rest == f"{aside}。代价是训练更久。"


@pytest.mark.parametrize(
    ("before", "rest"),
    [
        ("", "但它只在长文本上成立。"),
        (
            "24小时版更贵。",
            "24小时版更贵。4小时版的速度提升5倍。但它只在长文本上成立。",
        ),
    ],
    ids=["right after it", "with something in between"],
)
def test_result_is_repeated_only_when_later_words_would_lose_their_antecedent(
    before: str, rest: str
) -> None:
    told = _told(f"{before}4小时版的速度提升5倍；但它只在长文本上成立。", "5倍")
    assert told.said == "：4小时版的速度提升5倍"
    assert (told.rest, told.repeats) == (rest, bool(before))


def test_change_noted_in_brackets_does_not_say_what_changed() -> None:
    claim = ["失败率从14.7%降至5.3%，但主要来自新手（24%→4%）"]
    found = changes(claim, "14.7 to 5.3, 24 to 4")
    assert [(each.what, each.after) for each in found] == [("失败率", "5.3")]
