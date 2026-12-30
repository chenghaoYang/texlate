"""v0.1.1 留在用户机器上的数据目录：当时的建表语句、几篇论文和它们的文件。

v0.1.0 的表与它一字不差。两版都不写版本号，产物直接放在任务目录下，没有修订号。
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from pathlib import Path

#: 照抄 v0.1.1 的 ``store/_common.py``，只去掉注释
V011 = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS tasks (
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
  auth_source   TEXT NOT NULL DEFAULT 'settings',
  tenant        TEXT NOT NULL DEFAULT 'local',
  cache_key     TEXT,
  idempotency_key TEXT,
  total_chunks  INTEGER NOT NULL DEFAULT 0,
  done_chunks   INTEGER NOT NULL DEFAULT 0,
  cached_chunks INTEGER NOT NULL DEFAULT 0,
  failed_chunks INTEGER NOT NULL DEFAULT 0,
  tokens        INTEGER NOT NULL DEFAULT 0,
  error_json    TEXT,
  worker_id     TEXT,
  created_at    REAL NOT NULL, updated_at REAL NOT NULL,
  started_at REAL, finished_at REAL
);
CREATE INDEX IF NOT EXISTS idx_tasks_status  ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_tenant  ON tasks(tenant, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tasks_cachekey_active
  ON tasks(cache_key) WHERE status IN
  ('queued','fetching','parsing','translating','compiling','interrupted');
CREATE INDEX IF NOT EXISTS idx_tasks_cachekey
  ON tasks(cache_key) WHERE cache_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS chunks (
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
  PRIMARY KEY (task_id, chunk_id),
  UNIQUE (task_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_chunks_pending
  ON chunks(task_id, status) WHERE status='pending';
CREATE TABLE IF NOT EXISTS files (
  task_id  TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  kind     TEXT NOT NULL,
  path     TEXT NOT NULL,
  bytes    INTEGER, sha256 TEXT,
  created_at REAL NOT NULL,
  PRIMARY KEY (task_id, kind)
);
CREATE TABLE IF NOT EXISTS translation_cache (
  key        TEXT PRIMARY KEY,
  translation TEXT NOT NULL,
  model TEXT NOT NULL, target_lang TEXT NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at REAL NOT NULL, last_hit_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS task_events (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  seq     INTEGER NOT NULL,
  type    TEXT NOT NULL,
  data    TEXT NOT NULL,
  created_at REAL NOT NULL,
  PRIMARY KEY (task_id, seq)
);
CREATE TABLE IF NOT EXISTS task_usage (
  task_id           TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  model             TEXT NOT NULL DEFAULT '',
  calls             INTEGER NOT NULL DEFAULT 0,
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  latency_s         REAL NOT NULL DEFAULT 0,
  updated_at        REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS kept_refs (
  task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  ref_key    TEXT NOT NULL,
  payload    TEXT NOT NULL CHECK (length(payload) <= 65536),
  created_at REAL NOT NULL,
  updated_at REAL NOT NULL,
  PRIMARY KEY (task_id, ref_key)
);
CREATE INDEX IF NOT EXISTS idx_tasks_idem
  ON tasks(tenant, idempotency_key, created_at DESC)
  WHERE idempotency_key IS NOT NULL;
"""

#: 译好的一篇、译出一部分的一篇、网页来源的一篇
READ = "t_0000000000000001"
PARTLY = "t_0000000000000002"
WEB = "t_0000000000000003"
#: 没译出稿子就停下的一篇，译成 Word 的一篇
STOPPED = "t_0000000000000004"
WORD = "t_0000000000000005"

