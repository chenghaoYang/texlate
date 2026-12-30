"""旧库升级：用当时真实的建表语句造库，打开后数据一件不少，结构与新库相同。

v0.1.1 不写版本号；版本 6 是分组与高亮出现之前的库，上游至今仍写这一版；版本 7 是探索版写的库。
"""

from __future__ import annotations

import sqlite3
from typing import TYPE_CHECKING

import pytest
from first_release_kit import TASKS, V011

from texlate.server.store import NewerDatabaseError, Store
from texlate.server.store.common import SCHEMA_VERSION

if TYPE_CHECKING:
    from pathlib import Path

_V6 = """
CREATE TABLE tasks (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'queued',
  stage         TEXT,
  progress      INTEGER NOT NULL DEFAULT 0,
  message       TEXT NOT NULL DEFAULT '',
  title         TEXT NOT NULL DEFAULT '',
  arxiv_id      TEXT,
  source_name   TEXT NOT NULL DEFAULT '',
  main_tex      TEXT NOT NULL DEFAULT '',
  target_lang   TEXT NOT NULL,
  model         TEXT NOT NULL,
  config_json   TEXT NOT NULL DEFAULT '{}',
  options_json  TEXT NOT NULL DEFAULT '{}',
  auth_source   TEXT NOT NULL DEFAULT 'none',
  tenant        TEXT NOT NULL DEFAULT 'local',
  cache_key     TEXT,
  idempotency_key TEXT,
  is_mock       INTEGER NOT NULL DEFAULT 0,
  total_chunks  INTEGER NOT NULL DEFAULT 0,
  done_chunks   INTEGER NOT NULL DEFAULT 0,
  cached_chunks INTEGER NOT NULL DEFAULT 0,
  failed_chunks INTEGER NOT NULL DEFAULT 0,
  tokens        INTEGER NOT NULL DEFAULT 0,
  error_json    TEXT,
  worker_id     TEXT,
  execution_no INTEGER NOT NULL DEFAULT 1,
  published_rev INTEGER NOT NULL DEFAULT 0,
  published_engine TEXT,
  published_input TEXT,
  published_options_json TEXT,
  created_at    REAL NOT NULL, updated_at REAL NOT NULL,
  started_at REAL, finished_at REAL
);
CREATE INDEX idx_tasks_status  ON tasks(status);
CREATE INDEX idx_tasks_tenant  ON tasks(tenant, created_at DESC);
CREATE UNIQUE INDEX uq_tasks_cachekey_active
  ON tasks(cache_key) WHERE status IN
  ('queued','fetching','parsing','translating','compiling','interrupted');
CREATE INDEX idx_tasks_cachekey
  ON tasks(cache_key) WHERE cache_key IS NOT NULL;
CREATE INDEX idx_tasks_idem
  ON tasks(tenant, idempotency_key, created_at DESC)
  WHERE idempotency_key IS NOT NULL;
CREATE TABLE chunks (
  task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  chunk_id   TEXT NOT NULL,
  src_file   TEXT NOT NULL,
  byte_start INTEGER NOT NULL, byte_end INTEGER NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'text',
  src_text   TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending',
  translation TEXT,
  error_code TEXT,
  attempts   INTEGER NOT NULL DEFAULT 0,
  warnings   TEXT,
  sent_groups TEXT,
  PRIMARY KEY (task_id, chunk_id),
  UNIQUE (task_id, seq)
);
CREATE INDEX idx_chunks_pending
  ON chunks(task_id, status) WHERE status='pending';
CREATE TABLE files (
  task_id  TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL,
  path     TEXT NOT NULL,
  bytes    INTEGER, sha256 TEXT,
  rev      INTEGER NOT NULL DEFAULT 0,
  created_at REAL NOT NULL,
  PRIMARY KEY (task_id, kind)
);
CREATE TABLE translation_cache (
  key        TEXT PRIMARY KEY,
  translation TEXT NOT NULL,
  model TEXT NOT NULL, target_lang TEXT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at REAL NOT NULL, last_hit_at REAL NOT NULL
);
CREATE INDEX idx_cache_last_hit ON translation_cache(last_hit_at);
CREATE TABLE task_events (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  seq     INTEGER NOT NULL,
  type    TEXT NOT NULL,
  data    TEXT NOT NULL,
  created_at REAL NOT NULL,
  PRIMARY KEY (task_id, seq)
);
CREATE INDEX idx_events_task_type_seq ON task_events (task_id, type, seq);
CREATE TABLE task_usage (
  task_id            TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  model              TEXT NOT NULL DEFAULT '',
  calls              INTEGER NOT NULL DEFAULT 0,
  prompt_tokens      INTEGER NOT NULL DEFAULT 0,
  completion_tokens  INTEGER NOT NULL DEFAULT 0,
  cached_tokens      INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens   INTEGER NOT NULL DEFAULT 0,
  truncated_calls    INTEGER NOT NULL DEFAULT 0,
  by_stage_json      TEXT NOT NULL DEFAULT '{}',
  latency_s          REAL NOT NULL DEFAULT 0,
  updated_at         REAL NOT NULL
);
CREATE TABLE kept_refs (
  task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  ref_key    TEXT NOT NULL,
  payload    TEXT NOT NULL CHECK (length(payload) <= 65536),
  created_at REAL NOT NULL,
  updated_at REAL NOT NULL,
  PRIMARY KEY (task_id, ref_key)
);
PRAGMA user_version = 6;
"""

