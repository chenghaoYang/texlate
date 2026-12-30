"""PDF 上的高亮。"""

from __future__ import annotations

from pydantic import BaseModel, Field

from texlate.server.schemas.common import omit_none
from texlate.server.schemas.reader import (
    ReaderSide,  # noqa: TC001 -- 字段类型在运行时要用
)


class Highlight(BaseModel):
    """一处高亮。坐标都是 PDF 的页面坐标，只对 ``version`` 那一份文件成立。"""

    id: str = Field(min_length=1, max_length=64)
    side: ReaderSide
    #: 与阅读器信息里这一侧的 ``version`` 相同。
    version: str = Field(min_length=1, max_length=128)
    page: int = Field(ge=1)
    #: 外框：左、下、右、上。
    rect: list[float] = Field(min_length=4, max_length=4)
    rotation: int = 0
    color: str = Field(pattern=r"^#[0-9a-f]{6}$")
    #: 轮廓，一圈或几圈，每圈是一串 x、y。手画的轮廓用空值标出直线段。
    outline: list[list[float | None]]
    #: 盖住的几行字，每行左、下、右、上。手画的没有。
    boxes: list[float] | None = omit_none()
    #: 手画时笔走过的点，一串 x、y。
    stroke: list[float] | None = omit_none()
    #: 手画时的笔宽。
    width: float | None = omit_none()
    #: 盖住的字，以及前后各几个字。译文重新排版后，阅读器照它们找回位置。
    text: str = ""
    before: str = ""
    after: str = ""
    #: 在这一版里没找到原来的字，所以不画，也不再找。
    lost: str | None = omit_none()


class HighlightsResponse(BaseModel):
    """``GET /api/task/{task_id}/highlights`` 响应，两侧都在内，先标的在前。"""

    highlights: list[Highlight]


class HighlightsChange(BaseModel):
    """``PUT /api/task/{task_id}/highlights`` 请求体，只带有变化的。"""

    put: list[Highlight] = Field(default_factory=list, max_length=2000)
    #: 要删掉的编号；本来就没有的不算错。
    drop: list[str] = Field(default_factory=list, max_length=2000)


__all__ = ["Highlight", "HighlightsChange", "HighlightsResponse"]
