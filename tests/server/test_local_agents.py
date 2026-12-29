"""本机助手：用假的命令行程序核对参数、环境、流式输出、失败原因与取消。"""

from __future__ import annotations

import asyncio
import json
import sys
from itertools import pairwise
from typing import TYPE_CHECKING

import pytest

from texlate.server import agent_programs
from texlate.server.local_agents import AgentError, available_agents, run_agent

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
            "import glob, json, os, sys, time\n"
            "def say(**event): print(json.dumps(event), flush=True)\n"
            "def note(asked):\n"
            "    files = [f for f in glob.glob('**', recursive=True, include_hidden=True)"
            " if os.path.isfile(f)]\n"
            "    json.dump({'argv': sys.argv[1:], 'stdin': asked, 'env': dict(os.environ),"
            " 'files': {f: open(f, encoding='utf-8').read() for f in files}},"
            f" open({str(log)!r}, 'w'))\n" + body,
            encoding="utf-8",
        )
        script.chmod(0o755)
        return log

    return put


_CLAUDE = """
note(sys.stdin.read())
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


@pytest.mark.parametrize("program", [None, "sys.exit(1)", "time.sleep(9)"])
@pytest.mark.asyncio
async def test_every_failure_names_the_assistant(
    install: Install, program: str | None
) -> None:
    """界面靠原因里的名字认出这是助手的问题，才提议换一个来写。"""
    if program:
        install("claude", program)
    with pytest.raises(AgentError, match="Claude"):
        await run_agent("问", limit=0.5)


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


_CODEX = """
asked = []
for line in sys.stdin:
    call = json.loads(line)
    asked.append(call)
    if call["method"] == "initialize":
        say(id=1, result={"userAgent": "codex"})
    elif call["method"] == "thread/start":
        say(id=2, result={"thread": {"id": "t1"}, "model": "gpt-astra"})
    elif call["method"] == "turn/start":
        say(id=3, result={"turn": {"id": "u1", "status": "inProgress"}})
        TURN
note(asked)
"""
_CODEX_WRITES = """for part in ("你", "好"):
            say(method="item/agentMessage/delta", params={"delta": part})
        say(method="turn/completed", params={"turn": {"status": "completed"}})"""


@pytest.mark.asyncio
async def test_codex_streams_from_a_session_without_tools_or_history(
    install: Install,
) -> None:
    log = install("codex", _CODEX.replace("TURN", _CODEX_WRITES))
    heard: list[str] = []
    reply = await run_agent("问", agent="codex", effort="low", on_text=heard.append)
    assert (reply.text, reply.model, heard) == ("你好", "gpt-astra", ["你", "好"])
    calls = {c["method"]: c["params"] for c in json.loads(log.read_text())["stdin"]}
    session, turn = calls["thread/start"], calls["turn/start"]
    assert session["ephemeral"] is session["isolatedDynamicTools"] is True
    assert (session["environments"], session["sandbox"]) == ([], "read-only")
    assert (turn["threadId"], turn["effort"]) == ("t1", "low")
    assert turn["input"] == [{"type": "text", "text": "问"}]


@pytest.mark.parametrize(
    ("message", "when"),
    [
        ("… or try again at Jan 5th, 2027 7:43 AM.", "，1 月 5 日 07:43 恢复"),
        ("… or try again at Oct 22nd, 2027 12:05 PM.", "，10 月 22 日 12:05 恢复"),
        ("… or try again at 3:05 PM.", "，今天 15:05 恢复"),
        ("Try again later.", ""),
    ],
)
@pytest.mark.asyncio
async def test_codex_out_of_quota_says_when_it_comes_back(
    install: Install, message: str, when: str
) -> None:
    error = {"message": message, "codexErrorInfo": "usageLimitExceeded"}
    turn = {"status": "failed", "error": error}
    install(
        "codex",
        _CODEX.replace(
            "TURN", f"say(method='turn/completed', params={{'turn': {turn}}})"
        ),
    )
    with pytest.raises(AgentError) as caught:
        await run_agent("问", agent="codex")
    assert str(caught.value) == f"Codex 额度用完了{when}"


@pytest.mark.asyncio
async def test_codex_refusing_the_session_is_a_plain_failure(install: Install) -> None:
    install(
        "codex",
        "sys.stdin.readline(); say(id=1, error={'code': -1, 'message': '机密'})",
    )
    with pytest.raises(AgentError, match="Codex 调用失败") as caught:
        await run_agent("问", agent="codex")
    assert "机密" not in str(caught.value)


_AGY = """
note(sys.stdin.read())
say(event="init", init={"tools": ["search_web"]})
for part in ("你", "好"):
    say(event="step_update", step_update={"text_delta": part})
say(event="step_update", step_update={"state": "DONE"})
say(event="result", result={"status": "STATUS", "response": "你好"})
"""


@pytest.mark.asyncio
async def test_antigravity_writes_as_an_assistant_that_has_no_tools(
    install: Install,
) -> None:
    log = install("agy", _AGY.replace("STATUS", "SUCCESS"))
    heard: list[str] = []
    reply = await run_agent("问", agent="agy", effort="high", on_text=heard.append)
    assert (reply.text, heard) == ("你好", ["你", "好"])
    call = json.loads(log.read_text())
    argv = dict(pairwise(call["argv"]))
    assert (argv["--agent"], argv["--effort"]) == ("texlate-writer", "high")
    assert "tools: []" in call["files"][".agents/agents/texlate-writer.md"]
    assert "mcp(*)" in json.loads(argv["--settings"])["permissions"]["deny"]
    assert json.loads(call["stdin"])["message"] == {"content": "问"}


@pytest.mark.asyncio
async def test_antigravity_error_is_not_taken_for_an_answer(install: Install) -> None:
    install("agy", _AGY.replace("STATUS", "ERROR"))
    with pytest.raises(AgentError, match="Antigravity 调用失败"):
        await run_agent("问", agent="agy")


@pytest.mark.asyncio
async def test_zcode_answers_in_one_piece(
    install: Install, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    for name in ("_ZCODE_CLI", "_ZCODE_CONFIG"):
        (tmp_path / name).touch()
        monkeypatch.setattr(agent_programs, name, tmp_path / name)
    log = install("node", "note(''); print(json.dumps({'response': '你好'}, indent=1))")
    assert (await run_agent("问", agent="zcode")).text == "你好"
    argv = json.loads(log.read_text())["argv"]
    assert argv[argv.index("--prompt") + 1] == "问"
    assert "Bash" in argv[argv.index("--disallowed-tools") + 1].split()


@pytest.mark.asyncio
async def test_only_installed_assistants_are_offered(
    install: Install, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(agent_programs, "_ZCODE_CLI", tmp_path / "missing")
    install("agy", "")
    install("claude", "")
    assert available_agents() == ["claude", "agy"]
    with pytest.raises(AgentError, match="没有找到 Codex"):
        await run_agent("问", agent="codex")
