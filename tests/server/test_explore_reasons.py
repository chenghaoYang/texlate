"""推荐理由：只写数得出来的事实，每条都带着支撑它的论文。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import pytest
from dual_kit import marked, write_dual
from explore_library import Shelf, library, outside, paper, reference

from texlate.server.explore.excerpt import clip, nickname, short_title, width
from texlate.server.explore.profile import themes_of
from texlate.server.explore.reasons import Explainer
from texlate.server.schemas.explore import PaperCard

if TYPE_CHECKING:
    from pathlib import Path

    from texlate.server.explore.corpus import Corpus, Reference
    from texlate.server.schemas.explore import Reason

_GROUPS = {"fast": "推理加速", "rl": "后训练"}
_LOTUS = "LOTUS: Semantic Operators"
_ROOTS = [f"2501.3000{i}" for i in range(6)]


def _library(**state: Any) -> Corpus:  # noqa: ANN401 -- 转交语料的可选字段
    listed = reference("A Paper Everyone Lists", "2504.22222")
    lotus = reference(_LOTUS, "2407.11111", mentions=12)
    roots = [reference(f"Root {i}", aid) for i, aid in enumerate(_ROOTS)]
    return library(
        paper(
            "a",
            "TreeDraft: Faster Speculative Decoding",
            "spec",
            group="fast",
            aid="2611.00001",
            refs=(lotus, listed, *roots),
        ),
        paper("b", "SparseLong: Sparse Attention", "attn", group="fast"),
        paper("c", "RuleRL: GRPO with Rewards", "rl", group="rl", refs=(listed,)),
        groups=_GROUPS,
        **state,
    )


def _explain(
    corpus: Corpus,
    card: PaperCard,
    *first: str,
    near: str = "",
    **sources: Any,  # noqa: ANN401 -- 转交 Shelf 的来源
) -> list[Reason]:
    judge = Shelf([card], **sources).judge(corpus)
    judge.fresh()
    explainer = Explainer(corpus, themes_of(corpus))
    return explainer.of(judge.of(card.arxiv_id), *first, near=near)


def _texts(reasons: list[Reason]) -> list[str]:
    return [reason.text for reason in reasons]


def test_repeated_mentions_are_counted_and_quote_the_paper(tmp_path: Path) -> None:
    said = "我们沿用 LOTUS 的语义算子来过滤整张表格。"
    ref = reference(_LOTUS, "2407.11111", mentions=12, cite_keys=("Lotus24",))
    a = paper("a", "TreeDraft: Faster Decoding", "spec", refs=(ref,))
    row = marked(said.replace("来", " [[CITE_1]] 来"), CITE_1=r"\cite{lotus24}")
    a.dual = write_dual(tmp_path, [row])
    card = outside("2407.11111", _LOTUS, days=400)
    reason = _explain(library(a, groups={}), card)[0]
    assert reason.text == "《TreeDraft》正文 12 次提到它"
    assert (reason.kind, reason.papers) == ("cocited", ["task:a"])
    assert reason.quote == said


def test_when_many_cite_it_their_number_comes_first() -> None:
    refs = (reference("A Root", "2504.22222", mentions=9),)
    papers = [paper(key, f"Paper {key}", "spec", refs=refs) for key in "abc"]
    card = outside("2504.22222", "A Root", days=400)
    reasons = _explain(library(*papers, groups={}), card)
    assert reasons[0].text == "你库里 3 篇都引用了它"
    assert len(reasons[0].papers) == len(papers)


def test_paper_cited_by_several_lists_them_all() -> None:
    card = outside("2504.22222", "A Paper Everyone Lists", days=400)
    reason = _explain(_library(), card)[0]
    assert reason.text == "你库里 2 篇都引用了它"
    assert reason.papers == ["task:a", "task:c"]


def test_new_paper_says_when_it_came_out_and_what_it_shares() -> None:
    card = outside("2612.00001", "Tree Drafts for Speculative Decoding", "spec")
    reason = _explain(_library(), card)[0]
    assert reason.text == "昨天提交，和《TreeDraft》都研究投机解码"
    assert (reason.kind, reason.papers) == ("fresh", ["task:a"])


def test_older_paper_mentions_the_relation_without_a_date() -> None:
    card = outside("2612.00001", "Drafts, Revisited", "spec", days=9)
    reason = _explain(_library(), card)[0]
    assert (reason.kind, reason.text) == ("similar", "和《TreeDraft》都研究投机解码")


@pytest.mark.parametrize(("title", "about", "shared", "said"), [
    ("Tree Drafts for Speculative Decoding", "spec", 2, False),
    ("Tree Drafts for Speculative Decoding", "spec", 3, True),
    ("Group Policy Rewards for Reasoning", "rl", 4, False),
    ("Group Policy Rewards for Reasoning", "rl", 5, True),
])  # fmt: skip
def test_shared_references_need_to_be_more_when_the_papers_differ(
    title: str,
    about: str,
    shared: int,
    said: bool,  # noqa: FBT001 -- 参数化的预期
) -> None:
    card = outside("2612.00001", title, about, days=9)
    reasons = _explain(_library(), card, cites={card.arxiv_id: set(_ROOTS[:shared])})
    assert (f"和《TreeDraft》有 {shared} 篇相同的参考文献" in _texts(reasons)) is said


def test_citing_a_library_paper_and_shared_authors_are_worth_saying() -> None:
    card = outside(
        "2612.00001", "Drafts, Revisited", "spec", days=9, authors=["Ann Li", "Bo Wu"]
    )
    reasons = _explain(
        _library(),
        card,
        cites={card.arxiv_id: {"2611.00001"}},
        authors={"task:a": ["Bo Wu", "Ann Li", "Cy Xu"], "task:b": ["Bo Wu"]},
    )
    assert _texts(reasons) == [
        "引用了你库里的《TreeDraft》",
        "作者也写过你库里的《TreeDraft》",
        "和《TreeDraft》都研究投机解码",
    ]


def test_place_on_the_list_is_only_told_near_the_top() -> None:
    corpus = _library()
    board = [outside(f"2612.3{i:04}", "Tree Drafts", "spec", days=9) for i in range(30)]
    judge = Shelf(board, hot=[card.arxiv_id for card in board]).judge(corpus)
    explain = Explainer(corpus, themes_of(corpus)).of
    top = explain(judge.of(board[4].arxiv_id), "trending")
    low = explain(judge.of(board[20].arxiv_id), "trending")
    assert top[0].text == "alphaXiv 本周第 5，也研究投机解码"
    assert "trending" not in {reason.kind for reason in low}


def test_popular_paper_without_a_common_topic_names_its_direction() -> None:
    card = outside("2612.00001", "KV Cache Notes", "KV cache for decoding.", days=9)
    reason = _explain(_library(), card, "trending", hot=[card.arxiv_id])[0]
    assert reason.text == "alphaXiv 本周第 1，属于「推理加速」"
    assert reason.papers == []


def test_views_of_old_papers_are_not_news() -> None:
    corpus = _library()
    fresh = outside("2612.00001", "Tree Drafts", "spec", days=9, views=640)
    old = outside("2401.00001", "Old Drafts", "spec", days=700, views=640)
    assert "9 天里 640 次浏览，也研究投机解码" in _texts(_explain(corpus, fresh))
    assert not any("浏览" in text for text in _texts(_explain(corpus, old)))


def test_bridge_names_one_topic_and_one_paper_from_each_side() -> None:
    both = (
        "Speculative decoding with a draft model, and speculative decoding again."
        " We train the draft with GRPO; GRPO rewards accepted tokens."
    )
    card = outside("2612.00001", "Rewarding Good Drafts", both, days=9)
    reason = _explain(_library(), card, "bridge")[0]
    assert reason.kind == "bridge"
    assert reason.text == "同时研究投机解码和策略优化"
    assert reason.papers == ["task:a", "task:c"]


def test_saved_and_wanted_papers_are_given_as_the_cause() -> None:
    saved = outside("2612.00009", "GoodDraft: A Paper", "spec", days=30)
    card = outside("2612.00001", "Tree Drafts for Decoding", "spec", days=9)
    corpus = _library()
    corpus.taste.react(saved, "save", "fast")
    assert _explain(corpus, card, "feedback")[0].text == "因为你保存了《GoodDraft》"
    corpus.taste.react(saved, "more", "fast")
    reason = _explain(corpus, card, "feedback")[0]
    assert reason.text == "因为你想多看《GoodDraft》这样的"
    assert reason.papers == ["arxiv:2612.00009"]


def test_named_library_paper_is_compared_first() -> None:
    card = outside("2612.00001", "Long Drafts", "spec sparse", days=9)
    card.abstract = (
        "Speculative decoding with a draft model for speculative decoding."
        " Sparse attention keeps the KV cache small; sparse attention is cheap."
    )
    reasons = _explain(_library(), card, "similar", near="task:b")
    assert reasons[0].papers == ["task:b"]
    assert reasons[0].text == "和《SparseLong》都研究稀疏注意力"


def test_nothing_in_common_means_nothing_to_say() -> None:
    card = outside("2612.00001", "Where Birds Go in Winter", "bird", days=9)
    assert _explain(library(groups={}), card) == []


def _between(a_refs: tuple[Reference, ...], b_refs: tuple[Reference, ...]) -> list[str]:
    """两篇主题不同的库内论文，从 a 看 b 的那句话。"""
    corpus = library(
        paper("a", "TreeDraft: Faster Decoding", "spec", aid="2611.00001", refs=a_refs),
        paper("b", "RuleRL: GRPO with Rewards", "rl", aid="2611.00002", refs=b_refs),
        groups={},
    )
    reason = Explainer(corpus, []).between("task:a", "task:b")
    return [reason.kind, reason.text] if reason else []


def test_two_library_papers_are_related_by_who_cites_whom() -> None:
    """引用优先于相同的参考文献；反复提到时说次数。"""
    roots = tuple(reference(f"Root {i}", aid) for i, aid in enumerate(_ROOTS[:3]))
    a = reference("TreeDraft: Faster Decoding", "2611.00001")
    b = reference("RuleRL: GRPO with Rewards", "2611.00002")
    often = reference("RuleRL: GRPO with Rewards", "2611.00002", mentions=7)
    assert _between((b, *roots), roots) == ["cocited", "《TreeDraft》引用了它"]
    assert _between((often,), ()) == ["cocited", "《TreeDraft》正文 7 次提到它"]
    assert _between(roots, (a, *roots)) == ["similar", "引用了你库里的《TreeDraft》"]
    assert _between(roots, roots) == ["similar", "和《TreeDraft》有 3 篇相同的参考文献"]
    assert _between((), ()) == []


def test_two_library_papers_on_one_topic_say_which() -> None:
    corpus = library(
        paper("a", "TreeDraft: Faster Speculative Decoding", "spec"),
        paper("b", "Second Drafts for Speculative Decoding", "spec"),
        groups={},
    )
    reason = Explainer(corpus, []).between("task:a", "task:b")
    assert reason is not None
    assert reason.text == "和《TreeDraft》都研究投机解码"


@pytest.mark.parametrize("lang", ["zh", "en"])
def test_reasons_fit_on_one_line_and_never_flatter(lang: str) -> None:
    long = "Speculative Decoding With a Very Long and Winding Title That Never Ends"
    refs = (reference("A Reference", "2504.22222", mentions=40),)
    corpus = library(
        paper("a", long, "spec", group="fast", refs=refs),
        paper("c", f"Rewards and {long}", "rl", group="rl", refs=refs),
        groups=_GROUPS,
        lang=lang,
    )
    cards = [
        outside("2504.22222", "A Reference", "spec", days=300),
        outside("2612.00001", "Tree Drafts for Speculative Decoding", "spec", views=99),
    ]
    found = [
        reason
        for card in cards
        for reason in _explain(corpus, card, hot=[card.arxiv_id])
    ]
    assert found
    for reason in found:
        assert width(reason.text) <= 28  # noqa: PLR2004 -- 一行的宽度
        assert "%" not in reason.text
        assert "兴趣" not in reason.text


def test_english_reasons_read_as_english() -> None:
    corpus = _library(lang="en")
    cited = _explain(corpus, outside("2407.11111", _LOTUS, days=400))
    fresh = _explain(
        corpus, outside("2612.00001", "Tree Drafts for Speculative Decoding", "spec")
    )
    assert cited[0].text == "Mentioned 12 times in TreeDraft"
    assert fresh[0].text == "About speculative decoding, like TreeDraft; one day old"


@pytest.mark.parametrize(("title", "title_zh", "short"), [
    ("LiteFrame: Efficient Vision Encoders", "LiteFrame：高效视觉编码器", "LiteFrame"),
    ("Elastic Threshold Attention: Learned Sparsity", "弹性阈值注意力：稀疏", "弹性阈值注意力"),
    ("Fan-Out Retrieval", "通过扩散模型实现属性对齐的高效扇出检索", "高效扇出检索"),
    ("Give the Drafter a Second Chance to Guess", "", "Give the Drafter…"),
    ("Attention Is All You Need", "注意力就是你所需要的全部", "注意力就是你所需要的全部"),
])  # fmt: skip
def test_short_titles_still_tell_the_papers_apart(
    title: str, title_zh: str, short: str
) -> None:
    card = PaperCard(key="k", title=title, title_zh=title_zh)
    assert short_title(card, "zh") == short


@pytest.mark.parametrize(("title", "name"), [
    ("LiteFrame: Efficient Vision Encoders", "LiteFrame"),
    ("Qwen3 Technical Report", "Qwen3"),
    ("Attention Is All You Need", ""),
    ("Who Watches the Drafter: A Study of Verification", ""),
])  # fmt: skip
def test_only_names_the_authors_gave_are_nicknames(title: str, name: str) -> None:
    assert nickname(title) == name


def test_clipped_text_ends_on_a_whole_word() -> None:
    assert clip("自训练与自博弈在大模型中的应用", 8) == "自训练与自博弈…"
    assert clip("The Cost of Reasoning in the Wild", 9) == "The Cost…"
    assert clip("短句", 8) == "短句"
