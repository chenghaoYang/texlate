"""探索接口模型：兴趣画像、今日刊、星图、提问与论文原图。

论文键统一写作 ``task:<任务 ID>``（库内）或 ``arxiv:<编号>``（库外），
各接口只传键，名片集中放在响应的 ``papers`` 字典里。
"""

from __future__ import annotations

from typing import Final, Literal

from pydantic import BaseModel, ConfigDict, Field, computed_field

from texlate.server.explore.excerpt import nickname, short_title
from texlate.server.schemas.art import Art, art_of
from texlate.server.schemas.blocks import (  # noqa: TC001 -- pydantic 运行时需要
    Block,
    Cite,
)
from texlate.server.schemas.common import AgentName  # noqa: TC001 -- 同上

ReasonKind = Literal[
    "theme", "cocited", "similar", "trending", "fresh", "feedback", "bridge", "contrast"
]


class _Out(BaseModel):
    """响应模型：带默认值的字段也总会返回，前端类型因此不必判空。"""

    model_config = ConfigDict(json_schema_serialization_defaults_required=True)


class Job(_Out):
    """后台作业进度。``stage`` 是可直接展示的当前动作，``progress`` 取 0 到 1。"""

    status: Literal["idle", "running", "error"] = "idle"
    stage: str = ""
    progress: float = 0
    error: str = ""


class Reason(_Out):
    """推荐理由；``papers`` 是支撑它的论文键，``quote`` 是其中第一篇里的原话。

    原话按界面语言给出，中文取自译文；没有合适的句子时为空。
    """

    kind: ReasonKind
    text: str
    papers: list[str] = Field(default_factory=list)
    quote: str = ""


class PaperCard(_Out):
    """论文名片。空串或空值表示未知，前端不得据此推断。

    ``nick`` 是论文的名字，不分语言，如 LiteFrame、CLIP，没有名字时为空。放不下整个
    题目的地方用 ``short`` 或 ``short_zh``：有名字时就是名字，没有时是题目里能单独看懂
    的一截，不带省略号。
    """

    key: str
    arxiv_id: str = ""
    task_id: str = ""
    title: str
    title_zh: str = ""
    authors: list[str] = Field(default_factory=list)
    org: str = ""
    published: str = ""
    summary: str = ""
    abstract: str = ""
    topics: list[str] = Field(default_factory=list)
    views: int | None = None
    likes: int | None = None
    stars: int | None = None
    citations: int | None = None
    image: str = ""
    reasons: list[Reason] = Field(default_factory=list)
    match: float = 0
    saved: bool = False
    seen: bool = False

    @computed_field
    @property
    def art(self) -> Art:
        """没有首页图时使用的封面图案。"""
        return art_of(self.key, " ".join((self.title, *self.topics)))

    @computed_field
    @property
    def nick(self) -> str:
        """论文的名字。"""
        return nickname(self.title)

    @computed_field
    @property
    def short(self) -> str:
        """英文界面的短称呼。"""
        return short_title(self, "en")

    @computed_field
    @property
    def short_zh(self) -> str:
        """中文界面的短称呼。"""
        return short_title(self, "zh")


class CoverValue(_Out):
    """封面上的一级台阶。``label`` 说这是谁或多大规模，``shown`` 是论文里的写法。

    ``cite`` 是表里写着它的那一行，几级可以是同一处；都核对过，``found`` 与 ``numbers``
    总为真，``page`` 总有。
    """

    label: str
    value: float = Field(ge=0)
    shown: str
    lead: bool = False
    cite: Cite


class Beside(_Out):
    """和台阶对照的另一组数，单位、个数、次序都与 ``Story.values`` 一致。

    ``shown`` 是标题那一级对应的写法。每个数的出处就是同一级 ``CoverValue`` 的那一处。
    """

    label: str
    values: list[float]
    shown: str