TASKS = """
INSERT INTO tasks (id, kind, status, title, arxiv_id, main_tex, target_lang, model,
  options_json, auth_source, cache_key, idempotency_key, total_chunks, done_chunks,
  tokens, created_at, updated_at, started_at, finished_at) VALUES
  ('t_0000000000000001', 'arxiv', 'done', 'Speculative Decoding', '2211.17192v2',
   'main.tex', 'zh-CN', 'm', '{"engine_resolved": "tectonic", "front_matter": {}}',
   'settings', 'ck1', 'once', 1, 1, 900, 1.0, 5.0, 1.0, 5.0),
  ('t_0000000000000002', 'upload_tex', 'partial', 'draft', NULL,
   'main.tex', 'zh-CN', 'm', '{"engine_resolved": "xelatex", "mock_run": 1}',
   'settings', NULL, NULL, 2, 1, 40, 2.0, 6.0, 2.0, 6.0),
  ('t_0000000000000003', 'arxiv_html', 'done', 'Attention', '1706.03762',
   '', 'zh-CN', 'm', '{}', 'header', 'ck3', NULL, 1, 1, 70, 3.0, 7.0, 3.0, 7.0),
  ('t_0000000000000004', 'arxiv', 'interrupted', 'Half way', '2401.00001',
   'main.tex', 'zh-CN', 'm', '{"engine_resolved": "tectonic"}',
   'settings', 'ck4', NULL, 9, 3, 10, 4.0, 8.0, 4.0, 8.0),
  ('t_0000000000000005', 'docx', 'done', 'notes.docx', NULL,
   '', 'zh-CN', 'm', '{}', 'settings', NULL, NULL, 1, 1, 10, 5.0, 9.0, 5.0, 9.0);
INSERT INTO chunks VALUES
  ('t_0000000000000001', 0, 'c0', 'main.tex', 0, 9, 'para', 'One. Two.', 'ok',
   '一。二。', NULL, 1, NULL);
INSERT INTO translation_cache VALUES ('k', '译文', 'm', 'zh-CN', 4, 1.0, 5.0);
INSERT INTO task_events VALUES
  ('t_0000000000000001', 1, 'stage', '{"stage": "translating"}', 1.0),
  ('t_0000000000000001', 2, 'done', '{"status": "done"}', 5.0);
INSERT INTO task_usage VALUES ('t_0000000000000001', 'm', 7, 600, 300, 2.5, 5.0);
INSERT INTO kept_refs VALUES
  ('t_0000000000000001', 'wei2022', '{"label": "[1]"}', 3.0, 3.0);
"""

_DUAL = {
    "version": 1,
    "documents": {"original": {"pages": 9}, "translated": {"pages": 9}},
    "alignment": {"kind": "pages"},
    "chunks": [
        {
            "seq": 0,
            "chunk_id": "c0",
            "src_file": "main.tex",
            "en": "One. Two.",
            "zh": "一。二。",
            "kind": "para",
            "status": "ok",
        }
    ],
}

_PDFS = {
    "src_tar": "src.tar",
    "en_pdf": "en.pdf",
    "zh_pdf": "zh.pdf",
    "zh_src_zip": "zh-src.zip",
    "dual_json": "dual.json",
}
#: 各篇登记过的产物，都直接在任务目录下
FILES = {
    READ: {**_PDFS, "share_zip": "share.zip"},
    PARTLY: _PDFS,
    WEB: {
        "src_html": "src/index.html",
        "en_html": "en.html",
        "zh_html": "zh.html",
        "dual_json": "dual.json",
    },
    STOPPED: {"src_tar": "src.tar", "en_pdf": "en.pdf"},
    WORD: {"zh_docx": "zh.docx"},
}


def content(kind: str) -> bytes:
    """一件产物的内容。"""
    return json.dumps(_DUAL).encode() if kind == "dual_json" else f"%{kind}".encode()


def write_database(path: Path) -> None:
    """只造库，不放文件。"""
    raw = sqlite3.connect(path)
    try:
        raw.executescript(V011 + TASKS)
        for task, files in FILES.items():
            for kind, name in files.items():
                body = content(kind)
                raw.execute(
                    "INSERT INTO files VALUES (?,?,?,?,?,5.0)",
                    (task, kind, name, len(body), hashlib.sha256(body).hexdigest()),
                )
        raw.commit()
    finally:
        raw.close()


def write_library(root: Path) -> None:
    """整个数据目录：库，和每篇的产物与解包后的原稿。"""
    write_database(root / "texlate.db")
    for task, files in FILES.items():
        folder = root / "tasks" / task
        for kind, name in files.items():
            (folder / name).parent.mkdir(parents=True, exist_ok=True)
            (folder / name).write_bytes(content(kind))
        (folder / "base").mkdir()
        (folder / "base" / "main.tex").write_text("One. Two.", encoding="utf-8")


#: 上一个开发版对这种库只补了一部分，就记成了版本 7
HALF_UPGRADED = """
ALTER TABLE tasks ADD COLUMN is_mock INTEGER NOT NULL DEFAULT 0;
UPDATE tasks SET is_mock = 1 WHERE json_extract(options_json, '$.mock_run') = 1;
ALTER TABLE tasks ADD COLUMN execution_no INTEGER NOT NULL DEFAULT 1;
ALTER TABLE tasks ADD COLUMN published_input TEXT;
ALTER TABLE tasks ADD COLUMN published_options_json TEXT;
ALTER TABLE tasks ADD COLUMN trashed_at REAL;
ALTER TABLE chunks ADD COLUMN sent_groups TEXT;
CREATE TABLE paper_groups (
  id TEXT PRIMARY KEY,
  tenant TEXT NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE,
  hue INTEGER NOT NULL DEFAULT 255,
  position INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tenant, name)
);
INSERT INTO paper_groups VALUES ('g1', 'local', '推理加速', 150, 0);
PRAGMA user_version = 7;
"""
