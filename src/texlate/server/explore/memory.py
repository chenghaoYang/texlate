"""用户在探索里留下的东西：对方向的设置、对论文的反馈与稍后读。

这里只有存盘的数据和对它的直接修改，怎样影响方向与排序见 ``profile`` 和 ``rank``。
两份文档都只存在本机的 ``explore/`` 目录里。
"""

from __future__ import annotations

import math
import time
from contextlib import suppress
from typing import TYPE_CHECKING, Final, Literal

from pydantic import BaseModel, Field, ValidationError, field_validator

from texlate.server.library_index import title_key
from texlate.server.schemas.explore import (  # noqa: TC001 -- pydantic 运行时需要
    Month,
    PaperCard,
)

if TYPE_CHECKING:
    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.sources import Sources

#: ``undo`` 收回上一次「多推」或「少推」
Signal = Literal["open", "save", "unsave", "more", "less", "undo", "hide", "unhide"]

#: 只点开过、没有别的表示的论文，记住最近的这么多篇
_OPENED: Final = 400


class Direction(BaseModel):
    """一个方向里需要长期记住的部分；空值表示用户没动过，以自动结果为准。"""

    hue: int | None = None
    name: str = ""
    weight: float | None = None
    pinned: bool = False
    muted: bool = False
    removed: bool = False
    #: 用户自己新增的方向，不来自分组，也不是自动归出的
    custom: bool = False
    #: 以下由所选助手归纳，用户改名后仍以用户的为准
    title: str = ""
    title_en: str = ""
    summary: str = ""
    keywords: list[str] = Field(default_factory=list)
    questions: list[str] = Field(default_factory=list)
    queries: list[str] = Field(default_factory=list)
    #: 近月投稿量，以及它是用哪些检索词、在哪一天统计的
    months: list[Month] = Field(default_factory=list)
    counted: str = ""


class ProfileState(BaseModel):
    """``explore/profile.json``：各方向的设置与归纳结果，键为方向 id。"""

    directions: dict[str, Direction] = Field(default_factory=dict)
    updated_at: float = 0
    agent: str = ""
    model: str = ""

    def wanted(self) -> dict[str, str]:
        """用户自己新增、还留着的方向：id 到名字。"""
        return {
            tid: each.name
            for tid, each in self.directions.items()
            if each.custom and not each.removed
        }


class Reaction(BaseModel):
    """用户对一篇论文的全部反应；``theme`` 是当时所属的方向。"""

    card: PaperCard
    theme: str = ""
    #: 多推为正，少推为负；``before`` 是上一次表态以前的
    taste: float = 0
    before: float = 0
    hidden: bool = False
    opened_at: float = 0
    saved_at: float = 0
    at: float = 0

    @property
    def pull(self) -> float:
        """这篇论文说明的偏好，-1 到 1。只点开看过说明不了多少。"""
        kept = 1.0 if self.saved_at else 0.3 if self.opened_at else 0.0
        return self.taste or kept

    @property
    def meant(self) -> bool:
        """用户有过明确的表示，不只是点开看过。"""
        return bool(self.saved_at or self.hidden or self.taste)

    def joined(self, other: Reaction) -> Reaction:
        """同一篇论文在两个键下各有一份：保存与打开都算数，别的以后来的为准。"""
        last = max(self, other, key=lambda mark: mark.at)
        opened = max(self.opened_at, other.opened_at)
        saved = max(self.saved_at, other.saved_at)
        return last.model_copy(update={"opened_at": opened, "saved_at": saved})


class Taste(BaseModel):
    """``explore/taste.json``：对论文的反馈与稍后读，键为论文键。"""

    papers: dict[str, Reaction] = Field(default_factory=dict)

    @field_validator("papers", mode="before")
    @classmethod
    def _legible(cls, found: object) -> object:
        """读不懂的几条单独丢掉，不连累其余的。"""
        if not isinstance(found, dict):
            return found
        kept: dict[object, Reaction] = {}
        for key, mark in found.items():
            with suppress(ValidationError):
                kept[key] = Reaction.model_validate(mark)
        return kept

    def react(self, card: PaperCard, signal: Signal, theme: str) -> None:
        """记下一次反馈；反向的信号即撤销，全部撤销后不留痕迹。"""
        now = self._tick()
        plain = card.model_copy(update={"reasons": [], "match": 0, "seen": False})
        mark = self.papers.setdefault(card.key, Reaction(card=plain))
        mark.card, mark.theme, mark.at = plain, theme or mark.theme, now
        match signal:
            case "open":
                mark.opened_at = now
            case "save" | "unsave":
                mark.saved_at = now if signal == "save" else 0
            case "hide" | "unhide":
                mark.hidden = signal == "hide"
            case "undo":
                mark.taste, mark.before = mark.before, 0
            case _:
                wanted = 1.0 if signal == "more" else -1.0
                if mark.taste != wanted:
                    mark.taste, mark.before = wanted, mark.taste
        if not (mark.opened_at or mark.meant):
            del self.papers[card.key]
        self._forget()

    def _tick(self) -> float:
        """此刻，总比刚记下的晚一点：Windows 的钟十几毫秒才走一格，同一格里也要分得出先后。"""
        now = time.time()
        marks = self.papers.values()
        # 比此刻晚一秒以上的，是钟以前走错了，不跟着它走
        just = [mark.at for mark in marks if now <= mark.at < now + 1]
        return math.nextafter(max(just), math.inf) if just else now

    def _forget(self) -> None:
        """只点开过的留下最近的一批，免得这份记录越用越大。"""
        glanced = [key for key, mark in self.papers.items() if not mark.meant]
        glanced.sort(key=lambda key: self.papers[key].opened_at)
        for key in glanced[:-_OPENED]:
            del self.papers[key]

    def settle(self, corpus: Corpus) -> None:
        """反应跟着论文走：后来入了库就认到库内那篇，移出论文库则退回 arXiv 编号。"""
        owned = corpus.owned()
        for key, mark in list(self.papers.items()):
            if key in corpus.papers:
                continue
            card, away = mark.card, f"arxiv:{mark.card.arxiv_id}"
            home = owned.get(away) or owned.get(title_key(card.title))
            if not home and card.arxiv_id:
                home = away
                mark.card = card.model_copy(update={"key": away, "task_id": ""})
            if home and home != key:
                del self.papers[key]
                other = self.papers.get(home)
                self.papers[home] = mark.joined(other) if other else mark

    def recollect(self, sources: Sources) -> None:
        """反馈时还只知道题目的几篇，换上后来取到的名片。"""
        for key, mark in self.papers.items():
            if key.startswith("arxiv:") and not mark.card.abstract:
                mark.card = sources.known(mark.card.arxiv_id) or mark.card

    def unwanted(self) -> set[str]:
        """用户隐藏或要求少推的论文。"""
        return {k for k, mark in self.papers.items() if mark.hidden or mark.taste < 0}

    def saved(self) -> list[str]:
        """稍后读各篇的论文键，最近保存的在前。"""
        keys = [key for key, mark in self.papers.items() if mark.saved_at]
        return sorted(keys, key=lambda key: -self.papers[key].saved_at)


__all__ = ["Direction", "ProfileState", "Reaction", "Signal", "Taste"]
