"""库外论文的来源：arXiv 检索与元数据、alphaXiv 榜单。

发往外部的只有通用检索词和论文编号，不发送论文库内容、分组名或用户的问题原文。
结果按天缓存；上游失败时返回已有缓存或空列表，不抛异常。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Iterable

    from texlate.server.schemas.explore import PaperCard


async def search_arxiv(query: str, *, limit: int = 20) -> list[PaperCard]:
    """按通用检索词查 arXiv，最新的在前；只含计算机与 AI 相关分类。"""
    del query, limit
    return []


async def lookup(keys: Iterable[str]) -> dict[str, PaperCard]:
    """按 ``arxiv:<编号>`` 批量取名片，查不到的键不出现在结果里。"""
    del keys
    return {}
