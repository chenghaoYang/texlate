"""探索结果的本机存放：``<数据目录>/explore/`` 下的 JSON 文档。

写入走原子替换；读取时格式不符或损坏一律视为不存在，由调用方重新生成。
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING

from texlate.core.fs import atomic_json

if TYPE_CHECKING:
    from pathlib import Path

    from pydantic import BaseModel

_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$")


class ExploreStore:
    """按名字存取探索文档，名字可带一级子目录，如 ``asks/<id>``。"""

    def __init__(self, root: Path) -> None:
        """``root`` 为数据目录；子目录在首次写入时创建。"""
        self.root = root / "explore"

    def read[Model: BaseModel](self, kind: type[Model], name: str) -> Model | None:
        """读取一份文档。"""
        try:
            return kind.model_validate_json(self._path(name).read_bytes())
        except (OSError, ValueError):
            return None

    def write(self, name: str, doc: BaseModel) -> None:
        """写入一份文档。"""
        atomic_json(self._path(name), doc.model_dump(mode="json"))

    def delete(self, name: str) -> None:
        """删除一份文档，不存在时忽略。"""
        self._path(name).unlink(missing_ok=True)

    def names(self, folder: str) -> list[str]:
        """列出子目录内的文档名，按名字升序。"""
        base = self.root / folder
        if not base.is_dir():
            return []
        return sorted(f"{folder}/{p.stem}" for p in base.glob("*.json"))

    def _path(self, name: str) -> Path:
        parts = name.split("/")
        if len(parts) > 2 or not all(_NAME.match(part) for part in parts):  # noqa: PLR2004
            msg = f"非法文档名: {name!r}"
            raise ValueError(msg)
        return self.root.joinpath(*parts).with_suffix(".json")
