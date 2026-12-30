"""单篇精读接口模型：骨架固定的几节，每节由统一的内容块组成。"""

from __future__ import annotations

from typing import Final, Literal, get_args

from pydantic import BaseModel, ConfigDict, Field

from texlate.server.schemas.blocks import Block  # noqa: TC001 -- pydantic 运行时需要
from texlate.server.schemas.explore import AskTurn, PaperCard  # noqa: TC001 -- 同上

SectionName = Literal[
    "claim", "numbers", "method", "evidence", "formula", "trust", "related"
]
#: 各节的固定顺序：结论、关键数字、方法、证据、公式或小模型、可信度、库内关联
SECTIONS: Final[tuple[SectionName, ...]] = get_args(SectionName)

InsightStatus = Literal["queued", "running", "done", "stopped", "error"]
InsightSource = Literal["ready", "pending", "failed", "missing", "newer"]


class _Out(BaseModel):
    """响应模型：带默认值的字段也总会返回，前端类型因此不必判空。"""

    model_config = ConfigDict(json_schema_serialization_defaults_required=True)


class InsightSection(_Out):
    """一节及其内容块。"""

    name: SectionName
    blocks: list[Block]


class InsightReading(_Out):
    """一次精读。

    ``sections`` 逐块增加，没写到或不适用的小节不出现。``stage`` 是正在做的事：
    ``text`` 提取原文与挑选相近论文，``reading`` 等助手读完，``writing`` 逐块撰写，
    此时 ``writing`` 是正在写的那一节，取自助手已经输出的内容，不是推测。
    ``thought`` 是动笔前已经想了多少词元，由助手估计；不是每种助手都报。
    ``started_at`` 从轮到这篇时算起，不含排队；``first_at`` 是写好第一块的时刻，
    停下后接着写的没有。
    ``unread`` 是没有可读文字的页，``dropped`` 是没通过原文核对而去掉的处数，正文里没找到
    出处的不算，那些留在原处，``found`` 为假。``garbled`` 是助手写得不合格式、没能显示的
    处数，与依据无关。
    ``legacy`` 表示由早期的纯文字精读转换而来。
    """

    status: InsightStatus
    stage: Literal["", "text", "reading", "writing"] = ""
    writing: SectionName | None = None
    thought: int = 0
    sections: list[InsightSection] = Field(default_factory=list)
    followups: list[str] = Field(default_factory=list)
    pages: int = 0
    unread: list[int] = Field(default_factory=list)
    abstract_only: bool = False
    dropped: int = 0
    garbled: int = 0
    error: str = ""
    agent: str = ""
    model: str = ""
    started_at: float = 0
    first_at: float | None = None
    finished_at: float | None = None
    legacy: bool = False


class InsightPace(_Out):
    """所选助手写一篇通常要几秒，取这台电脑上最近几篇的中位数，没有时用开发时测得的。

    ``first`` 到出现第一块为止，``whole`` 到全部写完。
    """

    first: float
    whole: float


class InsightKept(_Out):
    """重写时换下来、还留着的那一份：谁写的、什么时候写成的。早期的文字版没有记时间。"""

    agent: str
    finished_at: float | None
    legacy: bool


class InsightState(_Out):
    """一篇论文当前原文的精读，供前端轮询；译文重译过不影响它。

    ``reading`` 是最近一次写完的；``draft`` 是进行中、被停止或失败的这一次，写完后
    取代前者，换下来的那份见 ``previous``，可以换回去。``ahead`` 是排队时前面还有几篇。
    ``papers`` 含当前论文与正文提到的论文。
    ``pace`` 在还没写过、只有早期的文字版或正在写时给出；所选助手没有可参考的用时时为空。
    ``source`` 是有没有原文 PDF 可读：``pending`` 还在翻译，译完就有；``failed`` 翻译
    没成；``missing`` 是这一类来源本来就没有；``newer`` 是存档由更新版本的程序写成，
    这里读不懂，也不会改动。不是 ``ready`` 时不能写，也不能追问。
    """

    reading: InsightReading | None
    previous: InsightKept | None
    draft: InsightReading | None
    thread: list[AskTurn]
    papers: dict[str, PaperCard]
    source: InsightSource
    ahead: int = 0
    pace: InsightPace | None = None


class InsightRequest(BaseModel):
    """对一篇论文的操作。

    ``analyze`` 接着写没写完的，重写到一半的也算；已经写完的不动。``refresh`` 从头
    重写，写完前保留旧的。``restore`` 换成 ``finished_at`` 那时写成的一份，换下来的照样
    留着，可以再换回来；已经是它时不变。``ask`` 追问，不要求先有精读。``stop`` 与
    ``stop_answer`` 分别停止精读和回答，已收到的内容保留；重写停下，或没写成又不想要了，
    都退回旧的。
    """

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    action: Literal["analyze", "refresh", "restore", "ask", "stop", "stop_answer"]
    question: str = Field("", max_length=2000)
    finished_at: float | None = None


class InsightBrief(_Out):
    """精读列表中的一行；``written`` 是这一次已写好的小节数。

    ``agent``、``error`` 与 ``finished_at`` 说的是最近一次，哪怕是没写成的重写，这时
    其余各项仍是写完的那一份。
    """

    status: InsightStatus
    agent: str
    written: int
    takeaway: str
    error: str
    questions: int
    legacy: bool
    finished_at: float | None


class InsightIndex(_Out):
    """全部有精读或正在精读的论文，键为任务 ID；``abreast`` 是最多同时写几篇。"""

    papers: dict[str, InsightBrief]
    pace: InsightPace | None
    abreast: int


class InsightBatchRequest(BaseModel):
    """对多篇论文做同一件事；没有原文 PDF 的跳过。``refresh`` 从头重写。"""

    model_config = ConfigDict(extra="forbid")

    action: Literal["analyze", "refresh", "stop"]
    tasks: list[str] = Field(min_length=1, max_length=500)


__all__ = [
    "SECTIONS",
    "InsightBatchRequest",
    "InsightBrief",
    "InsightIndex",
    "InsightKept",
    "InsightPace",
    "InsightReading",
    "InsightRequest",
    "InsightSection",
    "InsightSource",
    "InsightState",
    "InsightStatus",
    "SectionName",
]
