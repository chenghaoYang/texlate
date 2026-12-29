"""本机助手的接口：列出装了的，只在用户要求时试一下，结果留到下次打开。"""

from __future__ import annotations

import time
from http import HTTPStatus
from typing import TYPE_CHECKING

import pytest

from texlate.server import local_agents
from texlate.server.local_agents import AgentError, AgentReply
from texlate.server.routers import agents

if TYPE_CHECKING:
    from starlette.testclient import TestClient

    Calls = list[dict[str, object]]

_NO_QUOTA = "Codex 额度用完了，1 月 5 日 07:43 恢复"


@pytest.fixture
def asked(monkeypatch: pytest.MonkeyPatch) -> Calls:
    """Codex 没有额度，其余的能答。返回每一次真的去问的参数。"""
    calls: Calls = []

    async def run(prompt: str, **how: object) -> AgentReply:
        calls.append({"prompt": prompt, **how})
        if how["agent"] == "codex":
            raise AgentError(_NO_QUOTA)
        return AgentReply("好", "")

    monkeypatch.setattr(agents, "run_agent", run)
    return calls


def _trials(client: TestClient) -> dict[str, dict[str, object]]:
    return client.get("/api/agents/trials").json()["trials"]


@pytest.mark.parametrize("names", [["claude", "agy"], []])
def test_health_lists_the_installed_assistants(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, names: list[str]
) -> None:
    monkeypatch.setattr(local_agents, "installed", names.__contains__)
    assert client.get("/api/health").json()["agents"] == names


def test_reading_past_results_asks_nobody(client: TestClient, asked: Calls) -> None:
    assert _trials(client) == {}
    assert not asked


def test_a_trial_is_one_short_cheap_question(client: TestClient, asked: Calls) -> None:
    client.post("/api/agents/claude/trial")
    (call,) = asked
    assert (call["agent"], call["effort"], call["limit"]) == ("claude", "low", 60)
    assert len(str(call["prompt"])) < 20  # noqa: PLR2004


def test_results_are_kept_with_their_time_for_the_next_visit(
    client: TestClient, asked: Calls
) -> None:
    del asked
    works = client.post("/api/agents/claude/trial").json()
    fails = client.post("/api/agents/codex/trial").json()
    assert (works["error"], fails["error"]) == ("", _NO_QUOTA)
    assert 0 <= time.time() - works["at"] < 60  # noqa: PLR2004
    assert _trials(client) == {"claude": works, "codex": fails}


def test_an_unknown_assistant_is_refused(client: TestClient, asked: Calls) -> None:
    r = client.post("/api/agents/rm/trial")
    assert r.status_code >= HTTPStatus.BAD_REQUEST
    assert not asked


def test_hosted_service_never_runs_local_programs(
    server_client: TestClient, asked: Calls
) -> None:
    key = {"X-Texlate-Key": "k"}
    for method, path in [
        ("GET", "/api/agents/trials"),
        ("POST", "/api/agents/claude/trial"),
    ]:
        r = server_client.request(method, path, headers=key)
        assert r.status_code == HTTPStatus.FORBIDDEN, path
    assert not asked
