"""``/api/agents`` 的响应：试着用本机助手的结果。装了哪些见 ``/api/health``。"""

from __future__ import annotations

from pydantic import BaseModel

from texlate.server.schemas.common import (
    AgentName,  # noqa: TC001 -- pydantic 在运行时解析字段类型
)


class AgentTrial(BaseModel):
    """试了一次的结果。``error`` 为空表示能用，否则是可直接展示的原因。"""

    at: float
    seconds: float
    error: str = ""


class AgentTrials(BaseModel):
    """每个助手最近一次的结果，没试过的不在里面。"""

    trials: dict[AgentName, AgentTrial]


__all__ = ["AgentTrial", "AgentTrials"]
