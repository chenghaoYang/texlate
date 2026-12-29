"""论文归成方向：分组优先，其余按内容并入或另立，编号稳定。"""

from __future__ import annotations

from typing import TYPE_CHECKING

from explore_library import library, paper

from texlate.server.explore.grouping import MAX_CLUSTERS, cluster, weigh

if TYPE_CHECKING:
    from texlate.server.explore.corpus import LibraryPaper

_GROUPS = {"g1": "高效推理", "g2": "后训练"}


def _grouped() -> list[LibraryPaper]:
    return [
        paper("a", "Faster Speculative Decoding", "spec", group="g1"),
        paper("b", "Sparse Attention for Long Context", "attn", group="g1"),
        paper("c", "GRPO with Verifiable Rewards", "rl", group="g2"),
        paper("d", "On-Policy Distillation", "distill", group="g2"),
    ]


def test_ungrouped_paper_joins_the_group_it_resembles() -> None:
    corpus = library(
        *_grouped(),
        paper("new", "Drafting Trees for Speculative Decoding", "spec"),
        groups=_GROUPS,
    )
    first, second = cluster(corpus, {})
    assert (first.id, first.papers) == ("g1", ["task:a", "task:b", "task:new"])
    assert "task:new" not in second.papers


def test_the_librarys_suggestion_beats_resemblance() -> None:
    new = paper("new", "Drafting Trees for Speculative Decoding", "spec")
    new.advised = "g2"
    first, second = cluster(library(*_grouped(), new, groups=_GROUPS), {})
    assert first.papers == ["task:a", "task:b"]
    assert second.papers == ["task:c", "task:d", "task:new"]


def test_a_suggested_group_counts_even_when_nothing_was_filed_in_it() -> None:
    new = paper("new", "Drafting Trees for Speculative Decoding", "spec")
    new.advised = "g3"
    found = cluster(library(*_grouped(), new, groups=_GROUPS | {"g3": "起草"}), {})
    assert [each.id for each in found] == ["g1", "g2", "g3"]
    assert found[2].papers == ["task:new"]


def test_a_suggested_paper_does_not_shift_what_the_group_is_about() -> None:
    def homes(*more: LibraryPaper) -> list[str]:
        loose = paper("n", "Sparse Attention for Reasoning", "attn")
        corpus = library(*_grouped(), loose, *more, groups=_GROUPS)
        return [each.id for each in cluster(corpus, {}) if "task:n" in each.papers]

    others = [paper(f"m{i}", f"Sparse Attention {i}", "attn") for i in range(6)]
    for other in others:
        other.advised = "g2"
    assert homes(*others) == homes() == ["g1"]


def test_a_paper_kept_out_of_every_group_gets_its_own_direction() -> None:
    new = paper("new", "Drafting Trees for Speculative Decoding", "spec")
    new.apart = True
    first, second, own = cluster(library(*_grouped(), new, groups=_GROUPS), {})
    assert "task:new" not in (*first.papers, *second.papers)
    assert (own.id, own.papers) == ("auto-inference", ["task:new"])


def test_unlike_paper_starts_its_own_direction_named_after_its_area() -> None:
    corpus = library(
        *_grouped(), paper("v", "Long Video Understanding", "video"), groups=_GROUPS
    )
    third = cluster(corpus, {})[2]
    assert third.id == "auto-vision-language"
    assert third.papers == ["task:v"]
    assert third.name
    assert third.name_en.isascii()


def test_paper_outside_the_field_belongs_to_no_direction() -> None:
    corpus = library(*_grouped(), paper("z", "Seasonal Routes", "bird"), groups=_GROUPS)
    assert all("task:z" not in each.papers for each in cluster(corpus, {}))


def test_new_papers_do_not_move_or_rename_existing_directions() -> None:
    loose = [
        paper("v", "Long Video Understanding", "video"),
        paper("t", "Tool Calling Agents", "agent"),
    ]
    before = {
        each.id: set(each.papers) for each in cluster(library(*loose, groups={}), {})
    }
    more = [paper(f"v{i}", f"Video Understanding {i}", "video") for i in range(3)]
    after = {
        each.id: set(each.papers)
        for each in cluster(library(*loose, *more, groups={}), {})
    }
    assert before.keys() == after.keys()
    assert all(before[cid] <= after[cid] for cid in before)


def test_a_crowded_area_is_split_into_a_more_specific_direction() -> None:
    crowd = [paper(f"s{i}", f"Speculative Decoding {i}", "spec") for i in range(6)]
    crowd += [
        paper(
            f"q{i}", f"Post-Training Quantization {i}", "Weight quantization to 4 bits."
        )
        for i in range(6)
    ]
    found = {
        each.id: len(each.papers) for each in cluster(library(*crowd, groups={}), {})
    }
    assert len(found) == 2  # noqa: PLR2004 -- 推理加速与拆出的一个具体主题
    assert sorted(found.values()) == [6, 6]


def test_directions_stay_within_the_number_of_colours() -> None:
    subjects = {
        "spec": "Speculative decoding",
        "attn": "Sparse attention",
        "rl": "Verifiable rewards",
        "agent": "Tool use agent",
        "video": "Video understanding",
        "Diffusion model for image generation.": "Text-to-image diffusion",
        "Dense retrieval for RAG.": "Retrieval-augmented generation",
        "Jailbreak attacks and red teaming.": "Jailbreak",
        "Sparse autoencoders reveal features.": "Mechanistic interpretability",
        "Robot manipulation with a VLA model.": "Vision-language-action model",
        "Speech recognition with a speech language model.": "Speech recognition",
    }
    papers = [
        paper(f"p{i}", title, about)
        for i, (about, title) in enumerate(subjects.items())
    ]
    found = cluster(library(*papers, groups={}), {})
    assert len(found) <= MAX_CLUSTERS
    assert sum(len(each.papers) for each in found) == len(papers)


def test_added_direction_collects_matching_loose_papers_only() -> None:
    corpus = library(
        *_grouped(), paper("v", "Long Video Understanding", "video"), groups=_GROUPS
    )
    added = next(
        each for each in cluster(corpus, {"own-1": "视频理解"}) if each.id == "own-1"
    )
    assert added.papers == ["task:v"]
    assert added.topics[0].id == "video-understanding"


def test_repeating_a_word_does_not_dominate_the_topics() -> None:
    once = weigh([("speculative decoding with a draft model", 1.0)])
    often = weigh([("speculative decoding " * 30, 1.0)])
    assert often["speculative-decoding"] <= 3 * once["speculative-decoding"]
