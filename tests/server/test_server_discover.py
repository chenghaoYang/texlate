"""discover 路由契约：白名单 400、分页 clamp、id 闸、TTL 缓存、上游故障面。

``_ax_get`` 全程打桩——不触真 alphaXiv；端点侧只验「桩回包 → HTTP 面」
的映射（404→``available:false`` 链、上游失败 → 502 和三种错误码、
正/负结果同入 TTL 缓存）。榜单怎么取、怎么写关系见
``test_explore_charts``。
"""

from __future__ import annotations

from http import HTTPStatus
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any

import httpx
import pytest
from explore_upstream import Upstream

from texlate.server.http import _ApiError
from texlate.server.routers import discover as discover_mod
from texlate.server.schemas.discover import Chart

if TYPE_CHECKING:
    from collections.abc import Iterator

    from starlette.testclient import TestClient


class _Resp:
    """``_ax_get`` 回包桩——``status_code``/``json()``/``content`` 三面。"""

    def __init__(
        self,
        status: int = 200,
        json_data: object = None,
        content: bytes = b"",
        json_exc: Exception | None = None,
    ) -> None:
        self.status_code = status
        self._json = json_data
        self.content = content
        self._json_exc = json_exc

    def json(self) -> object:
        if self._json_exc is not None:
            raise self._json_exc
        return self._json


def _stub_ax(
    monkeypatch: pytest.MonkeyPatch,
    routes: dict[str, _Resp | Exception],
) -> list[tuple[str, dict[str, Any] | None]]:
    """``discover._ax_get`` 打桩成 path→回包/异常 路由表；返回调用日志。"""
    calls: list[tuple[str, dict[str, Any] | None]] = []

    async def fake(path: str, params: dict[str, Any] | None = None) -> _Resp:
        calls.append((path, params))
        out = routes.get(path, _Resp(404))
        if isinstance(out, Exception):
            raise out
        return out

    monkeypatch.setattr(discover_mod, "_ax_get", fake)
    return calls


def _stub_charts(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    chart: Chart | None = Chart(page=1, papers=[], at=5.0),  # noqa: B008 -- 只读
) -> list[tuple[object, ...]]:
    """换掉榜单服务，返回它收到的参数。"""
    asked: list[tuple[object, ...]] = []

    async def page(*wanted: object) -> Chart | None:
        asked.append(wanted)
        return chart

    stub = SimpleNamespace(page=page, close=client.app.state.explore_charts.close)
    monkeypatch.setattr(client.app.state, "explore_charts", stub)
    return asked


@pytest.fixture(autouse=True)
def _clear_caches() -> Iterator[None]:
    """模块级 TTL 缓存前后清场——同键残留会让上游桩漏调/串用例。"""
    caches = (
        discover_mod._search_cache,  # noqa: SLF001
        discover_mod._overview_cache,  # noqa: SLF001
        discover_mod._og_cache,  # noqa: SLF001
    )
    for c in caches:
        c._d.clear()  # noqa: SLF001
    yield
    for c in caches:
        c._d.clear()  # noqa: SLF001


class TestTtlCache:
    def test_hit_and_miss(self) -> None:
        c = discover_mod._TtlCache[int](ttl=60, max_entries=4)  # noqa: SLF001
        assert c.get("a") is None
        c.put("a", 1)
        assert c.get("a") == 1

    def test_expiry(self) -> None:
        c = discover_mod._TtlCache[int](ttl=-1.0, max_entries=4)  # noqa: SLF001
        c.put("a", 1)
        assert c.get("a") is None  # 过期即缺席
        assert "a" not in c._d  # noqa: SLF001 -- 顺手摘除是契约的一部分

    def test_lru_evict(self) -> None:
        c = discover_mod._TtlCache[int](ttl=60, max_entries=2)  # noqa: SLF001
        c.put("a", 1)
        c.put("b", 2)
        assert c.get("a") == 1  # touch → b 沉底成逐出候选
        third = 3
        c.put("c", third)
        assert c.get("b") is None
        assert c.get("a") == 1
        assert c.get("c") == third


