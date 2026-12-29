"""macOS 安装脚本：更新前把论文库整个拷一份。"""

from __future__ import annotations

import importlib
import subprocess
import sys
import time
from pathlib import Path
from typing import TYPE_CHECKING

import pytest

if TYPE_CHECKING:
    from types import ModuleType

pytestmark = pytest.mark.skipif(
    sys.platform != "darwin", reason="安装脚本只在 macOS 上用"
)

MACOS = Path(__file__).resolve().parents[2] / "scripts" / "macos"


@pytest.fixture
def install(monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    monkeypatch.syspath_prepend(str(MACOS))
    return importlib.import_module("install")


@pytest.fixture
def library(tmp_path: Path) -> Path:
    root = tmp_path / "library"
    paper = root / "tasks" / "t_1"
    paper.mkdir(parents=True)
    (paper / "zh.pdf").write_bytes(b"%PDF")
    (root / "texlate.db").write_bytes(b"old rows")
    secret = root / "channels.json"
    secret.write_text("{}")
    secret.chmod(0o600)
    return root


def test_the_copy_holds_the_database_and_the_papers_together(
    install: ModuleType, library: Path, tmp_path: Path
) -> None:
    secret_mode = (library / "channels.json").stat().st_mode
    copy = install.keep_copy(library, tmp_path / "copies")
    (library / "texlate.db").write_bytes(b"new rows")
    assert (copy / "texlate.db").read_bytes() == b"old rows"
    assert (copy / "tasks" / "t_1" / "zh.pdf").read_bytes() == b"%PDF"
    # 渠道配置里有密钥，备份也只有本人能读
    assert (copy / "channels.json").stat().st_mode == secret_mode


def test_only_the_latest_copies_are_kept_and_nothing_else_is_touched(
    install: ModuleType,
    library: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    copies = tmp_path / "copies"
    (copies / "mine").mkdir(parents=True)
    days = [f"2026120{day}-080000" for day in range(1, 6)]
    for name in days:
        monkeypatch.setattr(time, "strftime", lambda _, name=name: name)
        install.keep_copy(library, copies)
    assert sorted(p.name for p in copies.iterdir()) == [*days[-install.KEEP :], "mine"]


def test_nothing_is_copied_before_there_is_a_library(
    install: ModuleType, tmp_path: Path
) -> None:
    assert install.keep_copy(tmp_path / "none", tmp_path / "copies") is None
    assert not (tmp_path / "copies").exists()


def test_a_copy_that_breaks_off_is_removed_and_reported(
    install: ModuleType, library: Path, tmp_path: Path
) -> None:
    unreadable = library / "tasks" / "t_1" / "zh.pdf"
    unreadable.chmod(0)
    try:
        with pytest.raises(subprocess.CalledProcessError):
            install.keep_copy(library, tmp_path / "copies")
    finally:
        unreadable.chmod(0o600)
    assert list((tmp_path / "copies").iterdir()) == []
