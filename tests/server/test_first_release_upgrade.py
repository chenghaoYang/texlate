"""从 v0.1.1 直接升级：旧论文照样能列出、打开、标记和继续改，升级到一半断电也不坏库。"""

from __future__ import annotations

import shutil
import sqlite3
import subprocess
import sys
import threading
import time
from http import HTTPStatus
from pathlib import Path
from runpy import run_path
from typing import TYPE_CHECKING

import pytest
from conftest import MINI_TEX, live_app, make_app, wait_terminal
from first_release_kit import (
    FILES,
    HALF_UPGRADED,
    PARTLY,
    READ,
    STOPPED,
    V011,
    WEB,
    WORD,
    content,
    write_database,
    write_library,
)

from texlate.llm.mock import MockTranslator
from texlate.server.store import OlderDatabaseError, Store

if TYPE_CHECKING:
    from collections.abc import Iterator

_SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "recover_revisions.py"


@pytest.fixture(params=["untouched", "half upgraded"])
def old_database(request: pytest.FixtureRequest, tmp_path: Path) -> Path:
    path = tmp_path / "texlate.db"
    write_database(path)
    if request.param == "half upgraded":
        raw = sqlite3.connect(path)
        raw.executescript(HALF_UPGRADED)
        raw.close()
    return path


@pytest.fixture
def store(old_database: Path) -> Iterator[Store]:
    opened = Store(old_database)
    opened.open()
    yield opened
    opened.close()


def test_old_papers_are_listed_with_their_drafts(store: Store) -> None:
    rows, total = store.tasks.list_tasks_page("local")
    assert (total, [row["id"] for row in rows]) == (
        5,
        [WORD, STOPPED, WEB, PARTLY, READ],
    )
    listed = {
        row["id"]: (row["readable"], row["published_rev"], row["published_engine"])
        for row in rows
    }
    assert listed == {
        READ: (1, 1, None),
        PARTLY: (1, 1, "xelatex"),
        WEB: (1, 1, "html"),
        # 没有双语稿的不冒充译好了
        STOPPED: (0, 0, None),
        WORD: (0, 0, None),
    }
    revs = {kind: rec["rev"] for kind, rec in store.files.list_files(READ).items()}
    assert revs == {**dict.fromkeys(FILES[READ], 1), "src_tar": 0}
    assert store.files.list_files(STOPPED)["en_pdf"]["rev"] == 0
    mocked = [row["id"] for row in map(store.get, FILES) if row and row["is_mock"]]
    assert mocked == [PARTLY]


def test_old_papers_can_be_marked_grouped_and_reused(store: Store) -> None:
    store.highlights.change(READ, [{"id": "h1"}], [])
    assert store.highlights.of(READ) == [{"id": "h1"}]
    gid = store.library.create("local", "投机解码", ["arxiv:2211.17192"])
    assert store.library.choices("local") == {"arxiv:2211.17192": gid}
    store.tasks.set_trashed("local", [WORD], trashed=True)
    assert WORD not in {row["id"] for row in store.library.editions("local")}
    reused = store.tasks.find_reusable("ck1")
    assert reused is not None
    assert reused["id"] == READ
    assert store.kept.kept_list(READ) == {"wei2022": {"label": "[1]"}}
    usage = store.usage.usage_for(READ)
    assert usage is not None
    assert (usage["prompt_tokens"], usage["cached_tokens"]) == (600, 0)


def test_the_next_draft_of_an_old_paper_follows_the_first(store: Store) -> None:
    done = {"path": "builds/rev-2-x/dual.json", "bytes": 1, "sha256": "ab"}
    published = store.publish_revision(
        READ,
        2,
        "xelatex",
        {"dual_json": done},
        execution_no=1,
        retranslate=True,
    )
    assert published["dual_json"]["rev"] == 2  # noqa: PLR2004
    row = store.get(READ)
    assert row is not None
    assert (row["published_rev"], row["published_engine"]) == (2, "xelatex")
    assert "share_zip" not in store.files.list_files(READ)


