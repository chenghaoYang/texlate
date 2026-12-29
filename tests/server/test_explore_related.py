"""一篇论文和库里哪几篇有关：关系实在的在前，理由里提到的都找得到，无关的不硬凑。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import pytest
from explore_library import Shelf, library, outside, paper, reference

from texlate.server.explore.related import direction_of, ties_inside, ties_outside

if TYPE_CHECKING:
    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.related import Ties
    from texlate.server.schemas.explore import PaperCard

_GROUPS = {"fast": "推理加速", "rl": "后训练"}
_LOTUS = "LOTUS: Semantic Operators"


def _library(groups: dict[str, str] = _GROUPS, **state: Any) -> Corpus:  # noqa: ANN401 -- 转交语料的可选字段
    lotus = reference(_LOTUS, "2407.11111", mentions=12)
    tree = reference("TreeDraft: Faster Speculative Decoding", "2611.00001", mentions=5)
    return library(
        paper(
            "a",
            "TreeDraft: Faster Speculative Decoding",
            "spec",
            group="fast",
            aid="2611.00001",
            refs=(lotus,),
        ),
        paper("b", "SparseLong: Sparse Attention", "attn", group="fast", refs=(tree,)),
        paper("c", "RuleRL: GRPO with Rewards", "rl", group="rl"),
        groups=groups,
        **state,
    )


def _outside(corpus: Corpus, card: PaperCard, **sources: Any) -> Ties:  # noqa: ANN401 -- 转交 Shelf 的来源
    return ties_outside(corpus, Shelf([card], **sources).material(corpus))


def _said(ties: Ties) -> dict[str, str]:
    return {key: reason.text for key, reason in ties.papers.items()}


# ---------- 库外的一篇 ----------


def test_library_paper_that_leans_on_it_comes_first() -> None:
    ties = _outside(_library(), outside("2407.11111", _LOTUS, "attn", days=400))
    assert ties.reasons[0].text == "TreeDraft正文12次提到它"
    assert _said(ties) == {
        "task:a": "TreeDraft正文12次提到它",
        "task:b": "和SparseLong同属「推理加速」",
    }


def test_every_paper_named_in_a_reason_is_listed() -> None:
    root = (reference("A Root", "2504.22222", mentions=2),)
    papers = [paper(f"p{i}", f"Paper {i}", "bird", refs=root) for i in range(9)]
    ties = _outside(library(*papers, groups={}), outside("2504.22222", "A Root"))
    assert ties.reasons[0].text == "你库里9篇都引用了它"
    assert ties.papers.keys() == set(ties.reasons[0].papers)


def test_saved_paper_behind_a_reason_is_listed_too() -> None:
    corpus = _library()
    saved = outside("2612.00009", "GoodDraft: A Paper", "spec", days=30)
    corpus.taste.react(saved, "save", "fast")
    ties = _outside(corpus, outside("2612.00001", "Tree Drafts", "spec", days=9))
    assert _said(ties)[saved.key] == "因为你保存了GoodDraft"
    named = {key for reason in ties.reasons for key in reason.papers}
    assert named <= ties.papers.keys()


def test_reasons_already_given_elsewhere_are_kept() -> None:
    corpus = _library()
    card = outside("2407.11111", _LOTUS, "attn", days=400)
    material = Shelf([card]).material(corpus)
    (*_, last) = ties_outside(corpus, material).reasons
    assert ties_outside(corpus, material, [last]).reasons == [last]


@pytest.mark.parametrize(
    ("lang", "direction", "said"),
    [
        ("zh", "推理加速", "和TreeDraft同属「推理加速」"),
        ("en", "Inference", "In Inference, like TreeDraft"),
    ],
)
def test_paper_without_closer_ties_is_placed_in_its_direction(
    lang: str, direction: str, said: str
) -> None:
    card = outside("2612.00001", "KV Cache Notes", "KV cache for decoding.", days=9)
    ties = _outside(_library({"fast": direction, "rl": "RL"}, lang=lang), card)
    assert ties.papers.keys() == {"task:a", "task:b"}
    assert _said(ties)["task:a"] == said


def test_unrelated_paper_gets_no_made_up_relations() -> None:
    card = outside("2612.00001", "Where Birds Go in Winter", "bird", days=9)
    assert _outside(_library(), card) == ([], {})


# ---------- 库内的一篇 ----------


def test_library_paper_lists_who_cites_it_before_its_neighbours() -> None:
    ties = ties_inside(_library(), "task:a")
    assert list(ties.papers) == ["task:b"]
    assert ties.papers["task:b"].text == "SparseLong正文5次提到它"
    assert ties.reasons == [ties.papers["task:b"]]


def test_sharing_a_direction_is_listed_but_is_no_reason_to_read() -> None:
    corpus = library(
        paper("a", "TreeDraft: Trees", "spec", group="fast"),
        paper("b", "SparseLong: Sparse Attention", "attn", group="fast"),
        groups=_GROUPS,
    )
    ties = ties_inside(corpus, "task:a")
    assert ties.reasons == []
    assert _said(ties) == {"task:b": "和SparseLong同属「推理加速」"}


# ---------- 属于哪个方向 ----------


def test_paper_belongs_to_a_direction_only_when_it_is_really_close() -> None:
    corpus = _library()
    draft = outside("2612.00001", "Tree Drafts", "spec")
    bird = outside("2612.00002", "Where Birds Go in Winter", "bird")
    near, far = (Shelf([card]).material(corpus) for card in (draft, bird))
    assert direction_of(corpus, draft.key, near) == "fast"
    assert direction_of(corpus, bird.key, far) == ""
    assert direction_of(corpus, "task:c", None) == "rl"
