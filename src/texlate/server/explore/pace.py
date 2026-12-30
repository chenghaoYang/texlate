"""读论文和写回答之前，让各个助手想多久。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from texlate.server.agent_programs import Effort
    from texlate.server.schemas.common import AgentName

#: Antigravity 中档要想四十到九十秒才动笔，低档十几到三十秒；同样的问题各问一遍、逐条核对
#: 出处，低档没有更差
_PACE: Final[dict[AgentName, Effort]] = {"agy": "low"}


def effort(agent: AgentName) -> Effort:
    """没有单独试过的助手用中档。"""
    return _PACE.get(agent, "medium")


__all__ = ["effort"]
