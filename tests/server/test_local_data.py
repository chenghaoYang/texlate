"""本机数据：术语表文件、占用空间，以及在访达里显示论文的文件。"""

from __future__ import annotations

import os
import sys
from http import HTTPStatus
from typing import TYPE_CHECKING

import pytest
from conftest import force_status, mk_task_row, reg_artifact, store_call

from texlate.llm.terms.glossary import load_yaml
from texlate.server import finder

if TYPE_CHECKING:
    from pathlib import Path

    from starlette.testclient import TestClient


def _data(client: TestClient) -> Path:
    return client.app.state.data_dir


def _term(source: str, target: str = "") -> dict[str, str]:
    return {"source": source, "target": target}


class TestGlossary:
    def test_empty_before_anything_is_written(self, client: TestClient) -> None:
        assert client.get("/api/glossary").json() == {"terms": []}

    def test_saved_terms_reach_the_file_the_translator_reads(
        self, client: TestClient
    ) -> None:
        """译法留空表示保留原文，读回仍是空；同一个词写两次，以后写的为准。"""
        saved = client.put(
            "/api/glossary",
            json={
                "terms": [
                    _term(" agent ", "智能体"),
                    _term("BERT"),
                    _term("rollout", "展开"),
                    _term("rollout", "推演"),
                ]
            },
        )
        terms = [_term("agent", "智能体"), _term("BERT"), _term("rollout", "推演")]
        assert saved.json() == {"terms": terms}
        assert client.get("/api/glossary").json() == {"terms": terms}
        assert load_yaml(_data(client) / "glossary.yaml") == {
            "agent": "智能体",
            "BERT": "BERT",
            "rollout": "推演",
        }

    def test_blank_word_is_refused(self, client: TestClient) -> None:
        r = client.put("/api/glossary", json={"terms": [_term("  ", "空")]})
        assert r.status_code >= HTTPStatus.BAD_REQUEST
        assert not (_data(client) / "glossary.yaml").exists()

    def test_unreadable_file_is_reported_and_never_overwritten(
        self, client: TestClient
    ) -> None:
        path = _data(client) / "glossary.yaml"
        path.write_text('agent: 智能体\nmodel: "没有收尾\n', encoding="utf-8")
        before = path.read_bytes()
        read = client.get("/api/glossary")
        assert read.status_code == HTTPStatus.CONFLICT
        assert "glossary.yaml" in read.json()["detail"]
        write = client.put("/api/glossary", json={"terms": [_term("agent", "代理")]})
        assert write.status_code == HTTPStatus.CONFLICT
        assert path.read_bytes() == before