class TestCheckedArxivId:
    @pytest.mark.parametrize(
        ("raw", "expect"),
        [
            ("2401.00001", "2401.00001"),
            ("2401.00001v2", "2401.00001v2"),
            ("hep-th/9901001", "hep-th/9901001"),
            ("math.GT/0309136", "math/0309136"),  # canon 剥旧形 class
            ("hep-th/9901001v11", "hep-th/9901001v11"),
            ("  2401.00001/\n", "2401.00001"),
            ("arXiv:2401.00001", "2401.00001"),
        ],
    )
    def test_accept(self, raw: str, expect: str) -> None:
        assert discover_mod._checked_arxiv_id(raw) == expect  # noqa: SLF001

    @pytest.mark.parametrize(
        "raw",
        [
            "",
            "not-an-id!!",
            "2401.0000123",  # 新形小数点后 4–5 位
            "1234.123456",  # 6 位——旧私有正则的漂移放行面
            "2401.00001v0",  # v0 非合法版本
            "../etc/passwd",
        ],
    )
    def test_reject(self, raw: str) -> None:
        with pytest.raises(_ApiError) as exc_info:
            discover_mod._checked_arxiv_id(raw)  # noqa: SLF001
        assert exc_info.value.status == HTTPStatus.BAD_REQUEST
        assert exc_info.value.body["code"] == "invalid_request"