_V6_ROWS = """
INSERT INTO tasks (id, kind, status, title, arxiv_id, target_lang, model,
  options_json, cache_key, tokens, published_rev, published_engine, published_input,
  main_tex, execution_no, created_at, updated_at, finished_at) VALUES
  ('t_00000000000000a1', 'arxiv', 'done', 'Speculative Decoding', '2211.17192',
   'zh-CN', 'm', '{"channel_id": "c1"}', 'ck_done', 900, 2, 'hjfy-pdflatex',
   'build/rev-2-hjfy-pdflatex-0a1b2c3d', 'main.tex', 3, 1.0, 5.0, 5.0),
  ('t_00000000000000a2', 'upload_tex', 'interrupted', 'draft.zip', NULL,
   'zh-CN', 'm', '{}', 'ck_half', 0, 0, NULL, NULL, '', 1, 2.0, 2.0, NULL);
INSERT INTO chunks (task_id, seq, chunk_id, src_file, byte_start, byte_end, kind,
  src_text, status, translation, sent_groups) VALUES
  ('t_00000000000000a1', 0, 'c0', 'main.tex', 0, 9, 'para', 'One. Two.', 'ok',
   '一。二。', '[[0,4,0,2],[5,9,2,4]]');
INSERT INTO files VALUES
  ('t_00000000000000a1', 'dual_json', 'build/rev-2/dual.json', 10, 'ab', 2, 5.0),
  ('t_00000000000000a1', 'zh_pdf', 'build/rev-2/zh.pdf', 10, 'cd', 2, 5.0);
INSERT INTO translation_cache VALUES ('k', '译文', 'm', 'zh-CN', 4, 1.0, 5.0);
INSERT INTO task_events VALUES
  ('t_00000000000000a1', 1, 'stage', '{"stage": "translating"}', 1.0),
  ('t_00000000000000a1', 2, 'round', '{}', 2.0),
  ('t_00000000000000a1', 3, 'done', '{"status": "done"}', 5.0);
INSERT INTO task_usage (task_id, model, calls, prompt_tokens, completion_tokens,
  cached_tokens, updated_at) VALUES ('t_00000000000000a1', 'm', 7, 600, 300, 150, 5.0);
INSERT INTO kept_refs VALUES
  ('t_00000000000000a1', 'wei2022', '{"label": "[1]"}', 3.0, 3.0);
"""

