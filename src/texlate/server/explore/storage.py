"""探索结果的本机存放：``<数据目录>/explore/`` 下的 JSON 文档。

写入走原子替换。没有这份文档、或内容读不懂时算作没有，由调用方重新生成；一时读不出来
（例如打开的文件太多）照常报错，不然调用方会写一份空的，把原来的盖掉。
"""

from __future__ import annotations

import logging
import re
from contextlib import suppress
from typing import TYPE_CHECKING

from texlate.core.fs import atomic_json, read_saved, set_aside

if TYPE_CHECKING:
    from pathlib import Path

    from pydantic import BaseModel

logger = logging.getLogger(__name__)

_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$")


class ExploreStore:
    """按名字存取探索文档，名字可带一级子目录，如 ``asks/<id>``。"""

    def __init__(self, root: Path) -> None:
        """``root`` 为数据目录；子目录在首次写入时创建。"""
        self.root = root / "explore"

    def read[Model: BaseModel](self, kind: type[Model], name: str) -> Model | None:
        """读取一份文档；没有或读不懂时为空。"""
        raw = read_saved(self._path(name), "存在本机的探索记录")
        try:
            return kind.model_validate_json(raw) if raw else None
        except ValueError:
            return None

    def kept[Model: BaseModel](self, kind: type[Model], name: str) -> Model:
        """用户自己留下的一份，丢了没法重新生成；还没有时是空的。

        读不懂的改名留在旁边：接着就会存下新的一份，不能把它盖掉。
        """
        found = self.read(kind, name)
        if found is None:
            with suppress(FileNotFoundError):
                aside = set_aside(self._path(name)).name
                logger.warning("探索的%s.json读不懂，改名留作%s", name, aside)
        return found or kind()

    def write(self, name: str, doc: BaseModel) -> None:
        """写入一份文档。"""
        atomic_json(self._path(name), doc.model_dump(mode="json"))

    def saved_at(self, name: str) -> float | None:
        """一份文档最后一次写入的时间，没有这份时为空；读不出内容的也说得出。"""
        try:
            return self._path(name).stat().st_mtime
        except FileNotFoundError:
            return None

    def delete(self, name: str) -> None:
        """删除一份文档，不存在时忽略。"""
        self._path(name).unlink(missing_ok=True)

    def names(self, folder: str) -> list[str]:
        """列出子目录内的文档名，按名字升序；别的程序放进来的文件不算。"""
        base = self.root / folder
        if not base.is_dir():
            return []
        stems = (path.stem for path in base.glob("*.json"))
        return sorted(f"{folder}/{stem}" for stem in stems if _NAME.match(stem))

    def _path(self, name: str) -> Path:
        parts = name.split("/")
        if len(parts) > 2 or not all(_NAME.match(part) for part in parts):  # noqa: PLR2004 -- 最多一层目录加文件名
            msg = f"非法文档名: {name!r}"
            raise ValueError(msg)
        return self.root.joinpath(*parts).with_suffix(".json")
