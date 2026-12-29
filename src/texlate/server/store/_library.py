"""论文库分组、用户选择、已读标记与模型提炼的索引。"""

from __future__ import annotations

import json
import time
import uuid
from typing import TYPE_CHECKING, Any, NamedTuple

from texlate.server.schemas.art import HUES
from texlate.server.store._common import _Repo

if TYPE_CHECKING:
    from collections.abc import Iterable


class ReadMark(NamedTuple):
    """用户亲手标的已读或未读，以及标记的时间。"""

    finished: bool
    at: float


class LibraryRepo(_Repo):
    """与任务库共用租户和事务，删除分组只清除归属。"""

    def editions(self, tenant: str) -> list[dict[str, Any]]:
        """按最新译本优先取任务元数据。

        模型索引带着提炼时的修订与原文指纹，还算不算数由 ``model_index`` 判断。
        """
        rows = self.conn.execute(
            "SELECT t.id, t.arxiv_id, t.title, t.source_name, t.kind, t.published_rev,"
            " t.published_input, t.main_tex, t.created_at, f.path, i.summary, i.keywords,"
            " i.rev AS indexed_rev, i.original AS indexed_original,"
            " e.path AS en_path, e.sha256 AS en_sha"
            " FROM tasks t"
            " LEFT JOIN files f ON f.task_id=t.id AND f.kind='dual_json'"
            " LEFT JOIN files e ON e.task_id=t.id AND e.kind='en_pdf'"
            " LEFT JOIN paper_insights i ON i.task_id=t.id"
            " WHERE t.tenant=? AND t.trashed_at IS NULL"
            " ORDER BY t.created_at DESC, t.id DESC",
            (tenant,),
        )
        return [dict(r) for r in rows]

    def identities(self, tenant: str) -> list[dict[str, Any]]:
        """全部任务各是哪一篇，包括在「最近删除」里的。"""
        rows = self.conn.execute(
            "SELECT id, arxiv_id FROM tasks WHERE tenant=?", (tenant,)
        )
        return [dict(r) for r in rows]

    def headings(self, task_id: str) -> list[dict[str, Any]]:
        """读取各块的序号与来源文件，仅为摘要和标题取出正文列。"""
        rows = self.conn.execute(
            "SELECT seq, src_file, byte_start, byte_end, kind,"
            " CASE WHEN kind IN ('abstract','section_title') THEN src_text END AS src_text,"
            " CASE WHEN kind IN ('abstract','section_title') THEN translation END AS translation"
            " FROM chunks WHERE task_id=?"
            " ORDER BY seq",
            (task_id,),
        )
        return [dict(r) for r in rows]

    # ------------------------------------------------------------ 分组

    def groups(self, tenant: str) -> dict[str, str]:
        """分组 ID 到显示名，按用户排好的顺序。"""
        return dict(
            self.conn.execute(
                "SELECT id, name FROM paper_groups WHERE tenant=? ORDER BY position, rowid",
                (tenant,),
            )
        )

    def group_hues(self, tenant: str) -> dict[str, int]:
        """分组 ID 到主题色相。今日、星图与论文库都用这一份，同一方向颜色不变。"""
        return dict(
            self.conn.execute(
                "SELECT id, hue FROM paper_groups WHERE tenant=?", (tenant,)
            )
        )

    def number_groups(self) -> None:
        """给还没有颜色和顺序的旧分组按建立先后补上。"""
        rows = self.conn.execute("SELECT id, tenant FROM paper_groups ORDER BY rowid")
        placed: dict[str, int] = {}
        for gid, tenant in rows.fetchall():
            at = placed[tenant] = placed.get(tenant, -1) + 1
            self.conn.execute(
                "UPDATE paper_groups SET hue=?, position=? WHERE id=?",
                (HUES[at % len(HUES)], at, gid),
            )

    def create(
        self,
        tenant: str,
        name: str,
        keys: Iterable[str] = (),
        *,
        gid: str | None = None,
        hue: int | None = None,
    ) -> str:
        """建立分组并接纳论文，排在最后；``gid`` 用于原样恢复刚删除的分组。"""
        gid = gid or uuid.uuid4().hex
        used = list(self.group_hues(tenant).values())
        with self._tx() as conn:
            conn.execute(
                "INSERT INTO paper_groups(id,tenant,name,hue,position) VALUES(?,?,?,?,"
                " (SELECT COALESCE(MAX(position), -1) + 1 FROM paper_groups WHERE tenant=?))",
                (
                    gid,
                    tenant,
                    name,
                    hue if hue is not None else min(HUES, key=used.count),
                    tenant,
                ),
            )
            self.assign(tenant, keys, gid)
        return gid

    def rename(self, tenant: str, gid: str, name: str) -> None:
        """更新显示名，不改变用户已确认的归属。"""
        self.conn.execute(
            "UPDATE paper_groups SET name=? WHERE tenant=? AND id=?",
            (name, tenant, gid),
        )

    def recolor(self, tenant: str, gid: str, hue: int) -> None:
        """更换主题色相。"""
        self.conn.execute(
            "UPDATE paper_groups SET hue=? WHERE tenant=? AND id=?", (hue, tenant, gid)
        )

    def arrange(self, tenant: str, order: list[str]) -> None:
        """按给定顺序排列；没有提到的分组保持相对次序，跟在后面。"""
        rest = [gid for gid in self.groups(tenant) if gid not in order]
        with self._tx() as conn:
            conn.executemany(
                "UPDATE paper_groups SET position=? WHERE tenant=? AND id=?",
                [(at, tenant, gid) for at, gid in enumerate([*order, *rest])],
            )

    def delete(self, tenant: str, gid: str) -> None:
        """将组内文献留在未分组状态。"""
        self.conn.execute(
            "DELETE FROM paper_groups WHERE tenant=? AND id=?", (tenant, gid)
        )

    # ------------------------------------------------------------ 归属与已读

    def choices(self, tenant: str) -> dict[str, str | None]:
        """取回包含明确排除在内的全部人工选择。"""
        return dict(
            self.conn.execute(
                "SELECT paper_key, group_id FROM paper_choices WHERE tenant=?",
                (tenant,),
            )
        )

    def assign(self, tenant: str, keys: Iterable[str], gid: str | None) -> None:
        """选择分组或明确保留在未分组。"""
        with self._tx() as conn:
            conn.executemany(
                "INSERT INTO paper_choices(tenant,paper_key,group_id) VALUES(?,?,?)"
                " ON CONFLICT(tenant,paper_key) DO UPDATE SET group_id=excluded.group_id",
                [(tenant, key, gid) for key in keys],
            )

    def forget(self, tenant: str, keys: Iterable[str]) -> None:
        """撤回决定，论文回到「还没归类」的状态，之后仍会得到建议。"""
        with self._tx() as conn:
            conn.executemany(
                "DELETE FROM paper_choices WHERE tenant=? AND paper_key=?",
                [(tenant, key) for key in keys],
            )

    def read_marks(self, tenant: str) -> dict[str, ReadMark]:
        """论文键到用户的已读标记。"""
        rows = self.conn.execute(
            "SELECT paper_key, finished, marked_at FROM paper_reads WHERE tenant=?",
            (tenant,),
        )
        return {key: ReadMark(bool(done), at) for key, done, at in rows}

    def mark_read(self, tenant: str, keys: Iterable[str], *, finished: bool) -> None:
        """记下用户标的已读或未读。"""
        now = time.time()
        with self._tx() as conn:
            conn.executemany(
                "INSERT INTO paper_reads(tenant,paper_key,finished,marked_at) VALUES(?,?,?,?)"
                " ON CONFLICT(tenant,paper_key) DO UPDATE SET"
                " finished=excluded.finished, marked_at=excluded.marked_at",
                [(tenant, key, int(finished), now) for key in keys],
            )

    def unmark(self, tenant: str, keys: Iterable[str]) -> None:
        """撤回已读或未读的标记。"""
        with self._tx() as conn:
            conn.executemany(
                "DELETE FROM paper_reads WHERE tenant=? AND paper_key=?",
                [(tenant, key) for key in keys],
            )

    # ------------------------------------------------------------ 模型索引

    def enrich(
        self,
        task_id: str,
        rev: int,
        summary: str,
        keywords: list[str],
        *,
        original: str = "",
    ) -> None:
        """只在收到有效结果后替换已有的模型索引；``original`` 是所依据原文的指纹。"""
        self.conn.execute(
            "INSERT INTO paper_insights(task_id,rev,summary,keywords,original)"
            " VALUES(?,?,?,?,?) ON CONFLICT(task_id) DO UPDATE SET rev=excluded.rev,"
            " summary=excluded.summary, keywords=excluded.keywords,"
            " original=excluded.original",
            (task_id, rev, summary, json.dumps(keywords, ensure_ascii=False), original),
        )

    def note_originals(self, originals: dict[str, str]) -> None:
        """给早先没有记下指纹的模型索引补上。"""
        with self._tx() as conn:
            conn.executemany(
                "UPDATE paper_insights SET original=? WHERE task_id=? AND original=''",
                [(original, task_id) for task_id, original in originals.items()],
            )
