"""写得出各种今日刊故事的小论文库：几篇互相引用、带着精读和正文译文的假论文。"""

from __future__ import annotations

from datetime import date
from typing import TYPE_CHECKING, Any

from dual_kit import marked, write_dual
from explore_library import TODAY, Shelf, library, outside, paper, reading, reference

from texlate.server.schemas.blocks import ProseBlock

if TYPE_CHECKING:
    from pathlib import Path

    from texlate.server.explore.corpus import Corpus, LibraryPaper
    from texlate.server.explore.stories.desk import Desk, Draft
    from texlate.server.schemas.explore import PaperCard

#: 编号、题目、投稿日期，和库内论文介绍它的那句话的译文与原文
STEPS = (
    (
        "2211.17192",
        "SpecDec: Fast Inference from Transformers",
        "2022-11-30",
        "SpecDec 让小模型先猜几个词元，再由大模型一次验证",
        "SpecDec lets a small model guess several tokens before verification",
    ),
    (
        "2401.10774",
        "Medusa: Multiple Decoding Heads",
        "2024-01-19",
        "Medusa 在主干网络上加了几个解码头来并行起草",
        "Medusa adds several decoding heads on top of the backbone",
    ),
    (
        "2401.15077",
        "EAGLE: Rethinking Feature Uncertainty",
        "2024-01-26",
        "EAGLE 改为在特征层面预测下一个词元",
        "EAGLE predicts the next token at the feature level instead",
    ),
    (
        "2506.11111",
        "Sequoia: Hardware-Aware Trees",
        "2025-06-10",
        "Sequoia 把草稿摆成一棵树再一起验证",
        "Sequoia arranges the drafts as a tree and verifies them together",
    ),
)
AGAINST = (
    "与 Medusa 不同，我们的草稿树会随上下文改变形状",
    "Unlike Medusa, our draft tree changes its shape with the context",
)


def cards_of(*steps: tuple[str, ...]) -> list[PaperCard]:
    return [
        outside(aid, title, "spec", days=(TODAY - date.fromisoformat(day)).days)
        for aid, title, day, *_ in steps
    ]


def _says(zh: str, en: str, key: str) -> dict[str, Any]:
    row = marked(f"{zh} [[CITE_1]]。", CITE_1=rf"\cite{{{key}}}")
    return row | {"en": f"{en} [[CITE_1]]."}


def teller(
    folder: Path,
    *steps: tuple[str, ...],
    key: str = "a",
    mentions: int = 2,
    **more: Any,  # noqa: ANN401 -- 转交 paper 的可选字段
) -> LibraryPaper:
    """一篇库内论文，正文逐一介绍了 ``steps`` 里的文献。"""
    folder = folder / key
    folder.mkdir()
    refs = [
        reference(title, aid, int(day[:4]), mentions, (aid,))
        for aid, title, day, *_ in steps
    ]
    told = paper(
        key,
        f"TreeDraft{key.upper()}: Faster Decoding",
        "spec",
        refs=tuple(refs),
        **more,
    )
    rows = [_says(zh, en, aid) for aid, _, _, zh, en in steps]
    pages = {f"s{seq}": {"o": seq + 2, "t": seq + 2} for seq in range(len(rows))}
    told.dual = write_dual(folder, rows, **pages)
    return told


def desk_of(
    *papers: LibraryPaper,
    cards: list[PaperCard] | None = None,
    **state: Any,  # noqa: ANN401 -- 转交语料的可选字段
) -> Desk:
    corpus: Corpus = library(*papers, groups=state.pop("groups", {}), **state)
    return Shelf(cards or []).desk(corpus)


def text_of(draft: Draft) -> str:
    return "\n".join(b.text for b in draft.blocks if isinstance(b, ProseBlock))


def block_of[Kind](draft: Draft, kind: type[Kind]) -> Kind:
    return next(block for block in draft.blocks if isinstance(block, kind))


def pair() -> list[LibraryPaper]:
    roots = tuple(reference(f"Root {i}", f"2501.3000{i}") for i in range(4))
    return [
        paper("a", "TreeDraft: Drafting Trees", "spec", refs=roots, reading=reading()),
        paper("b", "LineDraft: Drafting Lines", "spec", refs=roots, reading=reading()),
    ]
