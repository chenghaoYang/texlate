"""挑句子的规则：单独拿出来读得懂，名字认得准。"""

from __future__ import annotations

import pytest

from texlate.server.explore.stories.sentences import position, stands_alone


@pytest.mark.parametrize(
    "sentence",
    [
        "GASP以未能达成的目标为条件引导提议者，从而避免陷入这一平台期。",
        "GASP avoids this plateau by conditioning the proposer on failed goals.",
        "VAPO将评价器预训练与优势估计相结合，纠正了这种初始化偏置。",
        "MetaGPT在上述基准上取得了更高的通过率。",
        "此外，MetaGPT通过了更多测试。",
        "它把草稿摆成一棵树。",
    ],
)
def test_a_sentence_pointing_at_something_unsaid_does_not_stand_alone(
    sentence: str,
) -> None:
    assert not stands_alone(sentence)


@pytest.mark.parametrize(
    "sentence",
    [
        "DeepSeek-R1表明大规模RL能激发推理能力，小模型可以通过微调继承这种能力。",
        "SPIRAL在零和博弈中训练模型，由此生成的课程可迁移至数学推理任务。",
        "STaR用通过验证的推理微调模型，再反复进行这一过程。",
        "DAPO oversamples until groups are mixed, combining this with clipping.",
        "ORBIT finds several policies with RL and distills these policies into one.",
        "RSIBench的轨迹中有78%低于峰值，这体现了峰后退化现象。",
    ],
)
def test_pointing_at_its_own_first_half_is_fine(sentence: str) -> None:
    assert stands_alone(sentence)


def test_a_longer_name_does_not_count_as_the_shorter_one() -> None:
    assert position("ReST", "ReST-EM将迭代自助法表述为期望最大化。") == -1
    assert position("ReST", "ReST-EM沿用了ReST的两步。") == len("ReST-EM沿用了")
    assert position("REINFORCE", "REINFORCE++在全局批次上归一化。") == -1
    assert position("medusa", "与Medusa相比更快。") == 1
