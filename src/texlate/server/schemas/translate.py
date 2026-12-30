"""翻译首页接口模型：开始之前认出论文，进行中翻看校样。"""

from __future__ import annotations

from typing import Literal, TypedDict

from pydantic import BaseModel

from texlate.server.schemas.reading import (
    DocText,  # noqa: TC001 -- pydantic 在运行时解析字段类型
)


class ArxivPaper(BaseModel):
    """arXiv 上一篇论文的首页信息；没有查到的字段为空。"""

    arxiv_id: str
    #: 查询时没有指定版本，就是当前最新版。
    version: int | None = None
    title: str
    authors: list[str] = []
    abstract: str = ""
    published: str = ""
    category: str = ""
    #: 作者在备注里写明的页数。
    pages: int | None = None


class ArxivPapers(BaseModel):
    """一起问的几篇论文，键是问的写法；不是编号或查不到的不在里面。"""

    papers: dict[str, ArxivPaper]


class ProofPart(TypedDict):
    """校样上的一项。``figure`` 与 ``table`` 的文字是题注，``number`` 是标题或图表的编号。"""

    kind: Literal["title", "abstract", "heading", "para", "item", "figure", "table"]
    number: str
    text: DocText


class ProofSection(TypedDict):
    """一章从哪一页开始；``title`` 译好之前是原文。"""

    page: int
    title: str


class Proof(TypedDict):
    """正在翻译的论文的一页。

    ``pages`` 是每一页译好的比例，没有可以翻看的译文时为空。``fill`` 是这一页的文字
    占满一页的倍数，超过 1 时字要排小一些。
    """

    title: str
    sections: list[ProofSection]
    pages: list[float]
    page: int
    fill: float
    parts: list[ProofPart]


__all__ = ["ArxivPaper", "ArxivPapers", "Proof", "ProofPart", "ProofSection"]
