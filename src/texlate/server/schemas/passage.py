"""引文定位接口模型。"""

from __future__ import annotations

from pydantic import BaseModel


class PassageLine(BaseModel):
    """引文的一行，数值是占页宽、页高的比例，原点在左上角。"""

    left: float
    top: float
    width: float
    height: float


class PassageSpot(BaseModel):
    """一句引文在原文 PDF 某一页上的位置，每行一块。"""

    page: int
    lines: list[PassageLine]


__all__ = ["PassageLine", "PassageSpot"]