class Story(_Out):
    """今日刊的一则故事；``by`` 说明由本机规则编排还是模型撰写。

    ``values`` 是标题里那个数所在的一组，取自论文的同一张表，单位相同，从零起线性画；
    恰有一个 ``lead``，就是标题说的那个。没有这样一组数时为空，封面照常画。
    """

    id: str
    format: Literal["cover", "thread", "versus", "gap", "number", "question", "primer"]
    kicker: str
    title: str
    dek: str
    minutes: int = 3
    art: Art
    papers: list[str]
    blocks: list[Block] = Field(default_factory=list)
    values: list[CoverValue] = Field(default_factory=list, max_length=6)
    beside: Beside | None = None
    by: Literal["local", "agent"] = "local"


class Shelf(_Out):
    """一排同因推荐。"""

    id: str
    kind: ReasonKind
    title: str
    note: str = ""
    papers: list[str]


class Edition(_Out):
    """一期今日刊。``agent`` 为空表示本期完全由本机规则编排。"""

    date: str
    lang: str
    headline: str
    intro: str = ""
    stories: list[Story]
    shelves: list[Shelf]
    papers: dict[str, PaperCard]
    built_at: float
    agent: str = ""
    model: str = ""
    sources: list[str] = Field(default_factory=list)


class TodayState(_Out):
    """今日刊与编辑作业状态；``consent`` 为真表示用户已允许每天自动编辑。"""

    edition: Edition | None
    dates: list[str]
    consent: bool
    agent: AgentName
    job: Job


class TodayAction(BaseModel):
    """重新编排：``local`` 只跑本机规则，``agent`` 交给所选本机助手撰写。

    ``consent`` 为真就是允许每天撰写，今天的也马上写，已经写好的不重写；为假只停止每天撰写。
    省略时是要它换一批题目重写，得先允许过。``agent`` 换由谁来写，一并存进设置。
    """

    model_config = ConfigDict(extra="forbid")

    mode: Literal["local", "agent"] = "agent"
    consent: bool | None = None
    agent: AgentName | None = None


class Month(_Out):
    """某月投稿数，``month`` 形如 ``2026-07``。"""

    month: str
    count: int


class Theme(_Out):
    """一个研究兴趣。

    ``queries`` 是会发往 alphaXiv 与 arXiv 的通用检索词；``trend`` 在没有月度投稿
    统计时为空，表示还不知道；``tuned`` 为真时 ``weight`` 是用户定的，否则随论文库变。
    """

    id: str
    name: str
    name_en: str = ""
    summary: str = ""
    keywords: list[str] = Field(default_factory=list)
    queries: list[str] = Field(default_factory=list)
    questions: list[str] = Field(default_factory=list)
    weight: float
    tuned: bool = False
    trend: Literal["new", "rising", "steady", "fading"] | None = None
    pinned: bool = False
    muted: bool = False
    hue: int
    papers: list[str] = Field(default_factory=list)
    months: list[Month] = Field(default_factory=list)


class Signals(_Out):
    """画像所用的本机信号数量。"""

    papers: int = 0
    insights: int = 0
    groups: int = 0
    opened: int = 0
    saved: int = 0
    feedback: int = 0


class Profile(_Out):
    """兴趣画像。用户的固定、静音、权重与改名优先于自动结果。"""

    themes: list[Theme]
    papers: dict[str, PaperCard]
    signals: Signals
    updated_at: float
    agent: str = ""
    model: str = ""
    job: Job


class ProfileAction(BaseModel):
    """编辑画像；``rebuild`` 重新归纳兴趣。"""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    action: Literal[
        "weight", "pin", "unpin", "mute", "unmute", "rename", "add", "remove", "rebuild"
    ]
    theme_id: str = ""
    name: str = Field("", max_length=60)
    weight: float | None = Field(None, ge=0, le=1)


