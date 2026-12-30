"""server settings/salt 面钉样：``_auth`` 每请求单读 / 设置文件一时读不出来或坏了 /
settings load 字段级容错 / server_salt 空文件重生成。

自 test_worker_audit_fixes.py 切出（server-residual 波的四类）。
"""

from __future__ import annotations

import json
from http import HTTPStatus
from typing import TYPE_CHECKING

import pytest
from _locked import lock, unlock
from conftest import get_row, mk_api_task

from texlate.core.fs import UnreadableError
from texlate.server.auth import server_salt
from texlate.server.settings import SettingsStore

if TYPE_CHECKING:
    from collections.abc import Iterator
    from pathlib import Path

    from starlette.testclient import TestClient


class TestAuthOncePerRequest:
    """``_auth`` 每请求缓存：translate 单链决议 3+ 次，settings.json 只读一次。"""

    def test_translate_loads_settings_once(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        store = client.app.state.settings_store
        calls = 0
        orig = store.load

        def spy() -> dict:
            nonlocal calls
            calls += 1
            return orig()

        monkeypatch.setattr(store, "load", spy)
        r = client.post("/api/arxiv/2401.00022/translate", json={})
        assert r.status_code == HTTPStatus.ACCEPTED, r.text
        assert calls == 1, (
            f"一次 translate 请求读了 {calls} 次 settings.json"
            "（_auth/model/target_lang/quota 应共享同一快照）"
        )


class TestNewTaskDefaults:
    """设置里选的引擎是新任务的缺省值，单次任务仍可另选。"""

    @pytest.mark.parametrize(
        ("options", "engine"),
        [({}, "xelatex"), ({"engine": "hjfy-pdflatex"}, "hjfy-pdflatex")],
    )
    def test_engine(
        self, client: TestClient, options: dict[str, str], engine: str
    ) -> None:
        client.put("/api/settings", json={"engine": "xelatex"})
        row = get_row(client, mk_api_task(client, "2401.00022", options=options))
        assert row is not None
        assert json.loads(row["config_json"])["engine"] == engine


class TestSettingsUnreadable:
    """设置文件在、但一时读不出来：如实报错，不拿默认值顶替，也不把默认值写回去。"""

    @pytest.fixture
    def saved(self, tmp_path: Path) -> Iterator[SettingsStore]:
        """存过设置、文件锁着的一份；解锁以后照常能读。"""
        SettingsStore(tmp_path).save({"explore_agent": "codex", "explore_daily": True})
        store = SettingsStore(tmp_path)
        lock(store.path)
        yield store
        unlock(store.path)

    def test_failed_read_is_reported_and_not_remembered(
        self, saved: SettingsStore
    ) -> None:
        with pytest.raises(UnreadableError, match="设置一时读不出来，请再试一次"):
            saved.load()
        unlock(saved.path)
        kept = saved.load()
        assert (kept["explore_agent"], kept["explore_daily"]) == ("codex", True)

    def test_nothing_is_written_over_what_cannot_be_read(
        self, saved: SettingsStore
    ) -> None:
        with pytest.raises(UnreadableError):
            saved.save({"concurrency": 3})
        unlock(saved.path)
        merged = saved.save({"concurrency": 3})
        assert (merged["explore_agent"], merged["concurrency"]) == ("codex", 3)

    def test_requests_say_what_happened(self, client: TestClient) -> None:
        client.put("/api/settings", json={"explore_agent": "codex"})
        path = client.app.state.settings_store.path
        path.write_text(path.read_text(encoding="utf-8") + " ", encoding="utf-8")
        lock(path)
        answer = client.get("/api/settings")
        change = client.put("/api/settings", json={"explore_daily": True})
        unlock(path)
        for each in (answer, change):
            assert each.status_code == HTTPStatus.INTERNAL_SERVER_ERROR
            assert each.json()["detail"] == "设置一时读不出来，请再试一次"
        assert client.get("/api/settings").json()["explore_agent"] == "codex"

    @pytest.mark.parametrize("content", ["{half", "[1, 2]", "null", "\udcff"])
    def test_damaged_file_is_kept_aside_before_the_first_save(
        self, tmp_path: Path, content: str
    ) -> None:
        store = SettingsStore(tmp_path)
        raw = content.encode("utf-8", "surrogateescape")
        store.path.write_bytes(raw)
        assert store.load()["concurrency"] == 10  # noqa: PLR2004 -- 缺省值钉样
        assert store.path.read_bytes() == raw
        store.save({"concurrency": 3})
        (aside,) = tmp_path.glob("settings-invalid-*.json")
        assert aside.read_bytes() == raw
        assert store.load()["concurrency"] == 3  # noqa: PLR2004 -- 刚存的


class TestSettingsLoadTolerant:
    """``load()`` 字段级容错——文件级损坏已有兜底，手改字段留垃圾不能炸 500。"""

    def test_corrupt_concurrency_falls_back(self, tmp_path: Path) -> None:
        (tmp_path / "settings.json").write_text(
            '{"concurrency": "abc"}', encoding="utf-8"
        )
        assert SettingsStore(tmp_path).load()["concurrency"] == 10  # noqa: PLR2004 -- 缺省值钉样

    def test_zero_and_negative_concurrency(self, tmp_path: Path) -> None:
        (tmp_path / "settings.json").write_text('{"concurrency": 0}', encoding="utf-8")
        assert SettingsStore(tmp_path).load()["concurrency"] == 10  # noqa: PLR2004 -- 0 → 缺省
        (tmp_path / "settings.json").write_text('{"concurrency": -2}', encoding="utf-8")
        assert SettingsStore(tmp_path).load()["concurrency"] == 1  # 负 → clamp


class TestServerSaltEmpty:
    """空/全空白 salt 文件重生成——空盐下租户指纹退成裸 sha256(key)。"""

    def test_empty_file_regenerated(self, tmp_path: Path) -> None:
        (tmp_path / "server_salt").write_text("", encoding="utf-8")
        salt = server_salt(tmp_path)
        assert salt
        assert (tmp_path / "server_salt").read_text(encoding="utf-8") == salt

    def test_valid_file_kept(self, tmp_path: Path) -> None:
        (tmp_path / "server_salt").write_text("deadcafe", encoding="utf-8")
        assert server_salt(tmp_path) == "deadcafe"

    def test_file_that_cannot_be_read_is_kept(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """读不出来不等于没有：换一份盐，每个租户都会对不上原来的数据。"""

        def refuse(*_: object, **__: object) -> str:
            raise PermissionError

        (tmp_path / "server_salt").write_text("deadcafe", encoding="utf-8")
        with monkeypatch.context() as patch:
            patch.setattr(type(tmp_path), "read_text", refuse)
            with pytest.raises(PermissionError):
                server_salt(tmp_path)
        assert server_salt(tmp_path) == "deadcafe"
