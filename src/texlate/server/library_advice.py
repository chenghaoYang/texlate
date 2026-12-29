"""还没归类的论文该进哪个分组。

全应用只有这一种归法：论文库照它给出建议，画像、星图、今日和提问照它把论文算进那个方向。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from texlate.server.library_index import paper_key, suggest
from texlate.server.paper_insight import Edition, model_index
from texlate.server.schemas.library import LibraryPaper

if TYPE_CHECKING:
    from collections.abc import Callable, Mapping
    from pathlib import Path

    from texlate.server.library_entry import Entry
    from texlate.server.schemas.library import LibrarySuggestion


def indexed(row: dict[str, Any], entry: Entry | None, edition: Edition) -> LibraryPaper:
    """一篇的目录、概述与关键词，有模型提炼的就用上；还没整理的只有空壳。"""
    paper = entry.paper.model_copy() if entry else LibraryPaper()
    paper.summary, words = model_index(row, edition)
    paper.enriched = bool(paper.summary)
    paper.keywords = list(dict.fromkeys([*words, *paper.keywords]))
    return paper


def advise(
    papers: dict[str, LibraryPaper],
    rows: Mapping[str, dict[str, Any]],
    groups: dict[str, str],
    choices: dict[str, str | None],
) -> None:
    """给还没归类的论文写上建议；``papers`` 与 ``rows`` 都以任务为键。"""
    keys = {tid: paper_key(rows[tid]) for tid in papers}
    titles = {tid: rows[tid]["title"] or rows[tid]["source_name"] for tid in papers}
    suggest(papers, keys, groups, choices, titles)


def advice(
    rows: Mapping[str, dict[str, Any]],
    entries: Mapping[str, Entry],
    folder: Callable[[str], Path],
    groups: dict[str, str],
    choices: dict[str, str | None],
) -> dict[str, LibrarySuggestion]:
    """只取建议，以任务为键。都归好了类就不必算；几百篇约需一百毫秒。"""
    if all(paper_key(row) in choices for row in rows.values()):
        return {}
    papers = {
        tid: indexed(row, entries.get(tid), Edition.of(folder(tid), row))
        for tid, row in rows.items()
    }
    advise(papers, rows, groups, choices)
    return {tid: p.suggestion for tid, p in papers.items() if p.suggestion}


__all__ = ["advice", "advise", "indexed"]
