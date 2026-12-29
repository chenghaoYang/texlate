"""提问对话的存档：一段对话一个文件，连同接着写和追问时还要用的材料。"""

from __future__ import annotations

import time
from typing import TYPE_CHECKING, Any, Final, Literal

from pydantic import BaseModel, Field, model_validator

from texlate.server.explore.blockio import skip_unreadable
from texlate.server.explore.extract import Evidence  # noqa: TC001 -- 模型字段
from texlate.server.explore.plan import Plan  # noqa: TC001 -- 模型字段
from texlate.server.schemas.explore import (
    AskSummary,
    AskThread,
    AskTurn,
    PaperCard,
)

if TYPE_CHECKING:
    from texlate.server.schemas.common import AgentName

_LIVE: Final = ("queued", "running")
_BROKEN_OFF: Final = ("stopped", "error")
#: 删掉的对话留这么久，期间可以恢复
KEPT: Final = 30 * 86400
FOLDER: Final = "asks"


class Reading(BaseModel):
    """为一个问题读过的一篇论文。

    ``pages`` 是读了正文的哪几页，空的表示只用了摘要或已有的精读；``note`` 是读的人写的
    小结，说这篇怎样回答问题。
    """

    paper: str
    pages: list[int] = Field(default_factory=list)
    quotes: list[Evidence] = Field(default_factory=list)
    note: str = ""


class Work(BaseModel):
    """一轮回答背后的材料。

    界面不需要，但停下后接着写、下一轮追问都从这里取，不必重读论文。``scope`` 是读者
    给这一问限定的论文；``readings`` 与 ``found`` 的键是论文键；``spent`` 是停下之前
    已经用掉的秒数。
    """

    scope: list[str] = Field(default_factory=list)
    web: bool = True
    plan: Plan | None = None
    readings: dict[str, Reading] = Field(default_factory=dict)
    #: 从 arXiv 找来的论文；``searched`` 为真表示已经查过，不必再查
    found: dict[str, PaperCard] = Field(default_factory=dict)
    searched: bool = False
    spent: float = 0


class Record(BaseModel):
    """一段对话的存档；``work`` 与 ``talk.turns`` 一一对应。

    ``names`` 是读者对各篇论文的叫法，整段对话都照着叫。
    """

    talk: AskThread
    work: list[Work] = Field(default_factory=list)
    names: dict[str, str] = Field(default_factory=dict)
    deleted_at: float | None = None

    @model_validator(mode="before")
    @classmethod
    def _keep_what_still_reads(cls, raw: Any) -> Any:  # noqa: ANN401 -- 任意 JSON 值
        """块的格式以后会变；读不懂的块跳过，不因此丢掉整段对话。"""
        skip_unreadable(raw)
        return raw

    @property
    def summary(self) -> AskSummary:
        """对话列表里的一行；还有没答完的就显示它的状态。"""
        turns = self.talk.turns
        unfinished = [turn.status for turn in turns if turn.status in _LIVE]
        return AskSummary(
            id=self.talk.id,
            title=self.talk.title,
            turns=len(turns),
            status=unfinished[0] if unfinished else turns[-1].status,
            updated_at=self.talk.updated_at,
        )

    def add(self, question: str, *, scope: list[str], web: bool) -> None:
        """追加一轮，排队等着回答；重问停下或失败的同一个问题时就地重答。"""
        work, self.talk.scope = Work(scope=scope, web=web), scope
        turn = AskTurn(
            question=question,
            status="queued",
            steps=[],
            blocks=[],
            followups=[],
            started_at=time.time(),
        )
        for index in reversed(range(len(self.talk.turns))):
            old = self.talk.turns[index]
            if old.question == question and old.status in _BROKEN_OFF:
                self.talk.turns[index], self.work[index] = turn, work
                break
        else:
            self.talk.turns.append(turn)
            self.work.append(work)
        self.touch()

    def reopen(self) -> bool:
        """让停下或失败的最后一轮重新排队，写好的块和读过的论文都留着。"""
        turn = self.talk.turns[-1]
        if turn.status not in _BROKEN_OFF:
            return False
        turn.status, turn.error = "queued", ""
        turn.steps = [step for step in turn.steps if step.state == "done"]
        turn.started_at, turn.finished_at = time.time(), None
        self.touch()
        return True

    def begin(self, agent: AgentName) -> int:
        """开始最早排队的一轮，返回它是第几轮；接着答时用时从上次累计，停着的不算。"""
        turns = self.talk.turns
        index = next(n for n, turn in enumerate(turns) if turn.status == "queued")
        turn = turns[index]
        turn.status, turn.agent = "running", agent
        turn.started_at = time.time() - self.work[index].spent
        self.touch()
        return index

    def finish(
        self,
        index: int,
        status: Literal["done", "error", "stopped"],
        error: str = "",
        *,
        at: float | None = None,
    ) -> None:
        """记下一轮在 ``at`` 时的结局；没做完的步骤不留在清单里。"""
        turn, now = self.talk.turns[index], at or time.time()
        if turn.status == "running":
            self.work[index].spent = now - turn.started_at
        turn.steps = [step for step in turn.steps if step.state != "running"]
        turn.status, turn.error, turn.finished_at = status, error, now

    def halt(self, at: float | None = None) -> bool:
        """把没答完的都记为在 ``at`` 时停下，写好的内容保留；没有这样的就返回假。"""
        turns = self.talk.turns
        live = [n for n, turn in enumerate(turns) if turn.status in _LIVE]
        for index in live:
            self.finish(index, "stopped", at=at)
        return bool(live)

    def touch(self) -> None:
        """记下最近一次变化的时间。"""
        self.talk.updated_at = time.time()


__all__ = ["FOLDER", "KEPT", "Reading", "Record", "Work"]