class TestStorage:
    @pytest.fixture
    def papers(self, client: TestClient) -> tuple[str, str]:
        """两篇论文，一篇在最近删除；库里那篇与源文件共用一张插图。"""
        data = _data(client)
        ids = []
        for size in (300, 50):
            tid = str(store_call(client, mk_task_row, client.app.state.store)["id"])
            force_status(client, tid, "done")
            folder = data / "tasks" / tid
            folder.mkdir(parents=True, exist_ok=True)
            (folder / "zh.pdf").write_bytes(b"x" * size)
            ids.append(tid)
        source = data / "src-cache" / "2401.00022v1"
        source.mkdir(parents=True)
        (source / "raw.tar.gz").write_bytes(b"x" * 1000)
        (source / "figure.pdf").write_bytes(b"x" * 7)
        os.link(source / "figure.pdf", data / "tasks" / ids[0] / "figure.pdf")
        (data / "src-cache" / "ratelimit.json").write_text("{}", encoding="utf-8")
        client.post("/api/tasks/trash", json={"task_ids": [ids[1]], "trashed": True})
        return ids[0], ids[1]

    def test_shared_figures_count_once_and_belong_to_the_paper(
        self, client: TestClient, papers: tuple[str, str]
    ) -> None:
        del papers
        usage = client.get("/api/storage").json()
        assert (usage["papers"], usage["trash"]) == (307, 50)
        assert usage["downloads"] == 1000  # noqa: PLR2004 -- 清掉后真正腾出的字节
        assert usage["other"] > 0

    def test_clearing_downloads_keeps_papers_and_the_rate_limit_record(
        self, client: TestClient, papers: tuple[str, str]
    ) -> None:
        data = _data(client)
        usage = client.delete("/api/storage/downloads").json()
        assert usage["downloads"] == 0
        assert usage["papers"] == 307  # noqa: PLR2004
        assert (data / "tasks" / papers[0] / "figure.pdf").stat().st_size == 7  # noqa: PLR2004
        assert [p.name for p in (data / "src-cache").iterdir()] == ["ratelimit.json"]

    def test_downloads_stay_while_a_paper_is_being_translated(
        self,
        client: TestClient,
        papers: tuple[str, str],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        monkeypatch.setattr(
            client.app.state.runner, "inflight_task_ids", lambda: {papers[0]}
        )
        r = client.delete("/api/storage/downloads")
        assert r.status_code == HTTPStatus.CONFLICT
        assert client.get("/api/storage").json()["downloads"] == 1000  # noqa: PLR2004


class TestReveal:
    @pytest.fixture
    def shown(self, monkeypatch: pytest.MonkeyPatch) -> list[list[str]]:
        """当作在 Mac 上，记下要运行的命令；不会真的打开访达。"""
        commands: list[list[str]] = []

        async def run(command: list[str]) -> bytes:
            commands.append(command)
            return b""

        monkeypatch.setattr(sys, "platform", "darwin")
        monkeypatch.setattr(finder, "run_quietly", run)
        return commands

    @pytest.fixture
    def paper(self, client: TestClient) -> str:
        return str(store_call(client, mk_task_row, client.app.state.store)["id"])

    def test_selects_the_original_until_there_is_a_translation(
        self, client: TestClient, shown: list[list[str]], paper: str
    ) -> None:
        folder = _data(client) / "tasks" / paper
        for kind, name in (("src_tar", "src.tar"), ("zh_pdf", "builds/rev-1/zh.pdf")):
            reg_artifact(client, paper, kind, name)
            assert client.post(f"/api/task/{paper}/reveal").json() == {"ok": True}
            path = str((folder / name).resolve())
            assert shown[-1] == ["/usr/bin/open", "-R", path]

    def test_says_so_when_there_is_no_file(
        self, client: TestClient, shown: list[list[str]], paper: str
    ) -> None:
        reg_artifact(client, paper, "zh_pdf", "zh.pdf")
        (_data(client) / "tasks" / paper / "zh.pdf").unlink()
        r = client.post(f"/api/task/{paper}/reveal")
        assert r.status_code == HTTPStatus.NOT_FOUND
        assert shown == []

    def test_only_offered_where_there_is_a_finder(
        self,
        client: TestClient,
        shown: list[list[str]],
        paper: str,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        reg_artifact(client, paper, "zh_pdf", "zh.pdf")
        assert client.get("/api/health").json()["finder"] is True
        monkeypatch.setattr(sys, "platform", "linux")
        assert client.get("/api/health").json()["finder"] is False
        r = client.post(f"/api/task/{paper}/reveal")
        assert r.status_code == HTTPStatus.SERVICE_UNAVAILABLE
        assert shown == []


def test_hosted_service_keeps_local_data_private(server_client: TestClient) -> None:
    key = {"X-Texlate-Key": "k"}
    for method, path in [
        ("GET", "/api/glossary"),
        ("PUT", "/api/glossary"),
        ("GET", "/api/storage"),
        ("DELETE", "/api/storage/downloads"),
        ("POST", "/api/task/t_0000000000000000/reveal"),
    ]:
        r = server_client.request(method, path, headers=key, json={"terms": []})
        assert r.status_code == HTTPStatus.FORBIDDEN, path
