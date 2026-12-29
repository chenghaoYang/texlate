"""论文库语料：参考文献解析、共同引用、内容相似与引文核对。"""

from __future__ import annotations

import io
import tarfile
from typing import TYPE_CHECKING

import pytest

from texlate.server.evidence import Pages
from texlate.server.explore.corpus import (
    Corpus,
    LibraryPaper,
    published_of,
    read_references,
)
from texlate.server.explore.storage import ExploreStore
from texlate.server.explore.text import Space, cosine, shared_terms, tokens
from texlate.server.schemas.blocks import Cite, ProseBlock, StatsBlock, iter_cites
from texlate.server.schemas.explore import PaperCard, SavedPapers

if TYPE_CHECKING:
    from pathlib import Path

_BIB = r"""
@article{wei2022cot,
  title = {{Chain-of-Thought} Prompting Elicits Reasoning in Large Language Models},
  author = {Wei, Jason and Wang, Xuezhi},
  journal = {arXiv preprint arXiv:2201.11903},
  year = {2022}
}
@inproceedings{snell,
  title = "Scaling {LLM} Test-Time Compute Optimally",
  author = "Charlie Snell and Jaehoon Lee",
  year = 2024
}
@inproceedings{template,
  title = {A Template Entry Nobody Cites Anywhere},
  year = {1999}
}
"""


def _tar(path: Path, **files: str) -> Path:
    with tarfile.open(path, "w") as tar:
        for name, text in files.items():
            data = text.encode()
            info = tarfile.TarInfo(name.replace("__", "."))
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    return path


def _paper(key: str, title: str, src: Path | None, abstract: str = "") -> LibraryPaper:
    return LibraryPaper(
        key=f"task:{key}",
        row={},
        card=PaperCard(key=f"task:{key}", task_id=key, title=title),
        keywords=[],
        abstract_original=abstract,
        references=read_references(src),
    )


def test_references_come_from_entries_the_paper_really_cites(tmp_path: Path) -> None:
    items = r"\bibitem{wei2022cot} Wei. \bibitem{snell} Snell. 2024."
    refs = read_references(_tar(tmp_path / "a.tar", main__bib=_BIB, main__bbl=items))
    assert [(r.key, r.year, r.authors) for r in refs] == [
        ("arxiv:2201.11903", 2022, "Wei"),
        ("title:scalingllmtesttimecomputeoptimally", 2024, "Charlie Snell"),
    ]


def test_a_reference_remembers_every_key_it_is_cited_by(tmp_path: Path) -> None:
    twice = _BIB + _BIB.replace("wei2022cot", "cot-again").replace("snell", "Snell24")
    refs = read_references(_tar(tmp_path / "a.tar", main__bib=twice))
    assert {r.key: r.cite_keys for r in refs[:2]} == {
        "arxiv:2201.11903": ("wei2022cot", "cot-again"),
        "title:scalingllmtesttimecomputeoptimally": ("snell", "Snell24"),
    }


def test_references_fall_back_to_typeset_entries(tmp_path: Path) -> None:
    items = (
        r"\bibitem{a} J. Kaplan and S. McCandlish. \newblock Scaling Laws for Neural"
        r" Language Models. \newblock arXiv:2001.08361, 2020."
    )
    (ref,) = read_references(_tar(tmp_path / "a.tar", main__bbl=items))
    assert (ref.title, ref.arxiv_id) == (
        "Scaling Laws for Neural Language Models",
        "2001.08361",
    )


def test_cocited_papers_merge_editions_and_skip_owned_ones(tmp_path: Path) -> None:
    with_id = _tar(tmp_path / "a.tar", main__bib=_BIB)
    without_id = _tar(
        tmp_path / "b.tar",
        main__bib=_BIB.replace("arXiv preprint arXiv:2201.11903", "NeurIPS"),
    )
    papers = {
        p.key: p
        for p in (
            _paper("a", "Reasoning agents", with_id),
            _paper("b", "Planning agents", without_id),
            _paper("c", "Scaling LLM test-time compute optimally", None),
        )
    }
    corpus = Corpus(papers, {})
    found = {ref.key: keys for ref, keys in corpus.cocited()}
    # 有无 arXiv 编号的同一篇合并计数；已在库中的 Snell 一文只算库内引用。
    assert found["arxiv:2201.11903"] == ["task:a", "task:b"]
    assert not any("testtimecompute" in key for key in found)
    assert corpus.citations_within() == [("task:a", "task:c"), ("task:b", "task:c")]
    strength, shared = corpus.coupling("task:a", "task:b")
    assert strength > 0
    assert "Chain-of-Thought" in " ".join(r.title for r in shared)


def test_similarity_follows_topic_and_names_shared_terms() -> None:
    space = Space(
        {
            "rl": [("Reward models for reinforcement learning of reasoning", 1.0)],
            "rl2": [("Reinforcement learning with verifiable reward signals", 1.0)],
            "video": [("Efficient video encoder with token compression", 1.0)],
        }
    )
    rl, rl2, video = (space.vectors[k] for k in ("rl", "rl2", "video"))
    assert cosine(rl, rl2) > cosine(rl, video)
    assert set(shared_terms(rl, rl2, 2)) <= {"reward", "reinforcement"}


def test_tokens_handle_plurals_pairs_and_chinese() -> None:
    assert tokens("sparse attention heads") == [
        "sparse",
        "attention",
        "sparse attention",
        "head",
        "attention head",
    ]
    assert tokens("推理轨迹") == ["推理", "理轨", "轨迹"]


@pytest.mark.parametrize(
    ("aid", "month"), [("2603.15970", "2026-03"), ("math/0601234", ""), ("", "")]
)
def test_month_is_read_from_new_style_ids(aid: str, month: str) -> None:
    assert published_of(aid) == month


def test_quotes_must_be_found_on_one_page() -> None:
    pages = Pages({1: "Accuracy im-\nproves by 12%", 2: "we train", 3: "we train"})
    assert pages.locate("improves by 12%", 1) is None
    assert pages.locate("proves  by 12%", 9) == 1
    exact = 3
    assert pages.locate("we train", exact) == exact
    assert pages.locate("we train", 1) is None
    assert pages.locate("  ", 1) is None


def test_every_cite_inside_a_block_is_collected() -> None:
    stats = StatsBlock.model_validate(
        {
            "type": "stats",
            "items": [{"value": "2×", "label": "提速", "cite": {"quote": "a"}}],
        }
    )
    prose = ProseBlock(type="prose", text="x", cites=[Cite(quote="b")])
    assert [c.quote for c in iter_cites([stats, prose])] == ["a", "b"]


def test_documents_survive_restart_and_reject_odd_names(tmp_path: Path) -> None:
    store = ExploreStore(tmp_path)
    card = PaperCard(key="arxiv:1", title="T")
    store.write("asks/one", SavedPapers(papers=[card]))
    assert ExploreStore(tmp_path).read(SavedPapers, "asks/one") == SavedPapers(
        papers=[card]
    )
    assert store.names("asks") == ["asks/one"]
    (tmp_path / "explore" / "asks" / "one.json").write_text("{", encoding="utf-8")
    assert store.read(SavedPapers, "asks/one") is None
    with pytest.raises(ValueError, match="非法文档名"):
        store.write("../escape", SavedPapers(papers=[]))
