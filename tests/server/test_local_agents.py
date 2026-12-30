"""本机助手：用假的命令行程序核对参数、环境、流式输出、失败原因与取消。"""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
from functools import partial
from itertools import pairwise
from pathlib import Path
from typing import TYPE_CHECKING

import pytest

from texlate.server import agent_programs
from texlate.server.local_agents import AgentError, available_agents, run_agent

if TYPE_CHECKING:
    from collections.abc import Callable

    Install = Callable[[str, str], Path]

_WINDOWS = sys.platform == "win32"


@pytest.fixture
def install(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Install:
    """往 PATH 最前面放一个假程序；它把收到的参数、输入与环境记到返回的文件里。"""
    folder = tmp_path / "bin"
    folder.mkdir()
    system = ["/usr/bin", "/bin"]
    if _WINDOWS:
        system = [str(Path(os.environ["SYSTEMROOT"]) / "System32")]
    monkeypatch.setenv("PATH", os.pathsep.join([str(folder), *system]))

    def put(name: str, body: str) -> Path:
        log = tmp_path / f"{name}.json"
        script = folder / (f"{name}.py" if _WINDOWS else name)
        script.write_text(
            f"#!{sys.executable}\n"
            "import glob, json, os, sys, time\n"
            "sys.stdin.reconfigure(encoding='utf-8')\n"
            "def say(**event): print(json.dumps(event), flush=True)\n"
            "def note(asked):\n"
            "    files = [f for f in glob.glob('**', recursive=True, include_hidden=True)"
            " if os.path.isfile(f)]\n"
            "    json.dump({'argv': sys.argv[1:], 'stdin': asked, 'env': dict(os.environ),"
            " 'files': {f.replace(os.sep, '/'): open(f, encoding='utf-8').read()"
            " for f in files}},"
            f" open({str(log)!r}, 'w'))\n" + body,
            encoding="utf-8",
        )
        script.chmod(0o755)
        if _WINDOWS:
            # 那里不认脚本的首行；npm 装的助手也是这样一个 .cmd
            shim = f'@"{sys.executable}" "{script}" %*\n'
            (folder / f"{name}.cmd").write_text(shim, encoding="utf-8")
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
        say(id=2, result={"thread": {"id": "t1"}, "model": "gpt-astra",
            "isolatedDynamicTools": True})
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
        ("… or try again at Jan 5th, 2027 7:43 AM.", "，1月5日07:43恢复"),
        ("… or try again at Oct 22nd, 2027 12:05 PM.", "，10月22日12:05恢复"),
        ("… or try again at 3:05 PM.", "，今天15:05恢复"),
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
    assert str(caught.value) == f"Codex额度用完了{when}"


@pytest.mark.asyncio
async def test_codex_refusing_the_session_is_a_plain_failure(install: Install) -> None:
    install(
        "codex",
        "sys.stdin.readline(); say(id=1, error={'code': -1, 'message': '机密'})",
    )
    with pytest.raises(AgentError, match="Codex没有写出内容") as caught:
        await run_agent("问", agent="codex")
    assert "机密" not in str(caught.value)


#: 真程序一启动就报出身份；它认识的工具不管给没给都列出来
_AGY = """
say(event="init", init={"agent": "texlate-writer", "tools": ["search_web"]})
note(sys.stdin.readline())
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
    with pytest.raises(AgentError, match="Antigravity没有写出内容"):
        await run_agent("问", agent="agy")


@pytest.mark.parametrize("role", ["", '"agent": "default", '])
@pytest.mark.asyncio
async def test_antigravity_in_another_role_gets_no_paper(
    install: Install, role: str
) -> None:
    """没认我们给的身份，就会带着它自己的工具作答。"""
    log = install("agy", _AGY.replace('"agent": "texlate-writer", ', role))
    with pytest.raises(AgentError, match="Antigravity版本太旧"):
        await run_agent("论文全文", agent="agy")
    assert not log.exists()


@pytest.mark.asyncio
async def test_antigravity_reaching_for_a_tool_is_stopped(install: Install) -> None:
    step = 'say(event="step_update", step_update={"step_type": "tool"})\n'
    install("agy", _AGY.replace("for part in", f"{step}for part in"))
    heard: list[str] = []
    with pytest.raises(AgentError, match="Antigravity想动用工具"):
        await run_agent("问", agent="agy", on_text=heard.append)
    assert heard == []


@pytest.fixture
def zcode(
    install: Install, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> Callable[[str], Path]:
    """装好 ZCode；它的命令行由 node 运行，``body`` 是假的 node。"""
    for name in ("_ZCODE_CLI", "_ZCODE_CONFIG"):
        (tmp_path / name).touch()
        monkeypatch.setattr(agent_programs, name, tmp_path / name)
    return partial(install, "node")


@pytest.mark.asyncio
async def test_zcode_answers_in_one_piece(zcode: Callable[[str], Path]) -> None:
    log = zcode("note(''); print(json.dumps({'response': '你好'}, indent=1))")
    assert (await run_agent("问", agent="zcode")).text == "你好"
    argv = json.loads(log.read_text())["argv"]
    assert argv[argv.index("--prompt") + 1] == "问"
    assert "Bash" in argv[argv.index("--disallowed-tools") + 1].split()
    # 其他模式会不问就放行用户装的 MCP 工具
    assert argv[argv.index("--mode") + 1] == "build"


@pytest.mark.asyncio
async def test_more_than_zcode_can_take_at_once_is_said_plainly(
    zcode: Callable[[str], Path],
) -> None:
    """提示词只能放在参数里，系统给参数留的地方有限。"""
    zcode("print(json.dumps({'response': str(len(sys.argv[3]))}))")
    # 假程序在 Windows 上经由 .cmd 运行，那里一行命令最多八千字
    fits = 5_000 if _WINDOWS else 30_000
    assert (await run_agent("文" * fits, agent="zcode")).text == str(fits)
    with pytest.raises(AgentError) as caught:
        await run_agent("文" * 400_000, agent="zcode")
    assert str(caught.value) == "ZCode一次读不下这么多内容"


@pytest.mark.asyncio
async def test_an_expired_subscription_is_named(zcode: Callable[[str], Path]) -> None:
    zcode("sys.exit('Your account does not have a valid CodingPlan subscription')")
    with pytest.raises(AgentError) as caught:
        await run_agent("问", agent="zcode")
    assert str(caught.value) == "ZCode没有有效的订阅"


@pytest.mark.asyncio
async def test_codex_that_does_not_confirm_a_bare_session_gets_no_paper(
    install: Install,
) -> None:
    body = _CODEX.replace('"isolatedDynamicTools": True', "").replace("TURN", "pass")
    log = install("codex", body.replace("note(asked)", "") + "    note(asked)\n")
    with pytest.raises(AgentError, match="Codex版本太旧"):
        await run_agent("论文全文", agent="codex")
    assert "论文全文" not in log.read_text(encoding="utf-8")


def _says(result: str) -> str:
    return f"say(type='result', is_error=True, result={result!r}); sys.exit(1)"


@pytest.mark.parametrize(
    ("body", "reason"),
    [
        ("sys.exit(\"error: unknown option '--safe-mode'\")", "版本太旧"),
        (_says("Prompt is too long"), "一次读不下"),
        (_says("API Error: 529 Overloaded"), "现在太忙"),
        (_says("Invalid API key · Please run /login"), "还没有登录"),
        (_says("You've hit your session limit · resets 5pm"), "额度用完了"),
        (_says("fetch failed: ECONNREFUSED"), "连不上网络"),
        (_says("???"), "没有写出内容。请在终端里运行它一次"),
        ("say(type='stream_event', event='?')", "没有写出内容"),
        ("say(type='stream_event', event={'delta': {'type': 'text_delta'}})", "没有"),
        ("say(subtype='thinking_tokens', estimated_tokens=None)", "没有写出内容"),
    ],
)
@pytest.mark.asyncio
async def test_failures_say_what_to_do_next(
    install: Install, body: str, reason: str
) -> None:
    install("claude", body)
    with pytest.raises(AgentError, match=f"^Claude Code{reason}"):
        await run_agent("问", limit=9)


_CHILD = """
import subprocess
child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
open(PID, "w").write(str(child.pid))
"""


def _running(pid: int) -> bool:
    if _WINDOWS:
        asked = ["tasklist", "/NH", "/FI", f"PID eq {pid}"]
        listed = subprocess.run(asked, check=True, capture_output=True)  # noqa: S603 -- 只有进程号会变
        return str(pid).encode() in listed.stdout
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


@pytest.mark.parametrize("ending", ["", "time.sleep(30)", "signal.pause()"])
@pytest.mark.asyncio
async def test_a_finished_answer_does_not_wait_for_the_program(
    install: Install, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, ending: str
) -> None:
    """程序说完了还不退出，或留下占着管道的子进程，答案都照用，进程一并结束。"""
    monkeypatch.setattr(agent_programs, "_PATIENCE", 0.2)
    pid = tmp_path / "pid"
    deaf = "import signal; signal.signal(signal.SIGTERM, signal.SIG_IGN)\n"
    child = _CHILD.replace("PID", repr(str(pid)))
    install("claude", f"{child}{deaf}{_CLAUDE}{ending}\n")
    assert (await run_agent("问", limit=9)).text == "你好"
    await asyncio.sleep(0.2)
    # Windows 没有进程组：程序自己先退了，它留下的子进程找不回来
    if not _WINDOWS or ending == "time.sleep(30)":
        assert not _running(int(pid.read_text()))


@pytest.mark.asyncio
async def test_a_crash_is_noticed_while_a_child_holds_the_pipe(
    install: Install, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """请不走的子进程也不能让人一直等到超时。"""
    monkeypatch.setattr(agent_programs, "_PATIENCE", 0.2)
    deaf = "import signal; signal.signal(signal.SIGTERM, signal.SIG_IGN); import time;"
    child = _CHILD.replace("import time;", deaf)
    install("claude", child.replace("PID", repr(str(tmp_path / "pid"))))
    with pytest.raises(AgentError, match="没有写出内容"):
        await run_agent("问", limit=9)


@pytest.mark.asyncio
async def test_only_installed_assistants_are_offered(
    install: Install, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(agent_programs, "_ZCODE_CLI", tmp_path / "missing")
    install("agy", "")
    install("claude", "")
    assert available_agents() == ["claude", "agy"]
    with pytest.raises(AgentError, match="没有找到Codex"):
        await run_agent("问", agent="codex")
