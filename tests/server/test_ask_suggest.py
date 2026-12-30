"""提问建议：从论文库现在的样子里找，每条都说清讲的是哪几篇。"""

from __future__ import annotations

import re
from itertools import islice

from explore_library import NOW, library, paper, reading, reference

from texlate.server.explore.memory import Direction, ProfileState
from texlate.server.explore.rounds import rounds
from texlate.server.explore.suggest import suggestions

_GROUPS = {"g1": "推理加速", "g2": "视频"}
_DRAFT = "Speculative Decoding with Cheap Drafts"
_GUESS = "Speculative Decoding without Drafts"


def _pair(**options: object) -> list:
    """两篇都讲投机解码的论文。"""
    return [
        paper("a", _DRAFT, "spec", group="g1", **options),
        paper("b", _GUESS, "spec", group="g1", **options),
    ]


def _asked(found: list) -> dict[str, list[str]]:
    return {each.question: each.papers for each in found}


def test_what_a_reading_left_open_is_asked_about_that_paper() -> None:
    """推断改写成的问题带着它的论文，点下去就只问这一篇。"""
    doubt = "加速可能主要来自更大的批量，而非草稿模型。换成单条请求再测。"
    corpus = library(
        paper("a", "Drafty: Cheap Drafts", "spec", reading=reading(doubt), opened=NOW),
        paper("c", "Birds", "bird", opened=NOW),
        groups={},
    )
    found = _asked(suggestions(corpus, ()))
    assert found["加速来自更大的批量，还是草稿模型？"] == ["task:a"]


def test_two_close_papers_are_compared_on_what_both_deal_with() -> None:
    """比较的两篇写明共同的主题；题目长得写不全时说「这两篇」，不留半截题目。"""
    corpus = library(*_pair(opened=NOW), groups=_GROUPS)
    [(question, papers)] = [
        row for row in _asked(suggestions(corpus, ())).items() if len(row[1]) > 1
    ]
    assert papers == ["task:a", "task:b"]
    assert "投机解码" in question
    assert question.startswith("这两篇")
    assert "…" not in question


def test_new_papers_nobody_opened_are_offered_together() -> None:
    """只算近一个月入库、还没读的；篇数是数出来的。"""
    corpus = library(
        paper("new1", "Drafty: Cheap Drafts", "spec", age=2),
        paper("new2", "Watcher: Long Videos", "video", age=3),
        paper("read", "Birdy: Migration", "bird", age=4, opened=NOW),
        paper("old", "Agently: Tool Plans", "agent", age=90),
        groups={},
    )
    found = {q: set(p) for q, p in _asked(suggestions(corpus, ())).items()}
    assert {"task:new1", "task:new2"} in found.values()
    together = next(q for q, p in found.items() if len(p) > 1)
    assert re.findall(r"\d+", together) == ["2"]


def test_a_direction_with_several_papers_is_checked_for_agreement() -> None:
    """方向的名字和篇数照实写；两篇以下谈不上互相印证。"""
    third = paper("c", "Speculative Decoding on Phones", "spec", group="g1", opened=NOW)
    lone = paper("d", "Long Videos", "video", group="g2", opened=NOW)
    corpus = library(*_pair(opened=NOW), third, lone, groups=_GROUPS)
    found = _asked(suggestions(corpus, ()))
    [question] = [q for q, papers in found.items() if len(papers) > len(_GROUPS)]
    assert "“推理加速”这3篇" in question
    assert not any("“视频”" in q for q in found)


def test_a_group_counts_only_the_papers_already_filed_in_it() -> None:
    """论文库只是建议归进来的还不算，问句里的篇数才和侧栏一样。"""
    third = paper("c", "Speculative Decoding on Phones", "spec", group="g1", opened=NOW)
    advised = paper("d", "Speculative Decoding at Scale", "spec", opened=NOW)
    advised.advised = "g1"
    corpus = library(*_pair(opened=NOW), third, advised, groups=_GROUPS)
    found = _asked(suggestions(corpus, ()))
    [papers] = [papers for q, papers in found.items() if "“推理加速”这3篇" in q]
    assert sorted(papers) == ["task:a", "task:b", "task:c"]


