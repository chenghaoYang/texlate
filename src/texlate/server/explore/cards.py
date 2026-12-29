"""发给界面的论文名片：补上读过没有、存过没有与推荐理由。"""

from __future__ import annotations

from typing import TYPE_CHECKING

from texlate.server.explore.memory import Reaction

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence

    from texlate.server.explore.corpus import Corpus
    from texlate.server.schemas.explore import PaperCard, Reason


def dressed(
    corpus: Corpus, card: PaperCard, reasons: Sequence[Reason] = (), match: float = 0
) -> PaperCard:
    """带上用户状态的一份名片，不改动传入的那份。"""
    paper = corpus.papers.get(card.key)
    mark = corpus.taste.papers.get(card.key) or Reaction(card=card)
    return card.model_copy(
        update={
            "saved": bool(mark.saved_at),
            "seen": paper.read if paper else bool(mark.opened_at),
            "reasons": list(reasons),
            "match": round(match, 3),
        }
    )


def library_cards(corpus: Corpus, keys: Iterable[str]) -> dict[str, PaperCard]:
    """几篇库内论文的名片，键为论文键。"""
    return {key: dressed(corpus, corpus.papers[key].card) for key in keys}


__all__ = ["dressed", "library_cards"]
