"""论文库语料：参考文献解析、共同引用、内容相似与引文核对。"""

from __future__ import annotations

import io
import json
import os
import tarfile
from functools import partial
from itertools import combinations
from types import SimpleNamespace
from typing import TYPE_CHECKING, cast

import pytest
from _locked import lock
from conftest import force_status, mk_task_row, store_call
from explore_library import library, paper, reference

from texlate.core.fs import UnreadableError
from texlate.server.evidence import Pages
from texlate.server.explore.corpus import (
    Corpus,
    CorpusLoader,
    LibraryPaper,
    published_of,
)
from texlate.server.explore.references import Reference, count_mentions, read_references
from texlate.server.explore.storage import ExploreStore
from texlate.server.explore.text import Space, cosine, shared_terms, tokens
from texlate.server.library_entry import EntryLoader
from texlate.server.schemas.blocks import Cite, ProseBlock, StatsBlock, iter_cites
from texlate.server.schemas.explore import PaperCard, SavedPapers

if TYPE_CHECKING:
    from pathlib import Path

    from starlette.testclient import TestClient

    from texlate.server.routers.deps import AppDeps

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


@pytest.mark.parametrize(
    ("written", "title"),
    [
        (
            "Aide: Ai-driven exploration in the space of code",
            "Aide: AI-driven exploration in the space of code",
        ),
        (
            "Zebra-cot: a dataset for llms on 3d puzzles",
            "Zebra-CoT: a dataset for LLMs on 3D puzzles",
        ),
        (
            "Coupled learning for language models, 2026",
            "Coupled learning for language models",
        ),
        (
            "Does it really help reasoning? In The Annual Conference on Everything, 2025",
            "Does it really help reasoning?",
        ),
        ("Plan ahead with a tail wind", "Plan ahead with a tail wind"),
    ],
)
def test_titles_get_back_what_the_bibliography_changed(
    tmp_path: Path, written: str, title: str
) -> None:
    bib = f"@article{{a,\n title={{{written}}},\n year={{2025}}}}"
    (ref,) = read_references(_tar(tmp_path / "a.tar", main__bib=bib))
    assert ref.title == title


def test_organisation_authors_do_not_hide_the_title(tmp_path: Path) -> None:
    items = (
        r"\bibitem{r1} DeepSeek-AI. \newblock DeepSeek-R1: Incentivizing Reasoning."
        r" \newblock arXiv:2501.12948, 2025."
        r"\bibitem{v} W. Brown. \newblock Verifiers for LLM Environments."
        r" https://github.com/example/verifiers, 2025."
    )
    refs = read_references(_tar(tmp_path / "a.tar", main__bbl=items))
    assert [ref.title for ref in refs] == [
        "DeepSeek-R1: Incentivizing Reasoning",
        "Verifiers for LLM Environments",
    ]


def test_only_references_cited_in_the_text_count(tmp_path: Path) -> None:
    dual = tmp_path / "dual.json"
    marks = {
        "[[CITE_1]]": r"\citep[see][]{wei2022cot, snell}",
        "[[CITE_2]]": r"\citet{Wei2022CoT}",
        "[[CMD_3]]": r"\nocite{template}",
    }
    dual.write_text(json.dumps({"chunks": [{"en": "", "ph": marks}]}), encoding="utf-8")
    source = _tar(tmp_path / "a.tar", main__bib=_BIB)
    cited = read_references(source, count_mentions(dual))
    assert [(ref.arxiv_id, ref.mentions) for ref in cited] == [
        ("2201.11903", 2),
        ("", 1),
    ]
    # 键名读不出来时宁可全部保留，但不声称提到过几次
    unknown = read_references(source, count_mentions(tmp_path / "missing.json"))
    assert [ref.mentions for ref in unknown] == [0, 0, 0]
    # 一时读不出来的不能记成一次也没提到
    lock(dual)
    with pytest.raises(UnreadableError):
        count_mentions(dual)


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


def test_emphasis_compares_mentions_within_one_paper() -> None:
    """正文提得越多越看重；每篇各用各的引用键，同一篇列了两次的合并计数。"""
    rows = (
        Reference("arxiv:2201.11903", "Chain of Thought", "2201.11903", mentions=6),
        Reference("title:chainofthought", "Chain of Thought", cite_keys=("cot2",)),
        Reference("title:other", "Another Reference", mentions=1),
    )
    papers = {
        key: LibraryPaper(
            key=key,
            row={},
            card=PaperCard(key=key, title=key),
            keywords=[],
            abstract_original="",
            references=refs,
        )
        for key, refs in {"task:a": rows, "task:b": rows[1:]}.items()
    }
    corpus = Corpus(papers, {})
    chain = "arxiv:2201.11903"
    assert corpus.emphasis("task:a", chain) == 1
    assert 0 < corpus.emphasis("task:a", "title:other") < 1
    assert corpus.emphasis("task:a", "title:missing") == 0
    assert corpus.references_of("task:a")[chain].cite_keys == ("cot2",)
    # 只写了标题的那一篇也认得出是同一条文献
    assert corpus.references_of("task:b")[chain].arxiv_id == ""


