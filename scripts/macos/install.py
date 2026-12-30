# ruff: noqa: INP001
"""从当前工作树安装本机 Web、CLI 翻译桥和独立窗口。运行前让队列完成。"""

import argparse
import os
import plistlib
import shutil
import subprocess
import time
from pathlib import Path

import httpx
from codex_translate import CODEX, HELIUM, RUNNERS, installed

from texlate.core.fs import data_root
from texlate.llm.channels.schema import CHANNEL_PRESETS
from texlate.llm.channels.store import ChannelStore
from texlate.server.store import ACTIVE_STATUSES

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
BIN = REPO / ".venv" / "bin"
PRESET = next(p for p in CHANNEL_PRESETS if p["id"] == "local-agent")
CHANNEL_ID = "mac-codex"
COPIES = "Library/Application Support/TeXlate/Backups"
#: 更新前的备份留几份
KEEP = 3


def add_local_channel(root, models):
    """已有本机渠道时不改动模型和路由；初次设置优先使用 agy 的 Helium。"""
    store = ChannelStore(root)
    current = store.load()
    if any(c.id == CHANNEL_ID or c.preset == PRESET["id"] for c in current.channels):
        print("已有本机渠道，保留当前配置。")
        return
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    channel = {
        "id": CHANNEL_ID,
        "name": PRESET["name"],
        "preset": PRESET["id"],
        "protocol": PRESET["protocol"],
        "base_url": PRESET["base_url"],
        "max_concurrency": 5,
        "models": [{"model": m} for m in models],
        "api_key": "local",  # 仅供 TeXlate 建立本机任务，实际登录由各 CLI 管理。
    }
    route = (
        current.route
        if current.channels
        else {"channel_id": CHANNEL_ID, "model": HELIUM if HELIUM in models else CODEX}
    )
    store.save([*current.channels, channel], route=route)
    print(
        "已添加本机渠道。" if not current.channels else "已追加本机渠道，保留默认路由。"
    )


def launch_agents(home, root):
    """从安装时的工具路径生成本机 plist，不将登录环境或 shell 配置写入。"""
    bins = [
        str(Path(exe).parent)
        for tool in ("codex", "node", "claude", "agy", "babeldoc")
        if (exe := shutil.which(tool))
    ]
    bins.extend(
        [
            str(home / ".local/bin"),
            "/Library/TeX/texbin",
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/usr/bin",
            "/bin",
            "/usr/sbin",
            "/sbin",
        ]
    )
    services = {
        "codex": [str(BIN / "python"), str(HERE / "codex_translate.py")],
        "web": [
            str(BIN / "texlate"),
            "web",
            "--host",
            "127.0.0.1",
            "--port",
            "8765",
            "--data-dir",
            str(root),
        ],
    }
    for name, args in services.items():
        label = f"local.texlate.{name}"
        log = str(home / "Library/Logs/TeXlate" / f"{name}.log")
        yield (
            home / "Library/LaunchAgents" / f"{label}.plist",
            {
                "Label": label,
                "ProgramArguments": args,
                "EnvironmentVariables": {
                    "PATH": os.pathsep.join(dict.fromkeys(bins)),
                    "LANG": "en_US.UTF-8",
                },
                "WorkingDirectory": str(REPO),
                "RunAtLoad": True,
                "KeepAlive": {"SuccessfulExit": False},
                "ThrottleInterval": 15,
                "StandardOutPath": log,
                "StandardErrorPath": log,
            },
        )


def target(data):
    return f"gui/{os.getuid()}/{data['Label']}"


def stop_agent(data):
    def loaded():
        return (
            subprocess.run(
                ["launchctl", "print", target(data)], capture_output=True, check=False
            ).returncode
            == 0
        )

    if loaded():
        subprocess.run(["launchctl", "bootout", target(data)], check=True)
        # bootout 异步注销旧标签，过早 bootstrap 会返回 I/O error。
        for _ in range(100):
            if not loaded():
                break
            time.sleep(0.1)


def start_agent(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(plistlib.dumps(data))
    domain = f"gui/{os.getuid()}"
    subprocess.run(["launchctl", "bootstrap", domain, str(path)], check=True)


def keep_copy(root, copies):
    """整个论文库拷一份，返回备份的位置；还没有论文库时返回 None。

    数据库和论文文件夹必须一起退回：只换回旧数据库，启动时会把它不认得的论文
    当成无主的删掉。APFS 上是写时复制，拷完几乎不占空间。运行前要停掉服务。
    """
    if not (root / "texlate.db").is_file():
        return None
    copies.mkdir(mode=0o700, parents=True, exist_ok=True)
    copy = copies / time.strftime("%Y%m%d-%H%M%S")
    try:
        subprocess.run(["cp", "-Rpc", str(root), str(copy)], check=True)
    except subprocess.CalledProcessError:
        shutil.rmtree(copy, ignore_errors=True)
        raise
    for old in sorted(copies.glob("[0-9]*-[0-9]*"))[:-KEEP]:
        shutil.rmtree(old)
    return copy


def has_work():
    """覆盖安装会替换运行中的 Web 和 CLI 进程。"""
    try:
        with httpx.Client(base_url="http://127.0.0.1:8765", trust_env=False) as web:
            for status in sorted(ACTIVE_STATUSES):
                res = web.get("/api/tasks", params={"status": status, "limit": 1})
                if res.raise_for_status().json()["total"]:
                    return True
    except httpx.ConnectError:
        return False
    return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="仅列出部署路径和本机命令，不写文件或启动进程",
    )
    options = parser.parse_args()
    home = Path.home()
    root = data_root().resolve()
    models = [m for m, runner in RUNNERS.items() if installed(runner)]
    agents = list(launch_agents(home, root))
    print("已检测到的 CLI 模型", ", ".join(models))
    print("论文库", root)
    print("应用", home / "Applications/TeXlate.app")
    print("更新前的备份", home / COPIES)
    for path, data in agents:
        print(path, data["ProgramArguments"])
    if options.dry_run:
        return
    if HELIUM not in models and CODEX not in models:
        parser.error("请先安装并登录 agy 或 Codex。")
    if (
        not (BIN / "texlate").is_file()
        or not (REPO / "src/texlate/server/static/index.html").is_file()
    ):
        parser.error("请先在仓库根执行 uv sync --frozen 和 bash scripts/build-web.sh。")
    if has_work():
        parser.error("当前仍有排队或执行中的翻译。请等任务完成后再更新服务。")
    subprocess.run(["bash", str(HERE / "build-app.sh")], check=True)
    add_local_channel(root, models)
    (home / "Library/Logs/TeXlate").mkdir(parents=True, exist_ok=True)
    for _, data in agents:
        stop_agent(data)
    try:
        copy = keep_copy(root, home / COPIES)
    except (OSError, subprocess.CalledProcessError) as error:
        # 新代码一启动就会升级数据库，没有备份就不启动
        parser.error(
            f"论文库没有备份成功，还没有更新，服务已停下。处理后重新运行。{error}"
        )
    for path, data in agents:
        start_agent(path, data)
    if copy:
        print(f"更新前的论文库备份在 {copy}")
        print(f"要退回旧版，先退出应用和服务，再用它整个替换 {root}")
    print("TeXlate 已安装。打开 http://127.0.0.1:8765/ 或从 Spotlight 启动 TeXlate。")


if __name__ == "__main__":
    main()