def test_what_one_direction_does_is_carried_over_to_another() -> None:
    """两个方向根基相通又没有论文连起来时，问一边的做法能不能用到另一边，只留头一问。"""
    shared = tuple(
        reference(f"A Shared Classic Work Number {n}", f"1706.0000{n}")
        for n in range(1, 4)
    )
    corpus = library(
        paper("a", "Speculative Drafting", "spec", group="g1", refs=shared),
        paper("c", "Watcher: Long Videos", "video", group="g2", refs=shared),
        groups=_GROUPS,
    )
    [question] = [q for q in _asked(suggestions(corpus, ())) if "能不能用到" in q]
    assert question.startswith("Speculative Drafting的")
    assert "Watcher研究的" in question
    assert question.count("？") == 1


def test_an_answered_question_makes_room_for_another() -> None:
    """问过的不再出现，空出来的位置给同一种来源的下一条。"""
    corpus = library(*_pair(), groups=_GROUPS)
    before = _asked(suggestions(corpus, ()))
    first = next(iter(before))
    after = _asked(suggestions(corpus, {first}))
    assert first not in after
    assert set(before) - {first} <= set(after)


def test_papers_already_read_side_by_side_are_not_paired_again() -> None:
    """用自己的话比较过的两篇，也不再请人比较一次。"""
    corpus = library(*_pair(opened=NOW), groups=_GROUPS)
    both = frozenset({"task:a", "task:b"})
    assert any(set(each.papers) == both for each in suggestions(corpus, ()))
    assert not any(set(e.papers) == both for e in suggestions(corpus, (), {both}))


def test_a_muted_direction_is_left_alone() -> None:
    """用户不想再看的方向，不拿来提问。"""
    corpus = library(
        *_pair(),
        paper("d", "Long Videos", "video", group="g2"),
        groups=_GROUPS,
        profile=ProfileState(directions={"g1": Direction(muted=True)}),
    )
    named = {key for each in suggestions(corpus, ()) for key in each.papers}
    assert named == {"task:d"}


def test_a_question_that_leans_on_the_reading_is_left_out() -> None:
    """「这些误判」离开精读就不知道指什么。"""
    doubt = "关键是策略能否放大这些误判。"
    corpus = library(
        paper("a", "Drafty: Cheap Drafts", "spec", reading=reading(doubt)), groups={}
    )
    found = _asked(suggestions(corpus, ()))
    assert found
    assert not any("这些" in question for question in found)


def test_one_new_paper_is_enough_to_ask_about() -> None:
    """没有精读、没有别的论文时，问从哪读起；空库没有建议。"""
    corpus = library(paper("a", "Drafty: Cheap Drafts", "spec"), groups={})
    found = suggestions(corpus, ())
    assert found
    assert all(each.papers == ["task:a"] for each in found)
    assert all("Drafty" in each.question for each in found)
    assert suggestions(library(groups={}), ()) == []


def test_english_interface_asks_in_english() -> None:
    """精读是中文的，它留下的疑问不搬到英文界面。"""
    doubt = "加速可能主要来自更大的批量，而非草稿模型。换成单条请求再测。"
    first, second = _pair(reading=reading(doubt))
    corpus = library(first, second, groups={"g1": "Decoding"}, lang="en")
    found = _asked(suggestions(corpus, ()))
    assert ["task:a", "task:b"] in found.values()
    assert not any(re.search(r"[一-鿿]", question) for question in found)


def test_rounds_take_one_from_each_group_and_only_what_is_needed() -> None:
    """轮流各出一个，出完的跳过，没轮到的不去算；同一个迭代器给两次就每轮出两个。"""
    computed = []

    def slow() -> object:
        for item in "xyz":
            computed.append(item)
            yield item

    assert [*rounds(["abc", "", "d"])] == ["a", "d", "b", "c"]
    twice = iter("1234")
    assert [*rounds([twice, "ab", twice])] == ["1", "a", "2", "3", "b", "4"]
    assert [*islice(rounds(["a", slow()]), 2)] == ["a", "x"]
    assert computed == ["x"]