class FeedbackRequest(BaseModel):
    """对论文的反馈。``key`` 与 ``keys`` 合并生效，几篇一起时是同一种反馈。

    ``open`` 只记打开，不改变显示，``undo`` 收回上一次多推或少推。
    """

    model_config = ConfigDict(extra="forbid")

    key: str = ""
    keys: list[str] = Field(default_factory=list, max_length=5000)
    signal: Literal["open", "save", "unsave", "more", "less", "undo", "hide", "unhide"]


class SavedPapers(_Out):
    """稍后读列表，最近保存的在前。"""

    papers: list[PaperCard]


class RelatedPaper(_Out):
    """有关的一篇，多半在库里，也可以是保存过的库外论文。

    ``reason`` 里的「它」指正在看的那篇。
    """

    paper: PaperCard
    reason: Reason


class PaperDetail(_Out):
    """论文速览：名片、有关的论文与外部链接。

    名片上的理由提到的论文都在 ``related`` 里。库外论文的摘要有中文时给中文；还没有
    取到时 ``note`` 用一整句话说明原因，平时为空。
    """

    paper: PaperCard
    related: list[RelatedPaper]
    links: dict[str, str]
    note: str = ""


class AtlasNode(_Out):
    """星图节点。``x``、``y`` 是按内容相似度给出的初始位置，范围约 -1 到 1。"""

    key: str
    kind: Literal["library", "cited", "candidate"]
    cluster: str
    x: float
    y: float
    size: float
    year: float | None = None
    keywords: list[str] = Field(default_factory=list)


class AtlasEdge(_Out):
    """节点关系，``note`` 是一句完整的说明。

    ``cites``、``extends`` 与 ``applies`` 有方向：由 source 引用、延伸或应用 target。
    后三种由助手标注，``evidence`` 是核对过的原句：两篇各有一句，或者是一篇引用另一篇时
    自己写的那句。两样都没有时，说明以「推断」开头。
    """

    source: str
    target: str
    kind: Literal["cites", "cocited", "similar", "extends", "contrasts", "applies"]
    weight: float
    note: str = ""
    evidence: list[Cite] = Field(default_factory=list)


class AtlasCluster(_Out):
    """一片星群。"""

    id: str
    name: str
    summary: str = ""
    hue: int
    keywords: list[str] = Field(default_factory=list)


class AtlasGap(_Out):
    """两片星群之间值得追的空白；``question`` 可直接送去提问。

    ``papers`` 是两侧的代表论文，先左后右，每侧一到两篇。助手写的还有 ``evidence``，是
    两侧核对过的原句；程序找出来的没有。
    """

    id: str
    title: str
    text: str
    clusters: list[str]
    question: str
    papers: list[str] = Field(default_factory=list)
    evidence: list[Cite] = Field(default_factory=list)


class Atlas(_Out):
    """一张研究星图。"""

    nodes: list[AtlasNode]
    edges: list[AtlasEdge]
    clusters: list[AtlasCluster]
    gaps: list[AtlasGap]
    papers: dict[str, PaperCard]
    built_at: float
    agent: str = ""
    model: str = ""


class AtlasState(_Out):
    """星图，和正在进行的重画或标注。"""

    atlas: Atlas | None
    job: Job


class AtlasAction(BaseModel):
    """``refresh`` 在本机重摆；``annotate`` 请所选助手写各片星群的概述、关系和空白。"""

    model_config = ConfigDict(extra="forbid")

    action: Literal["refresh", "annotate"]


class AskQuote(_Out):
    """读论文时摘到的一处原文；``says`` 说它讲了什么，``at`` 是它的位置，如 ``表 2``。"""

    says: str
    at: str = ""
    cite: Cite


class AskStep(_Out):
    """回答过程中的一步；``quotes`` 是这一步摘到的原文，摘到一处加一处。"""

    label: str
    detail: str = ""
    state: Literal["running", "done", "error"]
    quotes: list[AskQuote] = Field(default_factory=list)


