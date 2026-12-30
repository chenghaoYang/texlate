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


class PassageContext(BaseModel):
    """引文在译本里所在的那一段：前面的文字、引文、后面的文字，依次接起来就是原文。

    ``quote`` 照抄页面，只把断开的行接好；``translation`` 是引文那几句的译文，没有译文时为空。
    """

    before: str
    quote: str
    after: str
    translation: str


__all__ = ["PassageContext", "PassageLine", "PassageSpot"]
