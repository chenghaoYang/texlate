"""alphaXiv 榜单、检索与导读的接口模型与筛选枚举。"""

from __future__ import annotations

from typing import Any, Final, Literal, get_args

from pydantic import BaseModel, ConfigDict, Field

from texlate.server.schemas.common import omit_none
from texlate.server.schemas.explore import (
    PaperCard,  # noqa: TC001 -- pydantic 运行时需要
)

FeedSort = Literal["Hot", "Comments", "Views", "Likes", "GitHub", "Recent"]
FeedInterval = Literal["3 Days", "7 Days", "30 Days", "90 Days", "All time"]
#: 为什么没有取到：连不上 alphaXiv；它限制了访问次数；它出了错，或者答复读不懂
Trouble = Literal["unreachable", "limited", "upstream"]
FEED_SORTS: Final[tuple[str, ...]] = get_args(FeedSort)
FEED_INTERVALS: Final[tuple[str, ...]] = get_args(FeedInterval)


class DiscoverTopic(BaseModel):
    """alphaXiv 主题的榜单筛选值和网页标签。"""

    value: str
    label: str


class DiscoverCategory(DiscoverTopic):
    """保留官网学科、子类和自定义主题的层次。"""

    subcategories: list[DiscoverTopic]
    custom_categories: list[DiscoverTopic]


class Chart(BaseModel):
    """一页榜单，按名次排列。

    只在 alphaXiv 发布的文章没有 ``arxiv_id``，``key`` 是 ``alphaxiv:`` 加站内编号，
    原页在 ``https://www.alphaxiv.org/abs/`` 后面接上这个编号。

    本机模式下名片带着和论文库的关系：在库里的是库里那张名片，其余的理由写在
    ``reasons``，理由提到的论文按键存在 ``library``；``themes`` 是拿来比对的各个方向，
    ``hues`` 是有关的这些各属于哪个方向，按键记方向的颜色。``at`` 是从 alphaXiv 取到
    这一页的时刻；没有取到新的时给上一次的那份，``trouble`` 写明原因。
    """

    model_config = ConfigDict(json_schema_serialization_defaults_required=True)

    page: int
    papers: list[PaperCard]
    library: dict[str, PaperCard] = Field(default_factory=dict)
    themes: list[str] = Field(default_factory=list)
    hues: dict[str, int] = Field(default_factory=dict)
    at: float
    trouble: Trouble | None = None


class DiscoverHit(BaseModel):
    """``GET /api/discover/search`` 快速搜索建议条目，``card`` 是它的名片。"""

    model_config = ConfigDict(extra="allow")

    link: str | None = omit_none()
    paperId: str | None = omit_none()  # noqa: N815 -- alphaXiv 线协议键名
    title: str | None = omit_none()
    snippet: str | None = omit_none()
    card: PaperCard | None = None


class AxSummary(BaseModel):
    """结构化 AI 论文导读摘要卡片。"""

    model_config = ConfigDict(extra="allow")

    summary: str | None = omit_none()
    feedDescription: str | None = None  # noqa: N815 -- alphaXiv 线协议键名
    originalProblem: list[str] | None = omit_none()  # noqa: N815 -- alphaXiv 线协议键名
    solution: list[str] | None = omit_none()
    keyInsights: list[str] | None = omit_none()  # noqa: N815 -- alphaXiv 线协议键名
    results: list[str] | None = omit_none()


class AxCitation(BaseModel):
    """alphaXiv 导读中的关联引用条目。"""

    model_config = ConfigDict(extra="allow")

    title: str | None = omit_none()
    fullCitation: str | None = omit_none()  # noqa: N815 -- alphaXiv 线协议键名
    justification: str | None = omit_none()
    alphaxivLink: str | None = omit_none()  # noqa: N815 -- alphaXiv 线协议键名


class DiscoverOverviewResponse(BaseModel):
    """``GET /api/discover/overview/{arxiv_id}`` 响应。"""

    available: bool
    lang: str | None = omit_none()
    arxiv_id: str | None = omit_none()
    alphaxiv_url: str | None = omit_none()
    title: str | None = omit_none()
    abstract: str | None = omit_none()
    summary: AxSummary | None = None
    overview: str | dict[str, Any] | None = None
    citations: list[AxCitation] | None = None


__all__ = [
    "FEED_INTERVALS",
    "FEED_SORTS",
    "AxCitation",
    "AxSummary",
    "Chart",
    "DiscoverCategory",
    "DiscoverHit",
    "DiscoverOverviewResponse",
    "DiscoverTopic",
    "FeedInterval",
    "FeedSort",
    "Trouble",
]
