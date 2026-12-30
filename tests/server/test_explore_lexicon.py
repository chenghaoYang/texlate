"""主题词表：中文问题与英文论文要落到同一个主题上。"""

from __future__ import annotations

import pytest

from texlate.server.explore.lexicon import (
    AREAS,
    TOPICS,
    Topic,
    count_topics,
    topics_in,
)

_LONGEST_QUERY = 6


def _ids(text: str) -> list[str]:
    return [topic.id for topic in topics_in(text)]


@pytest.mark.parametrize("topic", TOPICS.values(), ids=lambda topic: topic.id)
def test_a_topic_is_found_by_its_names_and_its_search_terms(topic: Topic) -> None:
    assert topic.id in _ids(topic.zh)
    assert topic.id in _ids(topic.en)
    for query in topic.queries:
        # 检索词会原样发给 arXiv，只能是英文的通用说法。
        assert query.isascii()
        assert len(query.split()) <= _LONGEST_QUERY


@pytest.mark.parametrize(
    ("question", "title", "shared"),
    [
        (
            "投机解码里草稿模型怎么训练？",
            "Give the Drafter a Second Chance: Speculative Decoding",
            "speculative-decoding",
        ),
        (
            "哪些工作在压缩视觉 token",
            "LLaVA-PruMerge: Adaptive Token Reduction",
            "visual-token-compression",
        ),
        (
            "用RL训练时奖励太稀疏怎么办",
            "From Sparse Rewards to Dense Supervision",
            "reward-density",
        ),
        ("思维链越长越好吗", "Chain-of-Thought Prompting", "chain-of-thought"),
        ("扇出检索是什么", "Query Fan-Out for Diverse Retrieval", "query-expansion"),
    ],
)
def test_a_chinese_question_meets_an_english_title(
    question: str, title: str, shared: str
) -> None:
    assert shared in _ids(question)
    assert shared in _ids(title)


def test_acronyms_are_matched_as_whole_words_in_their_own_case() -> None:
    assert "reinforcement-learning" in _ids("用RL训练")
    assert "reinforcement-learning" not in _ids("see the url and the curl output")
    assert "rag" not in _ids("we drag the average")


def test_frequent_topics_come_first_and_broad_ones_lose_ties() -> None:
    text = "KV cache compression for language models. The KV cache is large."
    assert [(topic.id, count) for topic, count in count_topics(text)] == [
        ("kv-cache", 2),
        ("language-model", 1),
    ]
    assert _ids("A benchmark for text-to-SQL") == ["text-to-sql", "benchmark"]


def test_every_area_has_topics_and_every_topic_an_area() -> None:
    assert {topic.area for topic in TOPICS.values()} == set(AREAS)


def test_ordinary_prose_has_no_topics() -> None:
    assert topics_in("The weather was fine and we went for a walk.") == []
    assert topics_in("") == []