#: 探索版在版本 6 上加的列与表
_V7 = """
ALTER TABLE tasks ADD COLUMN trashed_at REAL;
CREATE TABLE highlights (
  task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  payload    TEXT NOT NULL CHECK (length(payload) <= 262144),
  created_at REAL NOT NULL,
  PRIMARY KEY (task_id, id)
);
CREATE TABLE paper_groups (
  id TEXT PRIMARY KEY,
  tenant TEXT NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE,
  hue INTEGER NOT NULL DEFAULT 255,
  position INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tenant, name)
);
CREATE TABLE paper_choices (
  tenant TEXT NOT NULL,
  paper_key TEXT NOT NULL,
  group_id TEXT REFERENCES paper_groups(id) ON DELETE SET NULL,
  PRIMARY KEY (tenant, paper_key)
);
CREATE TABLE paper_reads (
  tenant TEXT NOT NULL,
  paper_key TEXT NOT NULL,
  finished INTEGER NOT NULL,
  marked_at REAL NOT NULL,
  PRIMARY KEY (tenant, paper_key)
);
CREATE TABLE paper_insights (
  task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  rev INTEGER NOT NULL,
  summary TEXT NOT NULL,
  keywords TEXT NOT NULL,
  original TEXT NOT NULL DEFAULT ''
);
PRAGMA user_version = 7;
"""

_V7_ROWS = """
UPDATE tasks SET trashed_at = 6.0 WHERE id = 't_00000000000000a2';
INSERT INTO highlights VALUES
  ('t_00000000000000a1', 'h1', '{"id": "h1", "text": "先标的"}', 3.0),
  ('t_00000000000000a1', 'h2', '{"id": "h2", "text": "后标的"}', 4.0);
INSERT INTO paper_groups VALUES
  ('g1', 'local', '推理加速', 150, 1), ('g2', 'local', '待读', 20, 0);
INSERT INTO paper_choices VALUES
  ('local', 'arxiv:2211.17192', 'g1'), ('local', 'file:draft', NULL);
INSERT INTO paper_reads VALUES ('local', 'arxiv:2211.17192', 1, 4.0);
INSERT INTO paper_insights VALUES
  ('t_00000000000000a1', 2, '一句概述', '["投机解码"]', 'fp');
"""

_DONE = "t_00000000000000a1"
_HALF = "t_00000000000000a2"


def _make(path: Path, *scripts: str) -> dict[str, list[tuple[object, ...]]]:
    """造一个旧库，返回各表原来的内容。"""
    raw = sqlite3.connect(path)
    try:
        for script in scripts:
            raw.executescript(script)
        return _rows(raw)
    finally:
        raw.close()


def _tables(conn: sqlite3.Connection) -> list[str]:
    found = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
    )
    return sorted(str(row[0]) for row in found)


def _rows(
    conn: sqlite3.Connection, only: dict[str, list[str]] | None = None
) -> dict[str, list[tuple[object, ...]]]:
    out = {}
    for table in only or _tables(conn):
        columns = ", ".join(only[table]) if only else "*"
        got = conn.execute(f"SELECT {columns} FROM {table} ORDER BY 1, 2")  # noqa: S608 -- 表名列名都来自库自己
        out[table] = [tuple(row) for row in got]
    return out


def _columns(conn: sqlite3.Connection) -> dict[str, list[str]]:
    return {
        table: [str(row[1]) for row in conn.execute(f"PRAGMA table_info({table})")]
        for table in _tables(conn)
    }


def _indexes(conn: sqlite3.Connection) -> set[str]:
    found = conn.execute("SELECT name FROM sqlite_master WHERE type='index'")
    return {str(row[0]) for row in found}


@pytest.mark.parametrize(
    "scripts",
    [(V011, TASKS), (_V6, _V6_ROWS), (_V6, _V7, _V6_ROWS, _V7_ROWS)],
    ids=["v0.1.1", "v6", "v7"],
)
def test_an_old_database_opens_with_everything_in_it(
    tmp_path: Path, scripts: tuple[str, ...]
) -> None:
    path = tmp_path / "texlate.db"
    before = _make(path, *scripts)
    raw = sqlite3.connect(path)
    kept = _columns(raw)
    raw.close()

    fresh = Store(tmp_path / "fresh.db")
    fresh.open()
    for _ in range(2):  # 第二次打开不再改动
        store = Store(path)
        store.open()
        try:
            conn = store.conn
            version = conn.execute("PRAGMA user_version").fetchone()[0]
            assert version == SCHEMA_VERSION
            assert _rows(conn, kept) == before
            now = _columns(conn)
            assert {t: set(c) for t, c in now.items()} == {
                t: set(c) for t, c in _columns(fresh.conn).items()
            }
            assert _indexes(conn) == _indexes(fresh.conn)
            assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        finally:
            store.close()
    fresh.close()


