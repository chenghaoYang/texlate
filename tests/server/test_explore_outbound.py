"""发往 arXiv 的检索词：只有通用学术短语，看不出论文库里有什么、读者问了什么。"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING

import pytest
from explore_library import library, paper

from texlate.server.explore.lexicon import TOPICS
from texlate.server.explore.outbound import sendable

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.explore.corpus import LibraryPaper

_SAFE = "video token compression"
#: 本机存着的公开题录，提问时用来认普通词
_PUBLISHED = (
    "Quiet encoders: a model that can encode long videos on small cards",
    "We find a river of tokens; saliency is found before encoding. Falcon is a model.",
)


def _arxiv(title: str, abstract: str = "") -> LibraryPaper:
    return paper(title, title, abstract, aid="2605.17260")


def _upload(title: str, file: str, abstract: str = "") -> LibraryPaper:
    """读者自己传上来的文件，没有 arXiv 编号。"""
    item = paper(title, title, abstract)
    item.row["source_name"] = file
    return item


_CORPUS = library(
    _arxiv(
        "LiteFrame: Efficient Vision Encoders Unlock Frame Scaling",
        "Video encoders are slow. We study the cost of a frame and unlock scaling.",
    ),
    _upload(
        "Image-First Video Encoding",
        "wang-orchid-final.pdf",
        "We reorder saliency tokens before encoding with a zebrafish prior.",
    ),
    _upload("Birds Migrate at Night", "Zephyr notes.docx", "Birds find their way."),
    groups={"a": "Orion 视频压缩", "b": "Project Falcon", "c": "quiet river"},
)


def _passes(phrase: str, *asked: str) -> bool:
    """与一个可以发的短语一起提议，看它有没有被留下。"""
    question = asked or ("怎么让视频编码更快？",)
    found = sendable([phrase, _SAFE], question, _CORPUS, _PUBLISHED)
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
        [
            "orion video compression",
            "project falcon encoder",
            "falcon video model",
            "quiet river encoders",
        ],
    )
    def test_group_names(self, phrase: str) -> None:
        assert not _passes(phrase)

    @pytest.mark.parametrize("phrase", ["orchid video encoder", "zephyr video notes"])
    def test_file_names(self, phrase: str) -> None:
        assert not _passes(phrase)

    @pytest.mark.parametrize(
        "phrase", ["zebrafish video tokens", "reorder saliency tokens before encoding"]
    )
    def test_what_an_uploaded_file_says(self, phrase: str) -> None:
        assert not _passes(phrase)

    @pytest.mark.parametrize(
        ("question", "phrase"),
        [
            ("How do we make Kestrel encode long videos on a card?", "kestrel model"),
            (
                "How do we make Kestrel encode long videos on a card?",
                "encode long videos on",
            ),
            ("kestrel 用什么编码器？", "kestrel video encoder"),
            ("KestrelNet 有多快？", "kestrel net encoder"),
            ("红隼项目用什么编码器？", "kestrel video encoder"),
            (
                "how should i build a kestrel tokenizer design for my lab",
                "kestrel tokenizer design",
            ),
        ],
    )
    def test_the_readers_own_words(self, question: str, phrase: str) -> None:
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

    @pytest.mark.parametrize(
        ("question", "phrase"),
        [
            ("Mamba 能处理长视频吗？", "mamba long videos"),
            ("KV cache 怎么省？", "kv cache cost"),
            ("which tokens are found by saliency", "saliency tokens"),
        ],
    )
    def test_public_words_in_a_question(self, question: str, phrase: str) -> None:
        assert _passes(phrase, question)

    def test_words_that_no_public_record_uses_wait_until_one_does(self) -> None:
        corpus = library(groups={})
        asked = ["怎么在楼里认路？"]
        assert sendable(["indoor wayfinding"], asked, corpus) == []
        records = ["Indoor wayfinding", "An indoor robot learns wayfinding."]
        found = sendable(["indoor wayfinding"], asked, corpus, records)
        assert found == ["indoor wayfinding"]

    def test_well_known_abbreviations_in_a_title_group_or_question(self) -> None:
        corpus = library(
            _arxiv("Beyond GRPO", "We study reward design for reasoning."),
            groups={"a": "RL"},
        )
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

    def test_public_records_are_read_only_when_something_needs_checking(self) -> None:
        def records() -> Iterator[str]:
            pytest.fail("没有要核对的短语，不该去读")
            yield ""

        assert sendable([], ["投机解码能快多少？"], _CORPUS, records()) == []


def test_every_paper_in_a_large_library_is_guarded() -> None:
    words = re.findall(r"\w+", " ".join(topic.en for topic in TOPICS.values()))
    titles = [f"Quill{n}: {words[n % len(words)]}" for n in range(500)]
    corpus = library(*map(_arxiv, titles), groups={})
    proposed = ["quill7 decoding", "quill499 decoding", "speculative decoding"]
    assert sendable(proposed, ["?"], corpus) == ["speculative decoding"]
