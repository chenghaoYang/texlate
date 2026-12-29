"""发往 arXiv 的检索词：只有通用学术短语，看不出论文库里有什么、读者问了什么。"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING

import pytest
from explore_library import library, paper

from texlate.server.explore.lexicon import TOPICS
from texlate.server.explore.outbound import sendable

if TYPE_CHECKING:
    from texlate.server.explore.corpus import Corpus

_SAFE = "video token compression"


def _shelf(*uploads: tuple[str, str, str], groups: tuple[str, ...] = ()) -> Corpus:
    """每篇是 ``(题目, 文件名, 摘要)``。"""
    papers = [
        paper(f"p{number}", title, about)
        for number, (title, _, about) in enumerate(uploads)
    ]
    for item, (_, name, _) in zip(papers, uploads, strict=True):
        item.row["source_name"] = name
    return library(*papers, groups={f"g{n}": name for n, name in enumerate(groups)})


_CORPUS = _shelf(
    (
        "LiteFrame: Efficient Vision Encoders Unlock Frame Scaling",
        "2605.17260",
        "Video encoders are slow.",
    ),
    (
        "Image-First Video Encoding",
        "wang-orchid-final.pdf",
        "We reorder the tokens of a video for faster encoding.",
    ),
    ("Birds Migrate at Night", "Zephyr notes.docx", "Birds find their way."),
    groups=("Orion 视频压缩", "Project Falcon", "后训练"),
)


def _passes(phrase: str, *asked: str) -> bool:
    """与一个可以发的短语一起提议，看它有没有被留下。"""
    question = asked or ("怎么让视频编码更快？",)
    found = sendable([phrase, _SAFE], question, _CORPUS)
    assert _SAFE in found
    return found != [_SAFE]


class TestWhatStaysHome:
    @pytest.mark.parametrize(
        "phrase",
        [
            "LiteFrame video encoder",
            "encoders unlock frame scaling",
            "image first video encoding",
            "image-first token order",
            "birds migrate at night",
        ],
    )
    def test_titles_and_method_names(self, phrase: str) -> None:
        assert not _passes(phrase)

    @pytest.mark.parametrize(
        "phrase",
        ["orion video compression", "project falcon encoder", "falcon video model"],
    )
    def test_group_names(self, phrase: str) -> None:
        assert not _passes(phrase)

    @pytest.mark.parametrize("phrase", ["orchid video encoder", "zephyr video notes"])
    def test_file_names(self, phrase: str) -> None:
        assert not _passes(phrase)

    @pytest.mark.parametrize("phrase", ["encode long videos on", "kestrel video model"])
    def test_the_readers_own_words(self, phrase: str) -> None:
        question = "How do we make Kestrel encode long videos on one card?"
        assert not _passes(phrase, question)

    def test_words_from_earlier_questions_in_the_same_thread(self) -> None:
        assert not _passes(
            "kestrel video encoder", "Kestrel 用什么编码器？", "它为什么慢？"
        )

    @pytest.mark.parametrize(
        "phrase", ["视频编码 加速", "", "one two three four five six", "vidéo encoding"]
    )
    def test_anything_that_is_not_a_short_english_phrase(self, phrase: str) -> None:
        assert not _passes(phrase)


class TestWhatMayBeSent:
    def test_general_terms_even_when_a_title_uses_the_same_word(self) -> None:
        assert _passes("efficient video encoding")

    def test_well_known_abbreviations_in_a_title_group_or_question(self) -> None:
        corpus = _shelf(("Beyond GRPO", "", "We study rewards."), groups=("RL",))
        phrases = ["GRPO reward design", "RL reasoning models"]
        found = sendable(phrases, ["GRPO 和 RL 是什么关系？"], corpus)
        assert found == [phrase.lower() for phrase in phrases]

    def test_public_phrases_stand_in_when_every_proposal_leaks(self) -> None:
        found = sendable(["LiteFrame drafting"], ["投机解码能快多少？"], _CORPUS)
        assert found
        assert set(found) <= {query for t in TOPICS.values() for query in t.queries}

    def test_at_most_three_and_none_when_none_were_proposed(self) -> None:
        many = [
            f"video {word}" for word in ("agent", "reasoning", "retrieval", "memory")
        ]
        assert sendable(many, ["视频"], _CORPUS) == many[:3]
        assert sendable([], ["投机解码能快多少？"], _CORPUS) == []


def test_every_paper_in_a_large_library_is_guarded() -> None:
    words = re.findall(r"\w+", " ".join(topic.en for topic in TOPICS.values()))
    titles = [f"Quill{n}: {words[n % len(words)]}" for n in range(500)]
    corpus = _shelf(*((title, "", "") for title in titles))
    proposed = ["quill7 decoding", "quill499 decoding", "speculative decoding"]
    assert sendable(proposed, ["?"], corpus) == ["speculative decoding"]