def test_a_version_6_library_is_usable_after_the_upgrade(tmp_path: Path) -> None:
    path = tmp_path / "texlate.db"
    _make(path, _V6, _V6_ROWS)
    store = Store(path)
    store.open()
    try:
        rows, total = store.tasks.list_tasks_page("local")
        assert (total, [row["id"] for row in rows]) == (2, [_HALF, _DONE])
        assert [row["readable"] for row in rows] == [0, 1]
        reused = store.tasks.find_reusable("ck_done")
        assert reused is not None
        assert reused["id"] == _DONE
        assert reused["published_input"] == "build/rev-2-hjfy-pdflatex-0a1b2c3d"
        assert store.all_chunks(_DONE)[0]["sent_groups"] == [[0, 4, 0, 2], [5, 9, 2, 4]]
        usage = store.usage.usage_for(_DONE)
        assert usage is not None
        assert (usage["calls"], usage["prompt_tokens"]) == (7, 600)
        assert store.kept.kept_list(_DONE) == {"wei2022": {"label": "[1]"}}
        gid = store.library.create("local", "新分组", ["arxiv:2211.17192"])
        store.highlights.change(_DONE, [{"id": "h"}], [])
        store.tasks.set_trashed("local", [_HALF], trashed=True)
        assert store.library.choices("local") == {"arxiv:2211.17192": gid}
        assert store.highlights.of(_DONE) == [{"id": "h"}]
        assert store.tasks.list_tasks_page("local", trashed=True)[1] == 1
    finally:
        store.close()


def test_groups_highlights_and_marks_survive_reopening(tmp_path: Path) -> None:
    path = tmp_path / "texlate.db"
    _make(path, _V6, _V7, _V6_ROWS, _V7_ROWS)
    store = Store(path)
    store.open()
    try:
        assert list(store.library.groups("local").items()) == [
            ("g2", "待读"),
            ("g1", "推理加速"),
        ]
        assert store.library.group_hues("local") == {"g1": 150, "g2": 20}
        assert store.library.choices("local") == {
            "arxiv:2211.17192": "g1",
            "file:draft": None,
        }
        assert store.library.read_marks("local")["arxiv:2211.17192"].finished
        assert [mark["text"] for mark in store.highlights.of(_DONE)] == [
            "先标的",
            "后标的",
        ]
        assert [e["id"] for e in store.library.editions("local")] == [_DONE]
        assert store.library.editions("local")[0]["summary"] == "一句概述"
        assert store.tasks.expired_trash(7.0) == [_HALF]
    finally:
        store.close()


def test_going_back_to_the_older_program_and_returning_loses_nothing(
    tmp_path: Path,
) -> None:
    """旧程序打开新库只会把版本号写回 6，再装新版照样认得出分组。"""
    path = tmp_path / "texlate.db"
    before = _make(path, _V6, _V7, _V6_ROWS, _V7_ROWS, "PRAGMA user_version = 6;")
    store = Store(path)
    store.open()
    try:
        assert _rows(store.conn, _columns(store.conn)) == before
    finally:
        store.close()


def test_a_database_from_a_newer_version_is_left_alone(tmp_path: Path) -> None:
    path = tmp_path / "texlate.db"
    ahead = SCHEMA_VERSION + 1
    _make(path, _V6, _V7, _V6_ROWS, _V7_ROWS, f"PRAGMA user_version = {ahead};")
    bytes_before = path.read_bytes()
    store = Store(path)
    with pytest.raises(NewerDatabaseError, match=f"数据库版本 {ahead}"):
        store.open()
    assert path.read_bytes() == bytes_before
    assert [p.name for p in tmp_path.iterdir()] == ["texlate.db"]
    with pytest.raises(AssertionError):
        _ = store.conn
