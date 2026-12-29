"""提问建议：从论文库现在的样子里找值得问的，不依赖助手。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Final

from texlate.server.explore.profile import themes_of

if TYPE_CHECKING:
    from collections.abc import Collection

    from texlate.server.explore.corpus import Corpus

_MOST: Final = 6


def suggestions(corpus: Corpus, asked: Collection[str]) -> list[str]:
    """至多六条，问过的不再出现。"""
    found = [question for theme in themes_of(corpus) for question in theme.questions]
    return [text for text in dict.fromkeys(found) if text not in asked][:_MOST]


__all__ = ["suggestions"]
