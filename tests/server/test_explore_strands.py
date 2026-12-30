"""一句话成对说几个量时，拆开来一次只说一个。"""

from __future__ import annotations

import pytest

from texlate.server.explore.stories.strands import alone, apart, strands

_CLAIM = (
    "先算好时成本/时延增益从1万行的9×/1.6× 升至1000万行的728×/320×；"
    "现场算时，1000万行也只有2.5×/5×。"
)


def test_a_sentence_about_two_quantities_becomes_one_sentence_each() -> None:
    cost, latency = strands(_CLAIM)
    assert (cost.name, latency.name) == ("成本", "时延")
    assert alone(_CLAIM, cost) == (
        "先算好时成本增益从1万行的9× 升至1000万行的728×；现场算时，1000万行也只有2.5×。"
    )
    assert alone(_CLAIM, latency) == (
        "先算好时时延增益从1万行的1.6× 升至1000万行的320×；现场算时，1000万行也只有5×。"
    )


def test_the_same_quantity_is_found_where_the_names_come_in_another_order() -> None:
    cost, _ = strands(_CLAIM)
    doubt = "1000万行的时延/成本增益在表1为991×/792×，原文未解释差异。"
    assert alone(doubt, cost) == "1000万行的成本增益在表1为792×，原文未解释差异。"
    elsewhere = "准确率/召回率分别为71%/65%。"
    assert alone(elsewhere, cost) == elsewhere


def test_a_unit_written_once_goes_with_every_number() -> None:
    claim = "准确率/召回率分别提高3.1/2.0个百分点。"
    first, second = strands(claim)
    assert alone(claim, first) == "准确率提高3.1个百分点。"
    assert alone(claim, second) == "召回率提高2.0个百分点。"


def test_quantities_are_told_one_after_the_other_and_later_numbers_get_names() -> None:
    assert apart(_CLAIM) == (
        "先算好时成本增益从1万行的9× 升至1000万行的728×，"
        "时延增益从1万行的1.6× 升至1000万行的320×；"
        "现场算时，1000万行也只有2.5×（成本）、5×（时延）。"
    )


@pytest.mark.parametrize(
    "text",
    [
        "1B/4B/12B较基座 +13.1/+6.4/+9.8个百分点。",
        "同树预算（B=24/48，温度0/1）对比，成本/时延都没有报告。",
        "31/32种格式降错。",
        "速度提升2倍。",
    ],
    ids=["one quantity at several sizes", "settings", "a share", "a single number"],
)
def test_other_slashes_are_left_alone(text: str) -> None:
    assert (strands(text), apart(text)) == ([], text)
