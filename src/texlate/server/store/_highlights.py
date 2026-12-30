"""用户在 PDF 上标的高亮，一处一行。

``payload`` 是阅读器交来的完整记录，形状见 ``schemas.highlights.Highlight``。任务删行时随外键
一起删掉。
"""

from __future__ import annotations

import json
import time
from typing import TYPE_CHECKING, Any, Final

from texlate.server.store._common import StoreError, _Repo

if TYPE_CHECKING:
    from collections.abc import Iterable

#: 一处高亮的字节上限，与表上的 CHECK 一致；整页公式逐字成框也不到一半。
HIGHLIGHT_MAX: Final = 262_144


class HighlightRepo(_Repo):
    """``highlights`` 表的读写。"""

    def of(self, task_id: str) -> list[dict[str, Any]]:
        """一篇论文的全部高亮，先标的在前。"""
        rows = self.conn.execute(
            "SELECT payload FROM highlights WHERE task_id = ?"
            " ORDER BY created_at, rowid",
            (task_id,),
        )
        return [json.loads(row["payload"]) for row in rows]

    def change(
        self, task_id: str, put: Iterable[dict[str, Any]], drop: Iterable[str]
    ) -> None:
        """写入新标的和改过的，删掉不要的；要么全部生效，要么都不生效。"""
        now = time.time()
        rows = [(m["id"], json.dumps(m, ensure_ascii=False)) for m in put]
        for name, payload in rows:
            if len(payload.encode()) > HIGHLIGHT_MAX:
                msg = f"highlight {name} is too large"
                raise StoreError(msg)
        with self._tx() as conn:
            conn.executemany(
                "INSERT INTO highlights (task_id, id, payload, created_at)"
                " VALUES (?,?,?,?) ON CONFLICT(task_id, id)"
                " DO UPDATE SET payload = excluded.payload",
                [(task_id, name, payload, now) for name, payload in rows],
            )
            conn.executemany(
                "DELETE FROM highlights WHERE task_id = ? AND id = ?",
                [(task_id, name) for name in drop],
            )
