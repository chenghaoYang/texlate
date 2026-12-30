"""论文库分组、已读标记、双语章节索引和按需摘要的请求与响应。"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from texlate.server.schemas.art import Hue  # noqa: TC001 -- pydantic 运行时需要

#: 读到什么程度：从没打开过、打开过但还不算在读、在读、读完了
ReadState = Literal["unopened", "glanced", "reading", "finished"]


class LibraryAction(BaseModel):
    """一次论文库编辑。``task_id`` 与 ``task_ids`` 合并生效。

    ``move`` 移回未分组时显式传入空的 ``group_id``；``forget`` 撤回归类决定，
    论文重新得到建议。``create`` 带 ``group_id`` 时原样恢复刚删除的分组。
    ``unmark`` 撤回已读或未读的标记，重新按阅读位置判断。
    """

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    action: Literal[
        "create",
        "rename",
        "color",
        "arrange",
        "delete",
        "move",
        "dismiss",
        "forget",
        "read",
        "unread",
        "unmark",
        "enrich",
    ]
    task_id: str | None = None
    task_ids: list[str] = Field(default_factory=list, max_length=5000)
    group_id: str | None = Field(None, max_length=64)
    group_ids: list[str] = Field(default_factory=list, max_length=1000)
    name: str | None = Field(None, min_length=1, max_length=80)
    hue: Hue | None = None


class LibraryGroup(BaseModel):
    """用户创建的分组。``hue`` 是主题色相，今日与星图里同一方向用同一颜色。"""

    id: str
    name: str
    hue: int


class LibraryPlace(BaseModel):
    """上次读到的位置：正在看的一栏的页码、全文进度与所在章节。"""

    page: int
    fraction: float
    section: str


class LibrarySection(BaseModel):
    """标题及当前章节首个可定位的译块，没有目标时 seq 为空。"""

    title: str
    original: str
    level: int
    seq: int | None


class LibrarySuggestion(BaseModel):
    """已有分组或重复出现的主题，不改变论文归属。"""

    name: str
    group_id: str | None
    reason: str


class LibraryStanding(BaseModel):
    """一篇论文归在哪里、读到哪里。用户能改的只有这几项。

    ``decided`` 表示用户已决定过归属，包括明确留在未分组。``reading`` 是整篇论文读到什么
    程度，几个译本合在一起算；``place`` 是这个译本上次读到的地方。``marked`` 表示已读或
    未读是用户亲手标的，没有标过的按阅读记录判断。
    """

    model_config = ConfigDict(json_schema_serialization_defaults_required=True)

    group_id: str | None = None
    decided: bool = False
    reading: ReadState = "unopened"
    place: LibraryPlace | None = None
    marked: bool = False


class LibraryPaper(LibraryStanding):
    """每个译本保留独立的摘要、关键词及段落定位；还没整理到的论文只有归类与已读。

    从 ``nick`` 往下的字段不随译本固定，由接口按当前状态填入：``nick``、``short`` 与
    ``short_zh`` 是这篇论文的名字和短称呼，同 ``PaperCard``；``takeaway`` 是当前原文的
    精读结论。
    """

    suggestion: LibrarySuggestion | None = None
    title_zh: str = ""
    abstract: str = ""
    abstract_original: str = ""
    sections: list[LibrarySection] = []
    keywords: list[str] = []
    nick: str = ""
    short: str = ""
    short_zh: str = ""
    summary: str = ""
    enriched: bool = False
    takeaway: str = ""
    pages: int = 0


class LibraryResponse(BaseModel):
    """论文信息以任务 ID 为键，同一 arXiv 论文的不同译本共享分组。

    ``pending`` 是还没整理的篇数，大于零时再读一次，会接着整理剩下的。
    """

    groups: list[LibraryGroup]
    papers: dict[str, LibraryPaper]
    pending: int


class LibraryChange(BaseModel):
    """一次编辑之后变了的部分。

    ``papers`` 只含这次编辑涉及的论文，连同它们的其他译本和在「最近删除」里的；删除
    分组时是组里的全部论文，撤销时据此还原。``suggestions`` 是重新得出的分组建议，
    没有列出的论文就是没有建议；整个为空表示建议没有变。
    """

    groups: list[LibraryGroup]
    papers: dict[str, LibraryStanding]
    suggestions: dict[str, LibrarySuggestion] | None
