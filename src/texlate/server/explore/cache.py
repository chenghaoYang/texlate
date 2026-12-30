"""库外来源的本机缓存：一张键值表，读取时按时效取舍。

过期内容不会立刻删除，上游失败时还能取来应急。文件坏了就丢弃重建，缓存丢了只是多查
一次；一时打不开或正被占用的不丢，照常报错。只在事件循环线程内访问。
"""

from __future__ import annotations

import json
import sqlite3
import time
from typing import TYPE_CHECKING, Any, Final

if TYPE_CHECKING:
    from collections.abc import Iterator
    from pathlib import Path

HOUR = 3600.0
DAY = 24 * HOUR

#: 半年没更新过的条目不会再用到，打开时顺手清掉
_KEEP = 180 * DAY
#: 不是数据库、内容损坏，或表的结构对不上：重开多少次都一样
_BROKEN: Final = {sqlite3.SQLITE_NOTADB, sqlite3.SQLITE_CORRUPT, sqlite3.SQLITE_ERROR}
_TABLE = """
CREATE TABLE IF NOT EXISTS entry (
    kind TEXT NOT NULL, key TEXT NOT NULL, at REAL NOT NULL, body TEXT NOT NULL,
    PRIMARY KEY (kind, key)
) WITHOUT ROWID
"""


class Cache:
    """``(种类, 键)`` 到 JSON 值的映射。"""

    def __init__(self, path: Path | None = None) -> None:
        """``path`` 为空时只存内存；文件在首次访问时才打开。"""
        self._path = path
        self._db: sqlite3.Connection | None = None

    def get(self, kind: str, key: str, max_age: float | None = None) -> Any | None:  # noqa: ANN401 -- 任意 JSON 值
        """取一个值；``max_age`` 给出秒数时，更早写入的视为没有。"""
        row = (
            self._open()
            .execute("SELECT at, body FROM entry WHERE kind=? AND key=?", (kind, key))
            .fetchone()
        )
        if row is None or (max_age is not None and row[0] < time.time() - max_age):
            return None
        return json.loads(row[1])

    def items(self, kind: str) -> Iterator[tuple[str, Any]]:
        """某一种类的全部条目，不看时效。"""
        rows = self._open().execute("SELECT key, body FROM entry WHERE kind=?", (kind,))
        return ((key, json.loads(body)) for key, body in rows.fetchall())

    def put(self, kind: str, key: str, value: Any) -> None:  # noqa: ANN401 -- 同上
        """写入一个值并记下时间。"""
        body = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        self._open().execute(
            "INSERT OR REPLACE INTO entry VALUES (?,?,?,?)",
            (kind, key, time.time(), body),
        )

    def close(self) -> None:
        """关闭文件；之后再访问会重新打开。"""
        if self._db is not None:
            self._db.close()
            self._db = None

    def _open(self) -> sqlite3.Connection:
        if self._db is None:
            try:
                self._db = self._connect()
            except sqlite3.DatabaseError as error:
                # 低八位是错误的大类
                if self._path is None or error.sqlite_errorcode & 0xFF not in _BROKEN:
                    raise
                self._path.unlink()
                self._db = self._connect()
        return self._db

    def _connect(self) -> sqlite3.Connection:
        if self._path is not None:
            self._path.parent.mkdir(parents=True, exist_ok=True)
        # 应用装配与请求处理可能不在同一线程，访问本身仍是串行的。
        db = sqlite3.connect(
            self._path or ":memory:", isolation_level=None, check_same_thread=False
        )
        try:
            # 逐条提交时不必等落盘：断电丢了几条，再查一次就是。
            db.execute("PRAGMA synchronous=OFF")
            db.execute(_TABLE)
            db.execute("DELETE FROM entry WHERE at < ?", (time.time() - _KEEP,))
        except sqlite3.DatabaseError:
            db.close()
            raise
        return db


__all__ = ["DAY", "HOUR", "Cache"]
