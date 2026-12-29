"""星图接口：论文库变了自动接着画，画不完或画不成时旧图照常可看。"""

from __future__ import annotations

import threading
from functools import partial
from typing import TYPE_CHECKING, Any

from conftest import force_status, mk_task_row, store_call

from texlate.server.explore import atlas as atlas_module
from texlate.server.explore.storage import ExploreStore
from texlate.server.routers import atlas as router
from texlate.server.schemas.explore import Edition, PaperCard

if TYPE_CHECKING:
    import pytest
    from starlette.testclient import TestClient

_URL = "/api/explore/atlas"


def _add(client: TestClient, title: str, aid: str) -> str:
    """译好并发布一篇论文，返回它在星图里的键。"""
    store = client.app.state.store
    row = store_call(client, partial(mk_task_row, store, title=title, arxiv_id=aid))
    store_call(client, partial(store.tasks.update_fields, row["id"], published_rev=1))
    force_status(client, row["id"], "done")
    return f"task:{row['id']}"


def _read(client: TestClient) -> dict[str, Any]:
    response = client.get(_URL)
    assert response.status_code == 200  # noqa: PLR2004 -- HTTP 状态码
    return response.json()


def _spots(state: dict[str, Any]) -> dict[str, tuple[float, float]]:
    return {n["key"]: (n["x"], n["y"]) for n in state["atlas"]["nodes"]}


def test_empty_library_has_no_map(client: TestClient) -> None:
    """没有论文时不报错，前端据此给出引导。"""
    state = _read(client)
    assert (state["atlas"], state["job"]["status"]) == (None, "idle")


def test_map_follows_the_library(client: TestClient) -> None:
    """第一次打开就有图；库没变不重画；加一篇，旧点基本不动。"""
    old = [
        _add(client, "Speculative Decoding with Draft Models", "2601.00001"),
        _add(client, "Sparse Attention for Long Context", "2602.00002"),
        _add(client, "Reward Models for Reasoning", "2603.00003"),
    ]
    first = _read(client)
    assert set(_spots(first)) == set(old)
    assert _read(client) == first
    new = _add(client, "Video Token Compression", "2604.00004")
    second = _read(client)
    assert set(_spots(second)) == {*old, new}
    assert second["job"]["status"] == "idle"


def test_map_survives_a_restart(client: TestClient) -> None:
    """图存在本机，重新启动后不必重画。"""
    _add(client, "Speculative Decoding with Draft Models", "2601.00001")
    first = _read(client)
    client.app.state.atlas_service._saved = None  # noqa: SLF001 -- 模拟新进程
    assert _read(client) == first


def test_damaged_map_is_drawn_again(client: TestClient) -> None:
    """旧文件读不出来就当没有，重新画一张。"""
    _add(client, "Speculative Decoding with Draft Models", "2601.00001")
    first = _read(client)
    path = client.app.state.data_dir / "explore" / "atlas.json"
    path.write_text("{", encoding="utf-8")
    client.app.state.atlas_service._saved = None  # noqa: SLF001 -- 模拟新进程
    again = _read(client)
    assert _spots(again) == _spots(first)
    assert again["atlas"]["built_at"] > first["atlas"]["built_at"]


def test_slow_drawing_shows_the_old_map_first(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """论文很多时画得慢，先给旧图并说明正在重画，画完由轮询取走。"""
    _add(client, "Speculative Decoding with Draft Models", "2601.00001")
    first = _read(client)
    ready = threading.Event()

    def slowly(*args: Any, **more: Any) -> atlas_module.Saved:  # noqa: ANN401 -- 原样转交
        ready.wait(10)
        return atlas_module.draw(*args, **more)

    monkeypatch.setattr(router, "draw", slowly)
    monkeypatch.setattr(router, "_PATIENCE", 0.05)
    new = _add(client, "Video Token Compression", "2604.00004")
    waiting = _read(client)
    assert waiting["atlas"] == first["atlas"]
    assert waiting["job"]["status"] == "running"
    assert waiting["job"]["stage"]
    ready.set()
    monkeypatch.setattr(router, "_PATIENCE", 5)
    done = _read(client)
    assert (done["job"]["status"], new in _spots(done)) == ("idle", True)


def test_failed_drawing_keeps_the_old_map_and_can_be_retried(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """画不出来时旧图照常可看，下次打开再试。"""
    _add(client, "Speculative Decoding with Draft Models", "2601.00001")
    first = _read(client)

    def broken(*_args: Any, **_more: Any) -> None:  # noqa: ANN401 -- 原样转交
        raise RuntimeError

    with monkeypatch.context() as patch:
        patch.setattr(router, "draw", broken)
        _add(client, "Video Token Compression", "2604.00004")
        failed = _read(client)
    assert failed["atlas"] == first["atlas"]
    assert (failed["job"]["status"], bool(failed["job"]["error"])) == ("error", True)
    again = _read(client)
    assert (again["job"]["status"], len(_spots(again))) == ("idle", 2)


def test_refresh_tidies_the_map_once(client: TestClient) -> None:
    """连着整理两次，第二次点都不动。"""
    for number in range(1, 7):
        _add(client, f"Speculative Decoding Study {number}", f"2601.0000{number}")
        _read(client)
    once = client.post(_URL, json={"action": "refresh"}).json()
    twice = client.post(_URL, json={"action": "refresh"}).json()
    assert _spots(once) == _spots(twice)
    assert once["job"]["status"] == "idle"


def test_papers_from_the_latest_edition_appear_as_candidates(
    client: TestClient,
) -> None:
    """今日刊推荐过的新论文放到它最像的地方；较早一期的不再出现。"""
    _add(client, "Speculative Decoding with Draft Models", "2601.00001")
    store = ExploreStore(client.app.state.data_dir)

    def edition(date: str, aid: str, title: str) -> Edition:
        card = PaperCard(
            key=f"arxiv:{aid}",
            arxiv_id=aid,
            title=title,
            abstract="Speculative decoding with a small draft model.",
        )
        return Edition(
            date=date,
            lang="zh",
            headline="。",
            stories=[],
            shelves=[],
            papers={card.key: card},
            built_at=0,
        )

    store.write("editions/2026-12-28", edition("2026-12-28", "2612.00001", "Old Draft"))
    store.write(
        "editions/2026-12-29",
        edition("2026-12-29", "2612.00002", "Faster Speculative Decoding"),
    )
    nodes = _read(client)["atlas"]["nodes"]
    found = [node["key"] for node in nodes if node["kind"] == "candidate"]
    assert found == ["arxiv:2612.00002"]


def test_map_is_for_local_use_only(server_client: TestClient) -> None:
    """多人部署不开放。"""
    assert server_client.get(_URL).status_code == 403  # noqa: PLR2004 -- HTTP 状态码
