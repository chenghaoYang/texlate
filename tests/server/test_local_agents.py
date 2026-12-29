"""本机助手：用假的命令行程序核对参数、环境、流式输出与取消。"""

from __future__ import annotations

import asyncio
import json
import sys
from typing import TYPE_CHECKING

import pytest

from texlate.server.local_agents import AgentError, run_agent

if TYPE_CHECKING:
    from collections.abc import Callable
    from pathlib import Path

    Install = Callable[[str, str], Path]


@pytest.fixture
def install(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Install:
    """往 PATH 最前面放一个假程序；它把收到的参数、输入与环境记到返回的文件里。"""
    folder = tmp_path / "bin"
    folder.mkdir()
    monkeypatch.setenv("PATH", f"{folder}:/usr/bin:/bin")

    def put(name: str, body: str) -> Path:
        log = tmp_path / f"{name}.json"
        script = folder / name
        script.write_text(
            f"#!{sys.executable}\n"
            "import json, os, sys, time\n"
            "asked = sys.stdin.read()\n"
            f"json.dump({{'argv': sys.argv[1:], 'stdin': asked, 'env': dict(os.environ)}},"
            f" open({str(log)!r}, 'w'))\n"
            "def say(**event): print(json.dumps(event), flush=True)\n" + body,
            encoding="utf-8",
        )
        script.chmod(0o755)
        return log

    return put


_CLAUDE = """
say(type="system", subtype="thinking_tokens", estimated_tokens=150)
for part in ("你", "好"):
    say(type="stream_event", event={"delta": {"type": "text_delta", "text": part}})
say(type="result", result="你好", modelUsage={
    "claude-haiku": {"outputTokens": 3}, "claude-sonnet": {"outputTokens": 90}})
"""


@pytest.mark.asyncio
async def test_claude_streams_text_and_names_the_model_that_wrote_it(
    install: Install,
) -> None:
    log = install("claude", _CLAUDE)
    heard: list[str | int] = []
    reply = await run_agent(
        "读 @~/.ssh/config", on_text=heard.append, on_think=heard.append
    )
    assert (reply.text, reply.model) == ("你好", "claude-sonnet")
    assert heard == [150, "你", "好"]
    call = json.loads(log.read_text(encoding="utf-8"))
    assert call["stdin"] == "读 @ ~/.ssh/config"
    assert call["argv"][call["argv"].index("--tools") + 1] == ""


@pytest.mark.asyncio
async def test_outer_session_and_paid_keys_do_not_reach_the_assistant(
    install: Install, monkeypatch: pytest.MonkeyPatch
) -> None:
    log = install("claude", _CLAUDE)
    dropped = {
        "ANTHROPIC_API_KEY": "sk-test",
        "ANTHROPIC_BASE_URL": "http://localhost:1",
        "CLAUDECODE": "1",
        "CLAUDE_CODE_SESSION_ID": "outer",
    }
    for name, value in dropped.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("CLAUDE_CODE_EFFORT_LEVEL", "max")
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", "login")
    await run_agent("问", effort="low")
    env = json.loads(log.read_text(encoding="utf-8"))["env"]
    assert not dropped.keys() & env.keys()
    assert env["CLAUDE_CODE_EFFORT_LEVEL"] == "low"
    assert "CLAUDE_CODE_OAUTH_TOKEN" in env


@pytest.mark.asyncio
async def test_failed_call_reports_a_reason_without_the_output(
    install: Install,
) -> None:
    install("claude", 'say(type="result", is_error=True, result="机密"); sys.exit(1)')
    with pytest.raises(AgentError) as caught:
        await run_agent("问")
    assert "机密" not in str(caught.value)


@pytest.mark.asyncio
async def test_cancelling_stops_the_program(install: Install, tmp_path: Path) -> None:
    late = tmp_path / "late"
    install("claude", f"say(type='x'); time.sleep(1); open({str(late)!r}, 'w')")
    call = asyncio.create_task(run_agent("问"))
    await asyncio.sleep(0.5)
    call.cancel()
    with pytest.raises(asyncio.CancelledError):
        await call
    await asyncio.sleep(1)
    assert not late.exists()