def test_an_old_library_is_readable_in_the_app(
    tmp_path: Path, clean_env: pytest.MonkeyPatch
) -> None:
    from starlette.testclient import TestClient  # noqa: PLC0415

    del clean_env
    root = tmp_path / "data"
    root.mkdir()
    write_library(root)
    with TestClient(make_app(tmp_path)) as client:
        shelf = client.get("/api/library").json()
        assert shelf["papers"][READ]["pages"] == 9  # noqa: PLR2004
        # 清理中间文件后，产物和原稿都还在
        assert client.post("/api/tasks/slim").status_code == HTTPStatus.OK
        assert (root / "tasks" / READ / "library.json").is_file()
        for task in (READ, PARTLY, WEB):
            opened = client.get(f"/api/task/{task}/reader").json()
            dual = client.get(opened["dual_url"])
            assert dual.json()["chunks"][0]["zh"] == "一。二。"
            assert (root / "tasks" / task / "base" / "main.tex").is_file()
        pdf = client.get(f"/api/files/{READ}/zh.pdf")
        assert pdf.content == content("zh_pdf")
        # 旧稿没有修订记录：可以读，不能在上面改
        again = client.post(f"/api/task/{READ}/chunk/0/retranslate")
        assert again.status_code == HTTPStatus.CONFLICT
        assert again.json()["code"] == "revision_unavailable"


def test_an_unfinished_paper_that_asked_for_tectonic_can_still_be_retried(
    tmp_path: Path, clean_env: pytest.MonkeyPatch
) -> None:
    from starlette.testclient import TestClient  # noqa: PLC0415

    del clean_env
    root = tmp_path / "data"
    root.mkdir()
    write_library(root)
    raw = sqlite3.connect(root / "texlate.db")
    with raw:
        raw.execute(
            "UPDATE tasks SET kind = 'upload_tex', status = 'fault',"
            ' options_json = \'{"engine": "tectonic"}\' WHERE id = ?',
            (STOPPED,),
        )
    raw.close()
    upload = root / "tasks" / STOPPED / "upload"
    upload.mkdir()
    (upload / "main.tex").write_text(MINI_TEX, encoding="utf-8")
    with TestClient(live_app(tmp_path, lambda _: MockTranslator())) as client:
        again = client.post(f"/api/task/{STOPPED}/retry", json={})
        assert again.status_code == HTTPStatus.ACCEPTED
        ended = wait_terminal(client, STOPPED)
        assert ended["status"] in ("done", "partial"), ended["error"]
        assert ended["published_rev"] == 1


