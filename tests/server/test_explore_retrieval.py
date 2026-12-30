"""为一个问题找论文、挑页：中文问题要找得到英文论文，页要覆盖方法、实验和局限。"""

from __future__ import annotations

import pytest
from explore_library import library, paper

from texlate.server.explore.retrieval import (
    choose_pages,
    compact,
    find_papers,
    named_papers,
)

_CORPUS = library(
    paper("spec", "Draft Again: Cheap Decoding", "spec"),
    paper("attn", "Sparse Attention for Long Context", "attn"),
    paper("rl", "GRPO with Verifiable Rewards", "rl"),
    paper("video", "LiteFrame: Faster Video Encoding", "video"),
    paper("bird", "Birds across Continents", "bird"),
    groups={},
)
_CARDS = {key: item.card for key, item in _CORPUS.papers.items()}


def _first(question: str, **bodies: str) -> str:
    texts = {f"task:{key}": text.encode() for key, text in bodies.items()}
    found = find_papers(question, _CORPUS, lambda key: texts.get(key, b""))
    assert sorted(found) == sorted(_CORPUS.papers)
    return found[0]


class TestFindingPapers:
    @pytest.mark.parametrize(
        ("question", "expected"),
        [
            ("投机解码能快多少？", "task:spec"),
            ("稀疏注意力怎么省显存？", "task:attn"),
            ("How are verifiable rewards built?", "task:rl"),
        ],
    )
    def test_a_question_in_either_language_reaches_the_right_paper(
        self, question: str, expected: str
    ) -> None:
        assert _first(question) == expected

    def test_words_found_only_in_the_translated_body_still_count(self) -> None:
        assert _first("候鸟会不会迷路？") != "task:bird"
        body = "候鸟在迁徙途中很少迷路，它们依靠地磁。" * 3
        assert _first("候鸟会不会迷路？", bird=body) == "task:bird"

    def test_a_word_every_paper_uses_does_not_decide(self) -> None:
        common = dict.fromkeys(("spec", "attn", "rl", "video"), "模型" * 9)
        assert _first("哪个模型谈到地磁？", **common, bird="地磁") == "task:bird"

    def test_a_paper_named_in_the_question_comes_first(self) -> None:
        question = "liteframe 和稀疏注意力有什么关系？"
        assert named_papers(question, _CARDS) == ["task:video"]
        assert _first(question) == "task:video"

    def test_names_match_whole_words_in_any_spacing(self) -> None:
        assert named_papers("draft-again 怎么做的", _CARDS) == ["task:spec"]
        assert named_papers("liteframework 是什么", _CARDS) == []


def _page(heading: str, words: str = "", size: int = 1000) -> str:
    return f"{heading}\n{words}\n".ljust(size, "x")


_PAGES = {
    1: _page("1 Introduction"),
    2: _page("2 Related Work"),
    3: _page("3 Method", "encoder latency"),
    4: _page("3.1 Training"),
    5: _page("4 Experiments", "Table 1: Main results"),
    6: _page("4.1 Ablation", "encoder latency latency"),
    7: _page("5 Conclusion"),
    8: _page("6 Limitations", "limitations of our work"),
    9: _page("References", "encoder latency latency latency"),
}


class TestChoosingPages:
    def test_everything_but_the_references_is_read_when_it_fits(self) -> None:
        assert choose_pages(_PAGES, ["latency"], 20_000) == [*range(1, 9)]

    def test_a_tight_budget_still_covers_method_results_and_limits(self) -> None:
        assert choose_pages(_PAGES, ["encoder latency"], 4100) == [1, 3, 6, 8]

    def test_the_question_decides_which_other_pages_are_read(self) -> None:
        pages = _PAGES | {4: _page("3.1 Training", "cosine schedule warmup")}
        assert choose_pages(pages, ["warmup schedule"], 4100) == [1, 4, 5, 8]
        assert choose_pages(pages, ["encoder latency"], 4100) == [1, 3, 6, 8]

    def test_a_page_too_long_for_the_budget_does_not_stop_the_rest(self) -> None:
        pages = _PAGES | {3: _page("3 Method", size=9000)}
        assert choose_pages(pages, [], 3000) == [1, 5, 8]


def test_layout_gaps_shrink_but_table_columns_stay_apart() -> None:
    assert compact("a      b\n \n\n\nc") == "a   b\nc"