class AskTurn(_Out):
    """一轮问答；``blocks`` 随模型输出逐块增加。

    ``missing`` 是读者为这一问选了、却没有用上的论文：已经从库里删掉，或者是库外的而没有
    取到摘要。``dropped`` 是图表里查不到依据而去掉的处数，正文里没找到出处的不算，那些
    留在原处，``found`` 为假。``garbled`` 是助手写得不合格式、没能显示的处数，与依据
    无关；已经在原处说明了的图不再计。
    """

    question: str
    status: Literal["queued", "running", "done", "error", "stopped"]
    steps: list[AskStep]
    blocks: list[Block]
    followups: list[str]
    missing: list[str] = Field(default_factory=list)
    dropped: int = 0
    garbled: int = 0
    error: str = ""
    agent: str = ""
    model: str = ""
    started_at: float
    finished_at: float | None = None


class AskThread(_Out):
    """一段对话。``scope`` 为空时从全库挑选相关论文。"""

    id: str
    title: str
    scope: list[str]
    turns: list[AskTurn]
    papers: dict[str, PaperCard]
    updated_at: float


#: 一问最多限定这么多篇论文
SCOPE_LIMIT: Final = 12


class AskRequest(BaseModel):
    """提问；带 ``thread_id`` 即为追问。

    ``scope`` 是限定的论文；库外的 arXiv 论文写作 ``arxiv:<编号>``，只读它的摘要。
    """

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    question: str = Field(min_length=1, max_length=2000)
    thread_id: str = ""
    scope: list[str] = Field(default_factory=list, max_length=SCOPE_LIMIT)
    web: bool = True


class AskSummary(_Out):
    """对话列表中的一行。

    ``unreadable`` 是存档读不出来的一段，没有题目；打开它会说明原因，存档原样留着。
    """

    id: str
    title: str
    turns: int
    status: Literal["queued", "running", "done", "error", "stopped", "unreadable"]
    updated_at: float


class AskSuggestion(_Out):
    """一条可以直接问的问题；``papers`` 是它讲的几篇，照原样作为提问的范围。"""

    question: str
    papers: list[str]


class AskIdeas(_Out):
    """按论文库现状准备的提问建议；``papers`` 是建议里提到的名片，库外的也在。"""

    suggestions: list[AskSuggestion]
    papers: dict[str, PaperCard]


class AskList(AskIdeas):
    """全部对话，附上就全库问的建议。"""

    threads: list[AskSummary]


class FigureImage(_Out):
    """图中的一张子图。"""

    url: str
    width: int
    height: int


class PaperFigure(_Out):
    """论文原图与双语图注。

    ``id`` 可以长期保存，重新翻译或补进别的图都不会变。``label`` 只有编号（``3``、``A1``），没有编号时为空；图注里的公式写作
    ``$…$``。``seq`` 是图注自己的译块序号，``after_seq`` 是正文中位于图之前的
    译块序号。``images`` 至少一张，各子图分别列出。
    """

    id: str
    label: str
    caption: str
    caption_zh: str
    seq: int | None
    after_seq: int | None
    images: list[FigureImage]


class PaperFigures(_Out):
    """一篇论文的全部可用原图。"""

    figures: list[PaperFigure]


__all__ = [
    "SCOPE_LIMIT",
    "AskIdeas",
    "AskList",
    "AskQuote",
    "AskRequest",
    "AskStep",
    "AskSuggestion",
    "AskSummary",
    "AskThread",
    "AskTurn",
    "Atlas",
    "AtlasAction",
    "AtlasCluster",
    "AtlasEdge",
    "AtlasGap",
    "AtlasNode",
    "AtlasState",
    "Edition",
    "FeedbackRequest",
    "FigureImage",
    "Job",
    "Month",
    "PaperCard",
    "PaperDetail",
    "PaperFigure",
    "PaperFigures",
    "Profile",
    "ProfileAction",
    "Reason",
    "ReasonKind",
    "RelatedPaper",
    "SavedPapers",
    "Shelf",
    "Signals",
    "Story",
    "Theme",
    "TodayAction",
    "TodayState",
]
