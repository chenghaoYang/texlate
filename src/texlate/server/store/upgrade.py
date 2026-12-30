"""把任何一版写过的库带到当前结构。

缺什么只看库里实际有没有，不看版本号：v0.1.0 与 v0.1.1 从不写版本号，还有的库缺着列就已经
记成最新。全部改动在调用方的一个写事务里，中途断了等于没有开始，两个进程同时打开时也不会各补一遍。
"""

from __future__ import annotations

import sqlite3
import time
from contextlib import closing
from typing import TYPE_CHECKING, Final

from texlate.server.schemas.art import HUES
from texlate.server.store.common import (
    DDL,
    SCHEMA_VERSION,
    NewerDatabaseError,
    OlderDatabaseError,
)

if TYPE_CHECKING:
    from pathlib import Path

#: v0.1.0 之后加进已有表的列；表本身没有的由建表语句整张补上
_ADDED: Final[dict[str, dict[str, str]]] = {
    "tasks": {
        "is_mock": "INTEGER NOT NULL DEFAULT 0",
        "execution_no": "INTEGER NOT NULL DEFAULT 1",
        "published_rev": "INTEGER NOT NULL DEFAULT 0",
        "published_engine": "TEXT",
        "published_input": "TEXT",
        "published_options_json": "TEXT",
        "trashed_at": "REAL",
    },
    "chunks": {"sent_groups": "TEXT"},
    "files": {"rev": "INTEGER NOT NULL DEFAULT 0"},
    "task_usage": {
        "cached_tokens": "INTEGER NOT NULL DEFAULT 0",
        "cache_write_tokens": "INTEGER NOT NULL DEFAULT 0",
        "reasoning_tokens": "INTEGER NOT NULL DEFAULT 0",
        "truncated_calls": "INTEGER NOT NULL DEFAULT 0",
        "by_stage_json": "TEXT NOT NULL DEFAULT '{}'",
    },
    "paper_groups": {
        "hue": "INTEGER NOT NULL DEFAULT 255",
        "position": "INTEGER NOT NULL DEFAULT 0",
    },
    "paper_insights": {"original": "TEXT NOT NULL DEFAULT ''"},
}

#: 同时打开的另一个进程占着库时最多等多久
_PATIENCE_S: Final = 5.0


def _columns(conn: sqlite3.Connection) -> dict[str, set[str]]:
    held: dict[str, set[str]] = {}
    for table, column in conn.execute(
        "SELECT m.name, c.name FROM sqlite_master m, pragma_table_info(m.name) c"
        " WHERE m.type = 'table'"
    ):
        held.setdefault(table, set()).add(column)
    return held


def _version(conn: sqlite3.Connection) -> int:
    return int(conn.execute("PRAGMA user_version").fetchone()[0])


def refuse_unsupported(conn: sqlite3.Connection, path: Path) -> None:
    """版本更新的库、缺着补不出来的列的库都不认，只读不写就抛错。"""
    found = _version(conn)
    if found > SCHEMA_VERSION:
        raise NewerDatabaseError(path, found)
    with closing(sqlite3.connect(":memory:")) as fresh:
        fresh.executescript(DDL)
        wanted = _columns(fresh)
    held = _columns(conn)
    for table in wanted.keys() & held.keys():
        lost = wanted[table] - held[table] - _ADDED.get(table, {}).keys()
        if lost:
            raise OlderDatabaseError(path, table, sorted(lost))


def use_wal(conn: sqlite3.Connection) -> None:
    """新库切到 WAL 要独占文件；撞上别的进程时 SQLite 不等就报忙，在这里等它让开。"""
    until = time.monotonic() + _PATIENCE_S
    while True:
        try:
            conn.execute("PRAGMA journal_mode = WAL")
        except sqlite3.OperationalError as exc:
            busy = exc.sqlite_errorcode & 0xFF == sqlite3.SQLITE_BUSY
            if not busy or time.monotonic() >= until:
                raise
            time.sleep(0.02)
        else:
            return


def bring_up_to_date(conn: sqlite3.Connection) -> None:
    """补齐列、表和索引，再补上新列里该有的内容；须在写事务里调用，重复调用不再改动。"""
    held = _columns(conn)
    added = {
        (table, column): declared
        for table, columns in _ADDED.items()
        if table in held
        for column, declared in columns.items()
        if column not in held[table]
    }
    for (table, column), declared in added.items():
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {declared}")
    for statement in DDL.split(";\n"):  # ``executescript`` 会先提交，不能用在事务里
        conn.execute(statement)
    if ("tasks", "is_mock") in added:
        _mark_mock_runs(conn)
    if ("paper_groups", "hue") in added:
        _place_groups(conn)
    _number_drafts(conn)
    if _version(conn) != SCHEMA_VERSION:
        conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")


def _mark_mock_runs(conn: sqlite3.Connection) -> None:
    conn.execute(
        "UPDATE tasks SET is_mock = 1 WHERE json_valid(options_json)"
        " AND json_extract(options_json, '$.mock_run') = 1"
    )


def _place_groups(conn: sqlite3.Connection) -> None:
    """给还没有颜色和顺序的旧分组按建立先后补上。"""
    rows = conn.execute("SELECT id, tenant FROM paper_groups ORDER BY rowid")
    placed: dict[str, int] = {}
    for gid, tenant in rows.fetchall():
        at = placed[tenant] = placed.get(tenant, -1) + 1
        conn.execute(
            "UPDATE paper_groups SET hue = ?, position = ? WHERE id = ?",
            (HUES[at % len(HUES)], at, gid),
        )


def _number_drafts(conn: sqlite3.Connection) -> None:
    """有双语稿却没有修订号的，是 v0.1.1 及更早交付的，补成第一版。

    论文库、封面和今日只认有号的稿子，产物的号也要与它一致。现在的程序总是连稿带号一起
    发布，所以不会认错；退回旧版译了几篇再换回来，这里同样补上。
    """
    drafted = "SELECT task_id FROM files WHERE kind = 'dual_json'"
    conn.execute(
        "UPDATE files SET rev = 1 WHERE kind NOT IN ('src_tar', 'src_html')"  # noqa: S608 -- 只拼内部字面量
        " AND task_id IN (SELECT id FROM tasks WHERE published_rev = 0"
        f" AND id IN ({drafted}))"
    )
    conn.execute(
        "UPDATE tasks SET published_rev = 1, published_engine = CASE kind"  # noqa: S608 -- 同上
        " WHEN 'arxiv_html' THEN 'html' WHEN 'upload_pdf' THEN 'babeldoc'"
        # 旧版的 tectonic 已经不能再用，留空表示重建时另选
        " ELSE CASE WHEN json_valid(options_json)"
        " AND json_extract(options_json, '$.engine_resolved') = 'xelatex'"
        " THEN 'xelatex' END END"
        f" WHERE published_rev = 0 AND id IN ({drafted})"
    )