class TestFeed:
    def test_topic_catalog(self, client: TestClient) -> None:
        categories = {c["value"]: c for c in client.get("/api/discover/topics").json()}
        cs = categories["Computer Science"]
        assert {
            "value": "cs.CV",
            "label": "computer-vision-and-pattern-recognition",
        } in cs["subcategories"]
        assert {"value": "reasoning", "label": "reasoning"} in cs["custom_categories"]
        assert set(categories) == {"Computer Science"}
        assert any(t["value"] == "stat.ML" for t in cs["subcategories"])

    def test_asks_for_the_page_it_is_told(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        asked = _stub_charts(client, monkeypatch)
        url = "/api/discover/feed"
        assert client.get(url).json() == {
            "page": 1,
            "papers": [],
            "library": {},
            "themes": [],
            "hues": {},
            "at": 5.0,
            "trouble": None,
        }
        client.get(
            url,
            params={
                "sort": "Likes",
                "interval": "All time",
                "page": 500,
                "topic": ["cs.CV", "reasoning"],
            },
        )
        client.get(url, params={"page": 0})
        assert asked == [
            ("local", "Hot", "7 Days", 1, ()),
            ("local", "Likes", "All time", 100, ["cs.CV", "reasoning"]),
            ("local", "Hot", "7 Days", 1, ()),
        ]

    @pytest.mark.parametrize("wrong", [{"sort": "Bogus"}, {"interval": "Bogus"}])
    def test_unknown_order_or_period_is_refused(
        self, client: TestClient, wrong: dict[str, str]
    ) -> None:
        r = client.get("/api/discover/feed", params=wrong)
        assert r.status_code == HTTPStatus.BAD_REQUEST
        assert r.json()["code"] == "invalid_request"

    @pytest.mark.parametrize(
        ("answer", "code"),
        [(429, "discover_limited"), (503, "discover_upstream")],
    )
    def test_never_fetched_and_alphaxiv_refuses(
        self, client: TestClient, answer: int, code: str
    ) -> None:
        client.app.state.explore_sources.alphaxiv = (
            Upstream(alphaxiv=lambda _: httpx.Response(answer)).sources().alphaxiv
        )
        r = client.get("/api/discover/feed")
        assert r.status_code == HTTPStatus.BAD_GATEWAY
        assert r.json()["code"] == code

    def test_server_mode_lists_ranks_without_anyones_library(
        self, server_client: TestClient
    ) -> None:
        rows = [{"universal_paper_id": "2612.00001", "title": "Drafts"}]
        upstream = Upstream(
            alphaxiv=lambda _: httpx.Response(200, json={"papers": rows})
        )
        server_client.app.state.explore_sources = upstream.sources()
        r = server_client.get("/api/discover/feed")
        assert [card["title"] for card in r.json()["papers"]] == ["Drafts"]
        assert r.json()["library"] == {}


class TestSearch:
    def test_empty_q(self, client: TestClient) -> None:
        r = client.get("/api/discover/search", params={"q": "   "})
        assert r.status_code == HTTPStatus.BAD_REQUEST

    def test_long_q(self, client: TestClient) -> None:
        r = client.get(
            "/api/discover/search",
            params={"q": "x" * (discover_mod._SEARCH_Q_MAX + 1)},  # noqa: SLF001
        )
        assert r.status_code == HTTPStatus.BAD_REQUEST

    def test_hits_come_with_a_card(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        hit = {
            "paperId": "2212.01234",
            "title": "Draft  Models",
            "snippet": "Nov 30, 2022 • A small model drafts.",
        }
        article = {"paperId": "2612.draft-models", "title": "An Article"}
        rows = [hit, article, {"paperId": "p1"}, {"title": "No Address"}]
        calls = _stub_ax(monkeypatch, {"/search/v2/paper/fast": _Resp(200, rows)})
        first, second, *others = client.get(
            "/api/discover/search", params={"q": "kv cache"}
        ).json()
        assert first["paperId"] == "2212.01234"
        card = first["card"]
        assert (card["key"], card["title"], card["published"], card["summary"]) == (
            "arxiv:2212.01234",
            "Draft Models",
            "2022-12",
            "A small model drafts.",
        )
        only_there = second["card"]
        assert (only_there["key"], only_there["arxiv_id"], only_there["image"]) == (
            *("alphaxiv:2612.draft-models", "", ""),
        )
        assert [one["card"] for one in others] == [None, None]
        assert calls[0][1]["includePrivate"] == "false"
        client.get("/api/discover/search", params={"q": "kv cache"})
        assert len(calls) == 1

    def test_wrong_shape(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        _stub_ax(
            monkeypatch,
            {"/search/v2/paper/fast": _Resp(200, {"oops": 1})},
        )
        r = client.get("/api/discover/search", params={"q": "x"})
        assert r.status_code == HTTPStatus.BAD_GATEWAY
        assert r.json()["code"] == "discover_upstream"

    @pytest.mark.parametrize(
        ("answer", "code"),
        [
            (httpx.Response(429), "discover_limited"),
            (httpx.Response(500), "discover_upstream"),
            (httpx.ReadTimeout("slow"), "discover_upstream"),
            (httpx.ConnectError("no route"), "discover_unreachable"),
        ],
    )
    def test_a_failed_search_says_which_kind_of_failure(
        self,
        client: TestClient,
        monkeypatch: pytest.MonkeyPatch,
        answer: httpx.Response | httpx.HTTPError,
        code: str,
    ) -> None:
        def handle(_: httpx.Request) -> httpx.Response:
            if isinstance(answer, httpx.HTTPError):
                raise answer
            return answer

        alphaxiv = httpx.AsyncClient(
            base_url="https://api.alphaxiv.org", transport=httpx.MockTransport(handle)
        )
        monkeypatch.setattr(discover_mod, "_client", lambda: alphaxiv)
        r = client.get("/api/discover/search", params={"q": "x"})
        assert r.status_code == HTTPStatus.BAD_GATEWAY
        assert r.json()["code"] == code


class TestOverview:
    _AID = "2401.00001"
    _URL = f"/api/discover/overview/{_AID}"

    def test_bad_id(self, client: TestClient) -> None:
        r = client.get("/api/discover/overview/not-an-id!!")
        assert r.status_code == HTTPStatus.BAD_REQUEST
        assert r.json()["code"] == "invalid_request"

    def test_legacy_404_negative_cached(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        calls = _stub_ax(monkeypatch, {})
        r = client.get(self._URL)
        assert r.status_code == HTTPStatus.OK
        assert r.json() == {"available": False}
        # 负结果也进缓存——第二次不再打穿上游链
        r2 = client.get(self._URL)
        assert r2.json() == {"available": False}
        assert len(calls) == 1

    def test_happy_zh(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        calls = _stub_ax(
            monkeypatch,
            {
                f"/papers/v3/legacy/{self._AID}": _Resp(
                    200, {"paper": {"paper_version": {"id": "pv1"}}}
                ),
                "/papers/v3/pv1/overview/status": _Resp(
                    200, {"translations": {"zh": {"state": "done"}}}
                ),
                "/papers/v3/pv1/overview/zh": _Resp(
                    200, {"title": "T", "overview": {"x": 1}}
                ),
            },
        )
        r = client.get(self._URL)
        assert r.status_code == HTTPStatus.OK
        body = r.json()
        assert body["available"] is True
        assert body["lang"] == "zh"
        assert body["title"] == "T"
        assert body["arxiv_id"] == self._AID
        assert body["alphaxiv_url"].endswith(self._AID)
        client.get(self._URL)
        # 三步链只走一遍——正结果入缓存，第二次请求不再打上游
        assert [p for p, _params in calls] == [
            f"/papers/v3/legacy/{self._AID}",
            "/papers/v3/pv1/overview/status",
            "/papers/v3/pv1/overview/zh",
        ]

    def test_en_fallback(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        _stub_ax(
            monkeypatch,
            {
                f"/papers/v3/legacy/{self._AID}": _Resp(
                    200, {"paper": {"paper_version": {"id": "pv2"}}}
                ),
                "/papers/v3/pv2/overview/status": _Resp(
                    200, {"state": "done", "translations": {}}
                ),
                "/papers/v3/pv2/overview/en": _Resp(200, {"title": "E"}),
            },
        )
        body = client.get(self._URL).json()
        assert body["available"] is True
        assert body["lang"] == "en"
        assert body["title"] == "E"

    def test_the_guide_comes_in_the_language_asked_for(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        _stub_ax(
            monkeypatch,
            {
                f"/papers/v3/legacy/{self._AID}": _Resp(
                    200, {"paper": {"paper_version": {"id": "pv4"}}}
                ),
                "/papers/v3/pv4/overview/status": _Resp(
                    200, {"state": "done", "translations": {"zh": {"state": "done"}}}
                ),
                "/papers/v3/pv4/overview/en": _Resp(200, {"title": "E"}),
                "/papers/v3/pv4/overview/zh": _Resp(200, {"title": "中"}),
            },
        )
        asked = {
            lang: client.get(self._URL, params={"lang": lang}).json()["title"]
            for lang in ("en", "zh")
        }
        assert asked == {"en": "E", "zh": "中"}

    def test_not_generated(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        _stub_ax(
            monkeypatch,
            {
                f"/papers/v3/legacy/{self._AID}": _Resp(
                    200, {"paper": {"paper_version": {"id": "pv3"}}}
                ),
                "/papers/v3/pv3/overview/status": _Resp(200, {"translations": {}}),
            },
        )
        assert client.get(self._URL).json() == {"available": False}

    def test_upstream_5xx(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        _stub_ax(monkeypatch, {f"/papers/v3/legacy/{self._AID}": _Resp(500)})
        r = client.get(self._URL)
        assert r.status_code == HTTPStatus.BAD_GATEWAY
        assert r.json()["code"] == "discover_upstream"

    def test_bad_legacy_shape(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        _stub_ax(
            monkeypatch,
            {f"/papers/v3/legacy/{self._AID}": _Resp(200, {"paper": {}})},
        )
        r = client.get(self._URL)
        assert r.status_code == HTTPStatus.BAD_GATEWAY
        assert r.json()["code"] == "discover_upstream"


class TestOg:
    def test_ok_cached(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        calls = _stub_ax(
            monkeypatch,
            {"/open-graph/v1/paper/2401.00001": _Resp(200, content=b"PNG")},
        )
        r = client.get("/api/discover/og/2401.00001")
        assert r.status_code == HTTPStatus.OK
        assert r.content == b"PNG"
        assert r.headers["content-type"] == "image/png"
        assert r.headers["cache-control"] == "private, max-age=86400"
        client.get("/api/discover/og/2401.00001")
        assert len(calls) == 1

    def test_404(self, client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
        _stub_ax(monkeypatch, {})
        r = client.get("/api/discover/og/2401.00002")
        assert r.status_code == HTTPStatus.NOT_FOUND

    def test_bad_id(self, client: TestClient) -> None:
        r = client.get("/api/discover/og/bogus!!")
        assert r.status_code == HTTPStatus.BAD_REQUEST
