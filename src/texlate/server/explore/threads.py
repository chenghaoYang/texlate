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
    from collections.abc import Sequence

    from texlate.server.schemas.common import AgentName

_LIVE: Final = ("queued", "running")
_BROKEN_OFF: Final = ("stopped", "error")
#: 删掉的对话留这么久，期间可以恢复
KEPT: Final = 30 * 86400
FOLDER: Final = "asks"


class Reading(BaseModel):
    """为一个问题读过的一篇论文。

    ``pages`` 是读完的几页；``unread`` 是分给了助手、却没有读完的几页，接着答时补读。
    ``note`` 是读的人写的小结，说这篇怎样回答问题。
    """

    paper: str
    pages: list[int] = Field(default_factory=list)
    unread: list[int] = Field(default_factory=list)
    quotes: list[Evidence] = Field(default_factory=list)
    note: str = ""

    @property
    def studied(self) -> bool:
        """细读过正文，没有读完的也算；只用了摘要或已有精读的不算。"""
        return bool(self.pages or self.unread)


class Work(BaseModel):
    """一轮回答背后的材料。

    界面不需要，但停下后接着写、下一轮追问都从这里取，不必重读论文。``scope`` 是读者
    给这一问限定的论文，不在库里的以 ``arxiv:`` 开头；``readings`` 与 ``found`` 的键是
    论文键；``spent`` 是停下之前已经用掉的秒数。
    """

    scope: list[str] = Field(default_factory=list)
    web: bool = True
    plan: Plan | None = None
    readings: dict[str, Reading] = Field(default_factory=dict)
    #: 用到的库外论文；``searched`` 为真表示已经查过 arXiv，不必再查
    found: dict[str, PaperCard] = Field(default_factory=dict)
    searched: bool = False
    spent: float = 0
    #: 重问时换下的那一轮；新的一块还没写出来以前，读者看到的仍是它的内容
    former: Former | None = None


class Former(BaseModel):
    """没答完就被重问的一轮，新的什么都没写出来时照原样放回去。"""

    turn: AskTurn
    work: Work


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

    def add(
        self,
        question: str,
        *,
        scope: Sequence[str],
        web: bool,
        missing: Sequence[str] = (),
    ) -> None:
        """在最后加一轮，排队等着回答；``missing`` 是读者选了但用不上的论文。

        重问停下或失败的同一个问题时，原来那一轮让位给这一轮；它写好的半份先留着，等
        新的写出第一块再换掉。
        """
        work, self.talk.scope = Work(scope=[*scope], web=web), [*scope]
        turn = AskTurn(
            question=question,
            status="queued",
            steps=[],
            blocks=[],
            followups=[],
            missing=[*missing],
            started_at=time.time(),
        )
        broken_off = [
            old
            for old in self.talk.turns
            if old.question == question and old.status in _BROKEN_OFF
        ]
        if broken_off:
            place = self.place(broken_off[-1])
            former = Former(turn=self.talk.turns.pop(place), work=self.work.pop(place))
            if former.turn.blocks:
                turn.blocks, work.former = former.turn.blocks, former
        self.talk.turns.append(turn)
        self.work.append(work)
        self.touch()

    def place(self, turn: AskTurn) -> int:
        """这一轮排在第几，从 0 起；重问会移走前面的，所以每次现找。"""
        return next(n for n, other in enumerate(self.talk.turns) if other is turn)

    @property
    def broken_off(self) -> bool:
        """最后一轮停下了或者失败了，可以接着答。"""
        return self.talk.turns[-1].status in _BROKEN_OFF

    def reopen(self) -> None:
        """让停下或失败的最后一轮重新排队，写好的块和读过的论文都留着。"""
        turn = self.talk.turns[-1]
        turn.status, turn.error = "queued", ""
        turn.steps = [step for step in turn.steps if step.state == "done"]
        turn.started_at, turn.finished_at = time.time(), None
        self.touch()

    def begin(self, agent: AgentName) -> AskTurn:
        """开始并返回最早排队的一轮；接着答时用时从上次累计，停着的不算。"""
        turn = next(turn for turn in self.talk.turns if turn.status == "queued")
        turn.status, turn.agent = "running", agent
        turn.started_at = time.time() - self.work[self.place(turn)].spent
        self.touch()
        return turn

    def finish(
        self,
        turn: AskTurn,
        status: Literal["done", "error", "stopped"],
        error: str = "",
        *,
        at: float | None = None,
    ) -> None:
        """记下一轮在 ``at`` 时的结局；没做完的步骤不留在清单里。"""
        place, now = self.place(turn), at or time.time()
        work = self.work[place]
        if turn.status == "running":
            work.spent = now - turn.started_at
        turn.steps = [step for step in turn.steps if step.state != "running"]
        turn.finished_at = now
        if work.former:
            turn, self.work[place] = work.former.turn, work.former.work
            self.talk.turns[place] = turn
        turn.status, turn.error = status, error

    def halt(self, at: float | None = None) -> bool:
        """把没答完的都记为在 ``at`` 时停下，写好的内容保留；没有这样的就返回假。"""
        live = [turn for turn in self.talk.turns if turn.status in _LIVE]
        for turn in live:
            self.finish(turn, "stopped", at=at)
        return bool(live)

    def touch(self) -> None:
        """记下最近一次变化的时间。"""
        self.talk.updated_at = time.time()


__all__ = ["FOLDER", "KEPT", "Reading", "Record", "Work"]
