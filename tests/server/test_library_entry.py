"""解析好的论文库条目存在译稿旁：重启后直接读取，内容过时才重新解析。"""

from __future__ import annotations

import io
import json
import tarfile
from functools import partial
from http import HTTPStatus
from types import SimpleNamespace
from typing import TYPE_CHECKING, cast
from unittest.mock import Mock

import pytest
from _locked import lock, unlock
from conftest import force_status, mk_chunk_row, mk_task_row, reg_artifact, store_call
from library_kit import published_pdf, read_library

from texlate.server import library_entry, library_index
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


@pytest.mark.parametrize(
    "broken", ["", "[]", '{"seqpos": []}', '{"seqpos": {"1": [6]}}']
)
def test_a_broken_alignment_file_only_costs_the_section_places(
    client: TestClient, paper: str, broken: str
) -> None:
    (_folder(client, paper) / "seqpos.json").write_text(broken, "utf-8")
    entry = _load(client, _loader(client))
    assert [section.title for section in entry.paper.sections] == ["Method"]
    assert entry.outline.pages == {"translated": 10}
    assert not entry.outline.marks.get("translated")


@pytest.mark.parametrize(
    "body",
    [
        pytest.param(f"\\setcounter{{equation}}{{{'9' * 5000}}}", id="超长数字"),
        pytest.param("\\begin{center}" * 1200 + "\\end{center}" * 1200, id="嵌套过深"),
    ],
)
def test_a_paper_that_cannot_be_read_keeps_its_title_and_spares_the_others(
    client: TestClient, paper: str, body: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    store = client.app.state.store
    make = partial(mk_task_row, store, title="Unreadable", arxiv_id="2412.00010")
    bad = store_call(client, make)["id"]
    publish = partial(store.tasks.update_fields, bad, published_rev=1)
    store_call(client, partial(publish, main_tex="main.tex"))
    force_status(client, bad, "done")
    base = _folder(client, bad).parent / "base"
    base.mkdir(parents=True)
    (base / "main.tex").write_text(
        f"\\documentclass{{article}}\\begin{{document}}{body}\\end{{document}}", "utf-8"
    )
    build = Mock(side_effect=library_entry.build_paper)
    monkeypatch.setattr(library_entry, "build_paper", build)

    for _ in range(2):
        papers = read_library(client)["papers"]
        assert set(papers) == {paper, bad}
        assert [section["title"] for section in papers[paper]["sections"]] == ["Method"]
        assert not papers[bad]["sections"]
    assert build.call_count == 2  # noqa: PLR2004 -- 每篇只试一次
    for url in ("/api/explore/atlas", "/api/explore/profile"):
        assert client.get(url).status_code == HTTPStatus.OK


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


@pytest.mark.parametrize(
    "unread", ["build/dual.json", "build/seqpos.json", "src.tar", "base/main.tex"]
)
def test_a_paper_with_a_file_that_cannot_be_read_right_now_is_not_settled(
    client: TestClient, paper: str, unread: str
) -> None:
    build = _folder(client, paper)
    spots = {"seqpos": {"1": {"t": {"page": 6}}}}
    (build / "seqpos.json").write_text(json.dumps(spots), "utf-8")
    loader = _loader(client)
    lock(build.parent / unread)
    entry = _load(client, loader)
    assert entry.title == "Learning to Read"
    assert not entry.paper.sections
    assert not (build / library_entry.FILE_NAME).exists()

    unlock(build.parent / unread)
    entry = _load(client, loader)
    assert [section.title for section in entry.paper.sections] == ["Method"]
    assert entry.outline.marks == {"translated": [(0.5, "Method")]}
    assert [(ref.arxiv_id, ref.mentions) for ref in entry.references] == [
        ("2005.14165", 1)
    ]
    assert (build / library_entry.FILE_NAME).is_file()


def test_an_upload_that_gave_no_text_is_read_again_after_a_restart(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    published_pdf(client)
    monkeypatch.setattr(library_index, "find_tool", lambda _: None)
    entry = _load(client, _loader(client))
    assert (entry.title, entry.paper.sections) == ("LUMEN", [])

    text = "LUMEN: Field Sensors\n1   Introduction\n2   Background\n"
    monkeypatch.setattr(library_index, "find_tool", lambda _: "pdftotext")
    monkeypatch.setattr(
        library_index, "run_process", lambda *_, **__: (0, text, 0.1, False)
    )
    entry = _load(client, _loader(client))
    titles = [section.title for section in entry.paper.sections]
    assert titles == ["1 Introduction", "2 Background"]


def test_unpublished_papers_have_no_entry(client: TestClient, paper: str) -> None:
    store = client.app.state.store
    store_call(client, partial(store.tasks.update_fields, paper, published_rev=0))
    rows = store_call(client, store.library.editions, "local")
    assert not client.portal.call(_loader(client).load, rows)
    assert not (_folder(client, paper) / library_entry.FILE_NAME).exists()


def test_parsing_stops_when_the_time_is_up_and_goes_on_next_time(
    client: TestClient, paper: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    build = Mock(side_effect=library_entry.build_paper)
    monkeypatch.setattr(library_entry, "build_paper", build)
    rows = store_call(client, client.app.state.store.library.editions, "local")
    # 三篇内容相同、编号不同，都读这一篇的译稿
    several = [rows[0] | {"id": tid, "path": None} for tid in ("one", "two", "three")]
    clock = iter(range(100))
    monkeypatch.setattr(library_entry.time, "monotonic", lambda: next(clock))
    loader = _loader(client)

    def load(within: float) -> list[str]:
        return list(client.portal.call(partial(loader.load, several, within=within)))

    assert load(0) == []
    assert load(2) == ["one"]
    assert load(2) == ["one", "two"]
    assert load(9) == ["one", "two", "three"]
    assert build.call_count == 3  # noqa: PLR2004
    assert paper not in load(9)
