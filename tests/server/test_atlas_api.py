"""星图接口：论文库变了自动接着画，画不完或画不成时旧图照常可看。"""

from __future__ import annotations

import asyncio
import threading
import time
from functools import partial
from typing import TYPE_CHECKING, Any

import pytest
from conftest import force_status, mk_task_row, store_call

from texlate.server.explore import atlas as atlas_module
from texlate.server.explore import atlas_service as service
from texlate.server.explore.atlas import Notes
from texlate.server.explore.storage import ExploreStore
from texlate.server.local_agents import AgentError
from texlate.server.schemas.explore import AtlasEdge, Edition, PaperCard

if TYPE_CHECKING:
    from starlette.testclient import TestClient

    from texlate.server.explore.annotating import Progress
    from texlate.server.explore.atlas_brief import AtlasBrief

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

    monkeypatch.setattr(service, "draw", slowly)
    monkeypatch.setattr(service, "_PATIENCE", 0.05)
    new = _add(client, "Video Token Compression", "2604.00004")
    waiting = _read(client)
    assert waiting["atlas"] == first["atlas"]
    assert waiting["job"]["status"] == "running"
    assert waiting["job"]["stage"]
    ready.set()
    monkeypatch.setattr(service, "_PATIENCE", 5)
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
        patch.setattr(service, "draw", broken)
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


# ---------- 助手的标注 ----------


class _Author:
    """写标注的助手：说两句进展，等放行以后交出标注，或照 ``trouble`` 失败。"""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.runs = 0
        self.ready = asyncio.Event()
        self.trouble: Exception | None = None
        monkeypatch.setattr(service, "annotate", self._annotate)

    async def _annotate(
        self, chart: AtlasBrief, agent: str, progress: Progress
    ) -> Notes:
        self.runs += 1
        progress.say("标好1条关系")
        await self.ready.wait()
        if self.trouble:
            raise self.trouble
        one, other = sorted(key for i in chart.islands.values() for key in i.papers)
        edge = AtlasEdge(
            source=one, target=other, kind="contrasts", weight=1, note="一快一省。"
        )
        return Notes(edges=[edge], lang=chart.lang, agent=agent, model="m", built_at=1)

    def finish(self, client: TestClient) -> dict[str, Any]:
        """放行，等到作业结束。"""
        client.portal.call(self.ready.set)
        for _ in range(500):
            state = _read(client)
            if state["job"]["status"] != "running":
                return state
            time.sleep(0.01)
        raise AssertionError(state["job"])


@pytest.fixture
def author(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> _Author:
    """一座两篇论文的库，和一个听安排的助手。"""
    _add(client, "Speculative Decoding with Draft Models", "2601.00001")
    _add(client, "Sparse Attention for Long Context", "2602.00002")
    return _Author(monkeypatch)


def _annotate(client: TestClient) -> dict[str, Any]:
    return client.post(_URL, json={"action": "annotate"}).json()


def _contrasts(state: dict[str, Any]) -> list[str]:
    edges = state["atlas"]["edges"]
    return [edge["note"] for edge in edges if edge["kind"] == "contrasts"]


def test_the_old_map_stays_on_show_while_notes_are_written(
    client: TestClient, author: _Author
) -> None:
    before = _read(client)
    _annotate(client)
    waiting = _annotate(client)
    assert waiting["atlas"] == before["atlas"]
    assert waiting["job"]["status"] == "running"
    done = author.finish(client)
    assert (done["job"]["status"], author.runs) == ("idle", 1)
    assert _contrasts(done) == ["一快一省。"]
    assert (done["atlas"]["agent"], done["atlas"]["model"]) == ("claude", "m")
    assert _spots(done) == _spots(before)


def test_progress_says_what_was_just_written(
    client: TestClient, author: _Author
) -> None:
    assert "正在找出各篇的要点和原文" in _annotate(client)["job"]["stage"]
    for _ in range(500):
        stage = _read(client)["job"]["stage"]
        if "标好1条关系" in stage:
            break
        time.sleep(0.01)
    else:
        raise AssertionError(stage)
    author.finish(client)


def test_notes_survive_a_restart_and_a_growing_library(
    client: TestClient, author: _Author
) -> None:
    _annotate(client)
    author.finish(client)
    atlas = client.app.state.atlas_service
    atlas._saved = atlas._notes = None  # noqa: SLF001 -- 模拟新进程
    _add(client, "Reward Models for Reasoning", "2603.00003")
    assert _contrasts(_read(client)) == ["一快一省。"]


@pytest.mark.parametrize(
    ("trouble", "reason"),
    [
        (AgentError("Claude Code没有登录"), "Claude Code没有登录"),
        (ValueError("夹带的原文"), "标注没有写成，星图还是原来的样子。可以再试一次"),
    ],
    ids=["助手自己说了原因", "意外"],
)
def test_failed_notes_leave_the_map_as_it_was(
    client: TestClient, author: _Author, trouble: Exception, reason: str
) -> None:
    before = _read(client)
    author.trouble = trouble
    _annotate(client)
    failed = author.finish(client)
    assert (failed["job"]["status"], failed["job"]["error"]) == ("error", reason)
    assert failed["atlas"] == before["atlas"]
    author.trouble = None
    _annotate(client)
    assert _contrasts(author.finish(client)) == ["一快一省。"]


def test_notes_in_the_other_language_wait_until_it_is_back(
    client: TestClient, author: _Author
) -> None:
    """换成英文界面时不摆中文的标注，换回来还在。"""
    _annotate(client)
    author.finish(client)
    seen = []
    for lang in ("en", "zh-CN"):
        client.put("/api/settings", json={"target_lang": lang})
        seen.append(_contrasts(_read(client)))
    assert seen == [[], ["一快一省。"]]


def test_closing_the_app_does_not_wait_for_the_assistant(
    client: TestClient, author: _Author
) -> None:
    _annotate(client)
    client.portal.call(client.app.state.atlas_service.close)
    assert _read(client)["job"]["status"] == "idle"
    assert not author.ready.is_set()


def test_an_empty_library_has_nothing_to_write_about(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    author = _Author(monkeypatch)
    assert _annotate(client)["job"]["status"] == "idle"
    assert author.runs == 0
