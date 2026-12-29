"""解析好的论文库条目存在译稿旁：重启后直接读取，内容过时才重新解析。"""

from __future__ import annotations

import io
import json
import tarfile
from functools import partial
from types import SimpleNamespace
from typing import TYPE_CHECKING, cast
from unittest.mock import Mock

import pytest
from conftest import force_status, mk_chunk_row, mk_task_row, reg_artifact, store_call

from texlate.server import library_entry
from texlate.server.library_entry import Entry, EntryLoader

if TYPE_CHECKING:
    from pathlib import Path

    from starlette.testclient import TestClient

    from texlate.server.routers.deps import AppDeps

_BIB = """
@article{gpt,
  title = {Language Models are Few-Shot Learners},
  journal = {arXiv:2005.14165},
}
"""


@pytest.fixture
def paper(client: TestClient) -> str:
    """一篇已发布、有一节正文和一条参考文献的论文；对位缓存还没有生成。"""
    store = client.app.state.store
    make = partial(mk_task_row, store, title="Learning to Read", arxiv_id="2412.00009")
    task = store_call(client, make)["id"]
    title = mk_chunk_row(
        1, kind="section_title", src_file="main.tex", src_text="Method"
    )
    store_call(
        client,
        store.chunks.insert_chunks,
        task,
        [title | {"byte_start": 9, "byte_end": 15}],
    )
    base = _folder(client, task).parent / "base"
    base.mkdir(parents=True)
    (base / "main.tex").write_text("\\section{Method}\n", encoding="utf-8")
    source = io.BytesIO()
    with tarfile.open(fileobj=source, mode="w") as tar:
        info = tarfile.TarInfo("refs.bib")
        info.size = len(_BIB)
        tar.addfile(info, io.BytesIO(_BIB.encode()))
    reg_artifact(client, task, "src_tar", "src.tar", source.getvalue())
    chunks = [{"seq": 0, "en": "Learning", "zh": "学习", "ph": {"C": "\\cite{gpt}"}}]
    dual = {"documents": {"translated": {"pages": 10}}, "chunks": chunks}
    raw = json.dumps(dual).encode()
    reg_artifact(client, task, "dual_json", "build/dual.json", raw)
    store_call(client, partial(store.tasks.update_fields, task, published_rev=1))
    force_status(client, task, "done")
    return task


def _folder(client: TestClient, task: str) -> Path:
    return client.app.state.data_dir / "tasks" / task / "build"


def _loader(client: TestClient) -> EntryLoader:
    """刚启动的读取器，内存里什么都没有。"""
    state = client.app.state
    tasks = state.data_dir / "tasks"
    deps = SimpleNamespace(store=state.store, task_dir=lambda tid: tasks / tid)
    return EntryLoader(cast("AppDeps", deps))


def _load(client: TestClient, loader: EntryLoader) -> Entry:
    async def load() -> Entry:
        rows = client.app.state.store.library.editions("local")
        (entry,) = (await loader.load(rows)).values()
        return entry

    return client.portal.call(load)


def test_a_restart_reads_what_was_stored(
    client: TestClient, paper: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    first = _load(client, _loader(client))
    assert [section.title for section in first.paper.sections] == ["Method"]
    assert first.outline.pages == {"translated": 10}
    assert [(ref.arxiv_id, ref.mentions) for ref in first.references] == [
        ("2005.14165", 1)
    ]
    assert (_folder(client, paper) / library_entry.FILE_NAME).is_file()

    monkeypatch.setattr(library_entry, "build_paper", Mock(side_effect=AssertionError))
    assert _load(client, _loader(client)) == first


def test_stale_or_broken_entries_are_parsed_again(
    client: TestClient, paper: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    build = Mock(side_effect=library_entry.build_paper)
    monkeypatch.setattr(library_entry, "build_paper", build)
    loader = _loader(client)
    _load(client, loader)
    _load(client, loader)
    assert build.call_count == 1

    stored = _folder(client, paper) / library_entry.FILE_NAME
    stored.write_text('{"rules": "', encoding="utf-8")
    _load(client, _loader(client))
    assert build.call_count == 2  # noqa: PLR2004

    rename = partial(client.app.state.store.tasks.update_fields, paper, title="Reading")
    store_call(client, rename)
    assert _load(client, loader).title == "Reading"
    assert build.call_count == 3  # noqa: PLR2004

    monkeypatch.setattr(library_entry, "_RULES", "newer code")
    _load(client, _loader(client))
    assert build.call_count == 4  # noqa: PLR2004


def test_section_places_appear_once_the_alignment_is_ready(
    client: TestClient, paper: str
) -> None:
    loader = _loader(client)
    assert not _load(client, loader).outline.marks
    spots = {"seqpos": {"1": {"t": {"page": 6}}}}
    (_folder(client, paper) / "seqpos.json").write_text(json.dumps(spots), "utf-8")
    for fresh in (loader, _loader(client)):
        assert _load(client, fresh).outline.marks == {"translated": [(0.5, "Method")]}


def test_a_paper_whose_source_cannot_be_read_is_still_listed(
    client: TestClient, paper: str
) -> None:
    nested = r"\textbf{" * 400 + "words" + "}" * 400
    source = _folder(client, paper).parent / "base" / "main.tex"
    source.write_text(
        rf"\section{{Method}}\begin{{abstract}}{nested}\end{{abstract}}", "utf-8"
    )
    task = {"main_tex": "main.tex"}
    store_call(
        client, partial(client.app.state.store.tasks.update_fields, paper, **task)
    )
    entry = _load(client, _loader(client))
    assert [section.title for section in entry.paper.sections] == ["Method"]


def test_unpublished_papers_are_not_stored(client: TestClient, paper: str) -> None:
    fields = client.app.state.store.tasks.update_fields
    store_call(client, partial(fields, paper, published_rev=0))
    assert not _load(client, _loader(client)).paper.sections
    assert not (_folder(client, paper) / library_entry.FILE_NAME).exists()
