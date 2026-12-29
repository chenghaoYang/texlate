"""``/api/glossary`` 与 ``/api/storage`` 的请求与响应：本机数据目录里的术语表和占用空间。"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field


class GlossaryTerm(BaseModel):
    """一个词的固定译法。``target`` 留空表示保留原文。"""

    model_config = ConfigDict(str_strip_whitespace=True)

    source: str = Field(min_length=1)
    target: str = ""


class GlossaryTable(BaseModel):
    """用户自己的术语表，按写下的顺序排列；同一个词写了几次时以最后一次为准。"""

    terms: list[GlossaryTerm]


class StorageResponse(BaseModel):
    """数据目录各部分的字节数。译本与源文件共用的插图只算在译本里。

    ``papers`` 是论文库里的译文、PDF 与阅读记录，``trash`` 是「最近删除」，
    ``downloads`` 是能重新下载的 arXiv 源文件，``other`` 是数据库、排版工具与日志。
    """

    papers: int
    trash: int
    downloads: int
    other: int


__all__ = ["GlossaryTable", "GlossaryTerm", "StorageResponse"]
