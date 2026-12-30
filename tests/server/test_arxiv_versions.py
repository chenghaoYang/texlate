"""``GET /api/arxiv/{arxiv_id}/versions`` 路由契约与缓存行为测试。"""

from __future__ import annotations

import json
from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING

import httpx
import pytest
from conftest import FakeClock, mk_fetcher

from texlate.arxiv.fetch import Fetcher
from texlate.arxiv.ratelimit import RateLimiter
from texlate.server.explore import sources as sources_mod
from texlate.server.explore.sources import Sources
from texlate.server.routers import tasks as tasks_mod

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator

    from starlette.testclient import TestClient


@pytest.fixture(autouse=True)
def _clear_versions_cache() -> Iterator[None]:
    """每个用例前后清空模块级版本缓存，避免串键漏调上游桩。"""
    tasks_mod._versions_cache._d.clear()  # noqa: SLF001 -- 测试清理模块级缓存
    yield
    tasks_mod._versions_cache._d.clear()  # noqa: SLF001 -- 测试清理模块级缓存


def _upstream(
    client: TestClient, handler: Callable[[httpx.Request], httpx.Response]
) -> list[httpx.Request]:
    """换上由 ``handler`` 回答的 arXiv，返回收到的请求。"""
    seen: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    client.app.state.explore_sources = Sources(fetcher=mk_fetcher(answer, FakeClock()))
    return seen


def test_versions_base_and_versioned_share_cache(client: TestClient) -> None:
    """base ID 与带 ``vN`` ID 均归一至 base，升序返回并共享 TTL 缓存。"""
    seen = _upstream(
        client,
        lambda _req: httpx.Response(
            HTTPStatus.OK,
            headers={
                "Content-Disposition": 'attachment; filename="arXiv-2612.04545v3.tar.gz"'
            },
        ),
    )

    r1 = client.get("/api/arxiv/2612.04545/versions")
    assert r1.status_code == HTTPStatus.OK
    assert r1.json() == {
        "arxiv_id": "2612.04545",
        "latest": 3,
        "versions": ["v1", "v2", "v3"],
    }
    assert len(seen) == 1
    assert seen[0].method == "HEAD"
    assert str(seen[0].url) == "https://arxiv.org/src/2612.04545"

    # 第二次查询同论文（带显式 v1）直接命中 base ID TTL 缓存
    r2 = client.get("/api/arxiv/2612.04545v1/versions")
    assert r2.status_code == HTTPStatus.OK
    assert r2.json() == r1.json()
    assert len(seen) == 1


def test_versions_old_style_id_and_prefix(client: TestClient) -> None:
    """旧式 ``archive/NNNNNNN`` 与 ``arXiv:`` 前缀均可正确探测版本。"""
    seen = _upstream(
        client,
        lambda req: httpx.Response(
            HTTPStatus.OK,
            headers={
                "Content-Disposition": (
                    'attachment; filename="hep-th9901001v2.tar.gz"'
                    if "hep-th/9901001" in str(req.url)
                    else 'attachment; filename="2612.04545v1.pdf"'
                )
            },
        ),
    )

    r_old = client.get("/api/arxiv/hep-th/9901001/versions")
    assert r_old.status_code == HTTPStatus.OK
    assert r_old.json() == {
        "arxiv_id": "hep-th/9901001",
        "latest": 2,
        "versions": ["v1", "v2"],
    }

    r_prefixed = client.get("/api/arxiv/arXiv:2612.04545v2/versions")
    assert r_prefixed.status_code == HTTPStatus.OK
    assert r_prefixed.json() == {
        "arxiv_id": "2612.04545",
        "latest": 1,
        "versions": ["v1"],
    }
    assert [str(req.url) for req in seen] == [
        "https://arxiv.org/src/hep-th/9901001",
        "https://arxiv.org/src/2612.04545",
    ]


def test_versions_unknown_when_no_cd_version(client: TestClient) -> None:
    """200 响应缺少 ``Content-Disposition`` 版本号时返回 ``latest: null`` 与空列表。"""
    _upstream(client, lambda _req: httpx.Response(HTTPStatus.OK))

    r = client.get("/api/arxiv/2612.04545/versions")
    assert r.status_code == HTTPStatus.OK
    assert r.json() == {"arxiv_id": "2612.04545", "latest": None, "versions": []}


@pytest.mark.parametrize("raw_id", ["not-a-valid-id", "2612.04545v0", "2401.123456"])
def test_versions_invalid_id_returns_400(client: TestClient, raw_id: str) -> None:
    """非法 arXiv ID 或 ``v0`` 统一返回 400 ``invalid_arxiv_id``。"""
    r = client.get(f"/api/arxiv/{raw_id}/versions")
    assert r.status_code == HTTPStatus.BAD_REQUEST
    assert r.json()["code"] == "invalid_arxiv_id"


