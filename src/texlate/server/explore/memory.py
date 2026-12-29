"""用户在探索里留下的东西：对方向的设置、对论文的反馈与稍后读。

这里只有存盘的数据和对它的直接修改，怎样影响方向与排序见 ``profile`` 和 ``rank``。
两份文档都只存在本机的 ``explore/`` 目录里。
"""

from __future__ import annotations

import time
from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel, Field

from texlate.server.library_index import title_key
from texlate.server.schemas.explore import (  # noqa: TC001 -- pydantic 运行时需要
    Month,
    PaperCard,
)

if TYPE_CHECKING:
    from texlate.server.explore.corpus import Corpus

Signal = Literal["open", "save", "unsave", "more", "less", "hide", "unhide"]

#: 每次「多推」「少推」移动的幅度；最多各一档，再点回来就是撤销
_STEP = 1.0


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
    #: 多推为正，少推为负
    taste: float = 0
    hidden: bool = False
    opened_at: float = 0
    saved_at: float = 0
    at: float = 0

    @property
    def pull(self) -> float:
        """这篇论文说明的偏好，-1 到 1。只点开看过说明不了多少。"""
        kept = 1.0 if self.saved_at else 0.3 if self.opened_at else 0.0
        return self.taste or kept


class Taste(BaseModel):
    """``explore/taste.json``：对论文的反馈与稍后读，键为论文键。"""

    papers: dict[str, Reaction] = Field(default_factory=dict)

    def react(self, card: PaperCard, signal: Signal, theme: str) -> None:
        """记下一次反馈；反向的信号即撤销，全部撤销后不留痕迹。"""
        now = time.time()
        plain = card.model_copy(update={"reasons": [], "match": 0, "seen": False})
        mark = self.papers.setdefault(card.key, Reaction(card=plain))
        mark.card, mark.theme, mark.at = plain, theme or mark.theme, now
        if signal == "open":
            mark.opened_at = now
        elif signal in {"save", "unsave"}:
            mark.saved_at = now if signal == "save" else 0
        elif signal in {"hide", "unhide"}:
            mark.hidden = signal == "hide"
        else:
            step = _STEP if signal == "more" else -_STEP
            mark.taste = max(-1.0, min(1.0, mark.taste + step))
        if not (mark.opened_at or mark.saved_at or mark.hidden or mark.taste):
            del self.papers[card.key]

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
                self.papers.setdefault(home, mark)

    def unwanted(self) -> set[str]:
        """用户隐藏或要求少推的论文。"""
        return {k for k, mark in self.papers.items() if mark.hidden or mark.taste < 0}

    def saved(self) -> list[Reaction]:
        """稍后读，最近保存的在前。"""
        rows = [mark for mark in self.papers.values() if mark.saved_at]
        return sorted(rows, key=lambda mark: -mark.saved_at)


__all__ = ["Direction", "ProfileState", "Reaction", "Signal", "Taste"]