def test_cocited_paper_takes_the_best_written_title() -> None:
    written = ("arXiv:2501.12948, 2025", "deepseek-r1: incentivizing reasoning")
    written += ("DeepSeek-R1: Incentivizing Reasoning",)
    papers = [
        paper(str(i), f"Paper {i}", refs=(reference(title, "2501.12948"),))
        for i, title in enumerate(written)
    ]
    ((ref, citing),) = library(*papers, groups={}).cocited()
    assert (ref.title, len(citing)) == (written[-1], 3)


def _published(client: TestClient, title: str, aid: str) -> str:
    store = client.app.state.store
    row = store_call(client, partial(mk_task_row, store, title=title, arxiv_id=aid))
    store_call(client, partial(store.tasks.update_fields, row["id"], published_rev=1))
    force_status(client, row["id"], "done")
    return row["id"]


def _loader(client: TestClient) -> CorpusLoader:
    state = client.app.state
    deps = SimpleNamespace(
        root=state.data_dir,
        store=state.store,
        settings_store=state.settings_store,
        task_dir=lambda tid: state.data_dir / "tasks" / tid,
    )
    deps.entries = EntryLoader(cast("AppDeps", deps))
    return CorpusLoader(cast("AppDeps", deps))


def test_loader_follows_reading_marks_groups_and_new_papers(client: TestClient) -> None:
    library = client.app.state.store.library
    old = _published(client, "Sparse Attention Kernels", "2412.00001")
    new = _published(client, "Sparse Attention Kernels", "2412.00001")
    gid = store_call(client, partial(library.create, "local", "注意力", ["2412.00001"]))
    loader = _loader(client)

    def load() -> Corpus:
        return client.portal.call(loader.load, "local")

    corpus = load()
    (paper,) = corpus.papers.values()
    assert (paper.card.task_id, paper.group_id, paper.read) == (new, gid, False)
    assert corpus.hues == store_call(client, library.group_hues, "local")

    # 旧译本读过也算读过；用户标为未读之后，再打开才重新算
    record = client.app.state.data_dir / "tasks" / old / "reading.json"
    record.parent.mkdir(parents=True, exist_ok=True)
    record.write_text("{}", encoding="utf-8")
    assert next(iter(load().papers.values())).opened == record.stat().st_mtime
    store_call(
        client, partial(library.mark_read, "local", ["2412.00001"], finished=False)
    )
    assert not next(iter(load().papers.values())).read
    os.utime(record, (record.stat().st_mtime + 60,) * 2)
    assert next(iter(load().papers.values())).read

    assert load().space is corpus.space
    _published(client, "Video Token Compression", "2412.00002")
    assert load().space is not corpus.space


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


def test_two_papers_are_equally_close_whichever_comes_first() -> None:
    """星图按两两接近程度摆位置，次序不同会让同一个库画出两张图。"""
    refs = (reference("A Shared Classic Work", "2401.00001"),)
    corpus = library(
        paper("a", "Speculative Drafting", "spec", refs=refs),
        paper("b", "Sparse Attention", "attn", refs=refs),
        paper("c", "Bird Migration", "bird"),
        groups={},
    )
    there = [corpus.affinity(a, b) for a, b in combinations(corpus.papers, 2)]
    back = [corpus.affinity(b, a) for a, b in combinations(corpus.papers, 2)]
    assert there == back
    assert there[0] > max(there[1:])


def test_words_unknown_to_the_library_do_not_dilute_similarity() -> None:
    space = Space(
        {
            "a": [("Sparse attention kernels", 1.0)],
            "b": [("Sparse reward policies", 1.0)],
        }
    )
    known = space.embed([("Sparse attention", 1.0)])
    wordy = space.embed([("Sparse attention marmalade zeppelin quagmire", 1.0)])
    assert wordy == known
    assert "attention" not in space.shared("a")
    assert "sparse" in space.shared("a")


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
    assert pages.locate("improves by 12%", 9) == 1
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


def test_mentioning_everything_once_singles_nothing_out() -> None:
    refs = (reference("One of Many"), reference("Another of Many"))
    corpus = library(paper("a", "A Short Paper", "spec", refs=refs), groups={})
    assert corpus.emphasis("task:a", refs[0].key) < 0.5  # noqa: PLR2004 -- 不到一半