def test_recovery_tool_reads_an_upgraded_library(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    write_library(tmp_path)
    monkeypatch.setattr(sys, "argv", [str(_SCRIPT), str(tmp_path)])
    recover = run_path(str(_SCRIPT))["main"]
    before = (tmp_path / "texlate.db").read_bytes()
    with pytest.raises(SystemExit):
        recover()
    assert "先启动一次新版服务" in capsys.readouterr().err
    assert (tmp_path / "texlate.db").read_bytes() == before
    store = Store(tmp_path / "texlate.db")
    store.open()
    store.close()
    recover()
    assert capsys.readouterr().out.splitlines() == [
        f"{READ} missing-prefix",
        f"{PARTLY} missing-prefix",
    ]


def test_papers_translated_after_going_back_to_the_old_program_are_numbered_too(
    old_database: Path,
) -> None:
    store = Store(old_database)
    store.open()
    store.close()
    raw = sqlite3.connect(old_database)
    with raw:
        raw.execute("UPDATE tasks SET status = 'done' WHERE id = ?", (STOPPED,))
        raw.executemany(
            "INSERT INTO files (task_id, kind, path, created_at) VALUES (?,?,?,9.0)",
            [(STOPPED, "dual_json", "dual.json"), (STOPPED, "zh_pdf", "zh.pdf")],
        )
    raw.close()
    store.open()
    try:
        row = store.get(STOPPED)
        assert row is not None
        assert row["published_rev"] == 1
        assert store.files.list_files(STOPPED)["zh_pdf"]["rev"] == 1
    finally:
        store.close()


def _dump(path: Path) -> list[str]:
    raw = sqlite3.connect(path)
    try:
        version = raw.execute("PRAGMA user_version").fetchone()[0]
        return [str(version), *raw.iterdump()]
    finally:
        raw.close()


def _on_disk(path: Path) -> list[Path]:
    """库文件和它的 WAL；进程被杀时留在磁盘上的就是这些。"""
    return [each for each in (path, Path(f"{path}-wal")) if each.exists()]


def test_a_kill_at_any_point_of_the_upgrade_leaves_a_library_that_still_upgrades(
    old_database: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    crashes: list[Path] = []

    def snapshot(_statement: str) -> None:
        kept = tmp_path / f"crash{len(crashes)}"
        kept.mkdir()
        for each in _on_disk(old_database):
            shutil.copy(each, kept)
        crashes.append(kept / old_database.name)

    connect = sqlite3.connect

    def watched(*args: object, **kwargs: object) -> sqlite3.Connection:
        conn = connect(*args, **kwargs)  # type: ignore[call-overload]
        if args[0] == str(old_database):
            # 缓存装不下时改动会提前写进 WAL，断电后留下没有提交的半截
            conn.execute("PRAGMA cache_size = 1")
            conn.set_trace_callback(snapshot)
        return conn

    before = _dump(old_database)
    monkeypatch.setattr(sqlite3, "connect", watched)
    store = Store(old_database)
    store.open()
    store.close()
    monkeypatch.setattr(sqlite3, "connect", connect)
    after = _dump(old_database)
    assert after != before

    halfway = [path for path in crashes if _dump(path) == before]
    assert len(halfway) > 20  # noqa: PLR2004 -- 每条语句之后都停一次
    for path in crashes:
        assert _dump(path) in (before, after)
        again = Store(path)
        again.open()
        again.close()
        assert _dump(path) == after


def _elsewhere(path: Path, change: str) -> threading.Thread:
    """另一个连接占着写锁改库，半秒后才提交；返回时锁已经拿到。"""
    held = threading.Event()

    def work() -> None:
        other = sqlite3.connect(path, isolation_level=None)
        try:
            other.execute("BEGIN IMMEDIATE")
            other.execute(change)
            held.set()
            time.sleep(0.5)
            other.execute("COMMIT")
        finally:
            other.close()

    thread = threading.Thread(target=work)
    thread.start()
    assert held.wait(10)
    return thread


def test_opening_a_new_file_waits_for_another_process(tmp_path: Path) -> None:
    path = tmp_path / "texlate.db"
    other = _elsewhere(path, "CREATE TABLE others (id)")
    store = Store(path)
    try:
        store.open()
        assert store.conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        assert store.files.list_files(READ) == {}
    finally:
        other.join()
        store.close()


def test_a_column_another_process_just_added_is_not_added_again(tmp_path: Path) -> None:
    store = Store(tmp_path / "texlate.db")
    store.open()
    store.conn.execute("ALTER TABLE chunks DROP COLUMN sent_groups")
    store.close()
    other = _elsewhere(store.path, "ALTER TABLE chunks ADD COLUMN sent_groups TEXT")
    try:
        store.open()
        assert store.all_chunks(READ) == []
    finally:
        other.join()
        store.close()


#: 从标准输入逐行读路径，打开再关上，答一行结果
_OPENER = """
import sys
from pathlib import Path
from texlate.server.store import Store
print("ready", flush=True)
for line in sys.stdin:
    store = Store(Path(line.strip()))
    try:
        store.open()
        store.close()
        print("ok", flush=True)
    except Exception as exc:
        print(repr(exc), flush=True)
"""


@pytest.mark.parametrize("old", [False, True], ids=["new file", "old library"])
def test_several_processes_open_the_same_file_at_once(
    tmp_path: Path, *, old: bool
) -> None:
    openers = [
        subprocess.Popen(  # noqa: S603 -- 固定的本机解释器与脚本
            [sys.executable, "-c", _OPENER],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        )
        for _ in range(4)
    ]
    limit = threading.Timer(60, lambda: [each.kill() for each in openers])
    limit.start()
    try:
        answers = {each.stdout.readline() for each in openers if each.stdout}
        assert answers == {"ready\n"}
        for at in range(15):
            path = tmp_path / f"{at}.db"
            if old:
                write_database(path)
            for each in openers:
                assert each.stdin is not None
                each.stdin.write(f"{path}\n")
                each.stdin.flush()
            answers = {each.stdout.readline() for each in openers if each.stdout}
            assert answers == {"ok\n"}
    finally:
        limit.cancel()
        for each in openers:
            each.kill()
            each.communicate()


def test_a_database_older_than_the_first_release_is_refused_untouched(
    tmp_path: Path,
) -> None:
    path = tmp_path / "texlate.db"
    raw = sqlite3.connect(path)
    earlier = V011[: V011.index("CREATE INDEX IF NOT EXISTS idx_tasks_idem")]
    raw.executescript(earlier.replace("  idempotency_key TEXT,\n", ""))
    raw.close()
    before = path.read_bytes()
    with pytest.raises(OlderDatabaseError, match=r"tasks 表没有 idempotency_key"):
        Store(path).open()
    assert path.read_bytes() == before
    assert [each.name for each in tmp_path.iterdir()] == ["texlate.db"]