def test_versions_upstream_404_returns_404_uncached(client: TestClient) -> None:
    """arXiv 404 映射为 404 ``arxiv_not_found``，且不写入 TTL 缓存。"""
    seen = _upstream(client, lambda _req: httpx.Response(HTTPStatus.NOT_FOUND))

    r1 = client.get("/api/arxiv/2612.04545/versions")
    assert r1.status_code == HTTPStatus.NOT_FOUND
    assert r1.json()["code"] == "arxiv_not_found"

    r2 = client.get("/api/arxiv/2612.04545/versions")
    assert r2.status_code == HTTPStatus.NOT_FOUND
    expected_calls = 2
    assert len(seen) == expected_calls


def test_versions_upstream_5xx_and_transport_error_return_502(
    client: TestClient,
) -> None:
    """上游非 200/404 与传输层异常均映射为 502 ``arxiv_upstream``。"""
    _upstream(client, lambda _req: httpx.Response(HTTPStatus.SERVICE_UNAVAILABLE))
    r_503 = client.get("/api/arxiv/2612.04545/versions")
    assert r_503.status_code == HTTPStatus.BAD_GATEWAY
    assert r_503.json()["code"] == "arxiv_upstream"

    def _boom(request: httpx.Request) -> httpx.Response:
        msg = "connection refused"
        raise httpx.ConnectError(msg, request=request)

    _upstream(client, _boom)
    r_net = client.get("/api/arxiv/2612.04545/versions")
    assert r_net.status_code == HTTPStatus.BAD_GATEWAY
    assert r_net.json()["code"] == "arxiv_upstream"
    assert r_net.json()["detail"] == "arxiv upstream error"


def test_versions_empty_result_not_cached_and_huge_ver_clamped(
    client: TestClient,
) -> None:
    """无版本或异常大版本号不写入 30min 缓存，且 ``latest`` 钳制为 ``None``。"""
    seen = _upstream(
        client,
        lambda _req: httpx.Response(
            HTTPStatus.OK,
            headers={
                "content-disposition": 'attachment; filename="arXiv-2612.04545v999999.tar.gz"'
            },
        ),
    )
    r1 = client.get("/api/arxiv/2612.04545/versions")
    assert r1.status_code == HTTPStatus.OK
    assert r1.json() == {"arxiv_id": "2612.04545", "latest": None, "versions": []}
    r2 = client.get("/api/arxiv/2612.04545/versions")
    assert r2.status_code == HTTPStatus.OK
    assert len(seen) == 2  # noqa: PLR2004


def test_versions_encoded_slash_old_style_id(client: TestClient) -> None:
    """旧式 arXiv ID 经 ``%2F`` 编码后仍正常解析。"""
    _upstream(
        client,
        lambda _req: httpx.Response(
            HTTPStatus.OK,
            headers={
                "content-disposition": 'attachment; filename="arXiv-hep-th9901001v2.tar.gz"'
            },
        ),
    )
    r = client.get("/api/arxiv/hep-th%2F9901001/versions")
    assert r.status_code == HTTPStatus.OK
    assert r.json() == {
        "arxiv_id": "hep-th/9901001",
        "latest": 2,
        "versions": ["v1", "v2"],
    }


def _answered(_request: httpx.Request) -> httpx.Response:
    name = 'attachment; filename="arXiv-2612.04545v3.tar.gz"'
    return httpx.Response(HTTPStatus.OK, headers={"Content-Disposition": name})


def test_versions_are_not_asked_while_offline(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen = _upstream(client, _answered)
    monkeypatch.setenv("TEXLATE_OFFLINE", "1")
    refused = client.get("/api/arxiv/2612.04545/versions")
    assert refused.status_code == HTTPStatus.SERVICE_UNAVAILABLE
    assert refused.json()["code"] == "arxiv_unavailable"
    assert seen == []
    monkeypatch.delenv("TEXLATE_OFFLINE")
    assert client.get("/api/arxiv/2612.04545/versions").json()["latest"] == 3  # noqa: PLR2004


def test_versions_share_the_daily_budget_with_everything_else(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """记在翻译取源用的同一份计数里，探索的份额用完就不再发出，余下的留给翻译。"""
    upstream = httpx.Client(transport=httpx.MockTransport(_answered))
    monkeypatch.setattr(sources_mod, "Fetcher", partial(Fetcher, client=upstream))
    state = client.app.state.runner.source_cache().root / "ratelimit.json"
    limiter = RateLimiter(state)
    limiter.acquire("https://export.arxiv.org/api/query")
    assert client.get("/api/arxiv/2612.04545/versions").status_code == HTTPStatus.OK
    used = json.loads(state.read_text(encoding="utf-8"))
    assert used["requests_today"] == 2  # noqa: PLR2004 -- 先前一次，这里一次
    used["requests_today"] = sources_mod._ARXIV_SHARE  # noqa: SLF001 -- 探索的份额
    state.write_text(json.dumps(used), encoding="utf-8")
    refused = client.get("/api/arxiv/2612.00001/versions")
    assert refused.status_code == HTTPStatus.SERVICE_UNAVAILABLE
    assert json.loads(state.read_text(encoding="utf-8")) == used
