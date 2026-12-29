"""由分组得到研究方向。"""

from __future__ import annotations

from texlate.server.explore.corpus import Corpus, LibraryPaper
from texlate.server.explore.profile import themes_of
from texlate.server.schemas.explore import PaperCard


def _paper(key: str, title: str, group: str | None) -> LibraryPaper:
    return LibraryPaper(
        key=key,
        row={},
        card=PaperCard(key=key, title=title),
        keywords=[],
        abstract_original="",
        group_id=group,
    )


def test_each_group_becomes_a_theme_with_its_own_colour() -> None:
    papers = [
        _paper("task:a", "Sparse attention kernels", "g1"),
        _paper("task:b", "Sparse attention routing", "g1"),
        _paper("task:c", "Video diffusion pretraining", "g2"),
        _paper("task:d", "Unsorted paper about birds", None),
    ]
    corpus = Corpus({p.key: p for p in papers}, {"g1": "注意力", "g2": "视频"})
    first, second = themes_of(corpus)
    assert (first.name, first.papers) == ("注意力", ["task:a", "task:b"])
    assert "sparse attention" in first.keywords
    assert first.hue != second.hue
    assert "task:d" not in first.papers + second.papers
