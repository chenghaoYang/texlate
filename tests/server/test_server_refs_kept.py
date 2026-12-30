"""M4：kept_refs CRUD/CASCADE/租户隔离 + refs.bib 三臂导出端点验收。

端点面（misc-pack 实现文档 §M4）：``GET/PUT/DELETE /api/task/{id}/refs/kept``
与 ``GET /api/task/{id}/refs.bib?keys=&all=1&download=1``；远端臂全部经
``refs._client`` 注入的 httpx client——测试用 ``MockTransport`` 桩死，
远端失败断言自动降级 ``@misc`` + ``X-Refs-Degraded`` 头，绝不 502。

用户自己上传的文件引用了什么不外传：``TestUploadsStayHome`` 数的是真正发往外面的请求。
"""

from __future__ import annotations

from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING

import httpx
import pytest
from conftest import (
    force_status,
    make_targz,
    mk_api_task,
    mk_task_row,
    reg_artifact,
    store_call,
)

from texlate.core.fs import UnreadableError
from texlate.server.routers import refs

if TYPE_CHECKING:
    from collections.abc import Callable
    from pathlib import Path

    from starlette.testclient import TestClient

ARXIV = "2401.00004"

_BIB = r"""
@string{jmlr = {Journal of Machine Learning Research}}
@article{Alpha2024,
  title   = {Alpha Paper},
  author  = {Doe, Jane},
  journal = jmlr,
  year    = {2024},
}
@misc{Beta2024, title = {Beta Paper}, year = {2023}}
"""

_BBL = r"""
\begin{thebibliography}{9}
\bibitem{Gamma2023} Gamma et al. Cool result. arXiv:2301.12345.
\bibitem{Delta2022} Delta et al. Old fashioned entry, no ids anywhere.
\end{thebibliography}
"""


def _mk_task(client: TestClient, **kw: object) -> str:
    """store 层建行（绕 HTTP 提交面——M1 keyless 闸与本件正交）。"""
    store = client.app.state.store
    row = store_call(client, partial(mk_task_row, store, **kw))
    return str(row["id"])


def _mk_src_task(client: TestClient, **kw: object) -> str:
    """建行 + 登记含 .bib/.bbl 的 src.tar 产物；缺省是有编号的公开论文。"""
    tid = _mk_task(client, **({"arxiv_id": ARXIV} | kw))
    blob = make_targz({"refs.bib": _BIB, "main.bbl": _BBL})
    reg_artifact(client, tid, "src_tar", "src.tar", blob)
    return tid


def _mock_client(
    handler: Callable[[httpx.Request], httpx.Response],
) -> httpx.AsyncClient:
    """``MockTransport`` 包出的 AsyncClient（替换 ``refs._client`` 面）。"""
    return httpx.AsyncClient(transport=httpx.MockTransport(handler), timeout=5.0)


def _fail_all(_req: httpx.Request) -> httpx.Response:
    return httpx.Response(502, text="upstream down")


# ------------------------------------------------------------ kept CRUD


class TestKeptCrud:
    def test_put_get_overwrite(self, client: TestClient) -> None:
        tid = _mk_task(client)
        r = client.put(
            f"/api/task/{tid}/refs/kept",
            json={
                "key": "Alpha2024",
                "payload": {"text": "Doe 2024", "meta": {"title": "Alpha"}},
            },
        )
        assert r.status_code == HTTPStatus.OK
        assert r.json() == {"kept": True}
        got = client.get(f"/api/task/{tid}/refs/kept").json()["kept"]
        assert got["Alpha2024"]["meta"]["title"] == "Alpha"
        # 同 key 覆盖
        client.put(
            f"/api/task/{tid}/refs/kept",
            json={"key": "Alpha2024", "payload": {"text": "v2"}},
        )
        got = client.get(f"/api/task/{tid}/refs/kept").json()["kept"]
        assert got["Alpha2024"]["text"] == "v2"

    def test_unkeep_and_delete(self, client: TestClient) -> None:
        tid = _mk_task(client)
        client.put(
            f"/api/task/{tid}/refs/kept",
            json={"key": "k1", "payload": {"text": "t"}},
        )
        # payload:null = unkeep（幂等）
        r = client.put(
            f"/api/task/{tid}/refs/kept", json={"key": "k1", "payload": None}
        )
        assert r.json() == {"kept": False}
        assert client.get(f"/api/task/{tid}/refs/kept").json()["kept"] == {}
        # 再 unkeep 仍 200（幂等）
        assert (
            client.put(
                f"/api/task/{tid}/refs/kept",
                json={"key": "k1", "payload": None},
            ).status_code
            == HTTPStatus.OK
        )
        # DELETE 未命中 → 404
        assert (
            client.delete(f"/api/task/{tid}/refs/kept/k1").status_code
            == HTTPStatus.NOT_FOUND
        )
        client.put(
            f"/api/task/{tid}/refs/kept",
            json={"key": "k2", "payload": {"text": "t"}},
        )
        r = client.delete(f"/api/task/{tid}/refs/kept/k2")
        assert r.status_code == HTTPStatus.OK
        assert client.get(f"/api/task/{tid}/refs/kept").json()["kept"] == {}

    def test_validation(self, client: TestClient) -> None:
        tid = _mk_task(client)
        base = f"/api/task/{tid}/refs/kept"
        assert (
            client.put(base, json={"payload": {}}).status_code == HTTPStatus.BAD_REQUEST
        )
        assert (
            client.put(base, json={"key": "x" * 161, "payload": {}}).status_code
            == HTTPStatus.BAD_REQUEST
        )
        assert (
            client.put(base, json={"key": "k", "payload": ["not", "dict"]}).status_code
            == HTTPStatus.BAD_REQUEST
        )
        # 64KB 闸（序列化后超限 → StoreError → 400）
        assert (
            client.put(
                base,
                json={"key": "k", "payload": {"text": "x" * 70000}},
            ).status_code
            == HTTPStatus.BAD_REQUEST
        )
        # 未知任务 → 404（租户闸同径）
        assert (
            client.get("/api/task/t_deadbeefdeadbeef/refs/kept").status_code
            == HTTPStatus.NOT_FOUND
        )

    def test_cascade_on_task_delete(self, client: TestClient) -> None:
        """任务删行 → kept_refs ON DELETE CASCADE 殉葬。"""
        tid = _mk_task(client)
        client.put(
            f"/api/task/{tid}/refs/kept",
            json={"key": "k1", "payload": {"text": "t"}},
        )
        force_status(client, tid, "done")
        client.post("/api/tasks/trash", json={"task_ids": [tid], "trashed": True})
        assert client.delete(f"/api/task/{tid}").status_code == HTTPStatus.OK
        store = client.app.state.store
        assert store_call(client, store.kept.kept_list, tid) == {}


class TestKeptTenant:
    def test_cross_tenant_404(self, server_client: TestClient) -> None:
        """BYOK 换租户 → kept 面不可见（与任务同 blast radius）。"""
        tid = mk_api_task(
            server_client, ARXIV, model="m", headers={"X-Texlate-Key": "k-A"}
        )
        ha, hb = {"X-Texlate-Key": "k-A"}, {"X-Texlate-Key": "k-B"}
        assert (
            server_client.put(
                f"/api/task/{tid}/refs/kept",
                json={"key": "k1", "payload": {"text": "t"}},
                headers=ha,
            ).status_code
            == HTTPStatus.OK
        )
        for method, url in (
            ("GET", f"/api/task/{tid}/refs/kept"),
            ("PUT", f"/api/task/{tid}/refs/kept"),
            ("DELETE", f"/api/task/{tid}/refs/kept/k1"),
            ("GET", f"/api/task/{tid}/refs.bib"),
        ):
            r = server_client.request(
                method,
                url,
                headers=hb,
                json={"key": "x", "payload": {}} if method == "PUT" else None,
            )
            assert r.status_code == HTTPStatus.NOT_FOUND, (method, url)


# ------------------------------------------------------------ refs.bib


class TestRefsBib:
    def test_lane_a_verbatim(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """.bib 命中 → verbatim 直出 + @STRING defs 闭包置顶。"""
        tid = _mk_src_task(client)
        monkeypatch.setattr(refs, "_client", lambda: _mock_client(_fail_all))
        r = client.get(f"/api/task/{tid}/refs.bib?keys=Alpha2024")
        assert r.status_code == HTTPStatus.OK
        assert r.headers["content-type"].startswith("text/x-bibtex")
        assert r.headers["X-Refs-Degraded"] == "0"
        body = r.text
        assert "@article{Alpha2024," in body
        assert "journal = jmlr" in body  # verbatim 不展开宏
        assert "@string{jmlr" in body  # defs 闭包随行

    def test_remote_hit_rewrites_key(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Lane B：bibitem 抽 arXiv id → DataCite bibtex → key 改写文档键。"""
        tid = _mk_src_task(client)

        def handler(req: httpx.Request) -> httpx.Response:
            assert "doi.org" in req.url.host
            return httpx.Response(
                200,
                text="@article{datacite_key,\n"
                "  title = {Gamma Paper},\n  year = {2023}\n}",
            )

        monkeypatch.setattr(refs, "_client", lambda: _mock_client(handler))
        r = client.get(f"/api/task/{tid}/refs.bib?keys=Gamma2023")
        assert r.headers["X-Refs-Degraded"] == "0"
        assert "@article{Gamma2023," in r.text
        assert "datacite_key" not in r.text  # key 已改写

    def test_remote_failure_degrades(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """远端臂全挂 → 自动退 ``@misc{note={text}}`` + degraded 头/注释。"""
        tid = _mk_src_task(client)
        monkeypatch.setattr(refs, "_client", lambda: _mock_client(_fail_all))
        r = client.get(f"/api/task/{tid}/refs.bib?keys=Gamma2023")
        assert r.status_code == HTTPStatus.OK  # 绝不 502
        assert r.headers["X-Refs-Degraded"] == "1"
        body = r.text
        assert "% degraded" in body
        assert "Gamma2023" in body.split("\n")[1]
        assert "@misc{Gamma2023," in body
        assert "note = {" in body

    def test_no_id_no_text_shell(self, client: TestClient) -> None:
        """无线索 key → ``@misc{key}`` 壳，不计 degraded（远端无从尝）。"""
        tid = _mk_task(client)
        r = client.get(f"/api/task/{tid}/refs.bib?keys=GhostKey")
        assert r.headers["X-Refs-Degraded"] == "0"
        assert "@misc{GhostKey}" in r.text

    def test_kept_default_and_all(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """keys 缺省=kept 全集；``all=1``=全可解 key；kept meta 合成字段。"""
        tid = _mk_src_task(client)
        monkeypatch.setattr(refs, "_client", lambda: _mock_client(_fail_all))
        client.put(
            f"/api/task/{tid}/refs/kept",
            json={
                "key": "KeptOnly",
                "payload": {
                    "text": "Kept text",
                    "meta": {"title": "Kept Title", "year": 2025},
                },
            },
        )
        # 缺省 → 只出 kept
        r = client.get(f"/api/task/{tid}/refs.bib")
        body = r.text
        assert "KeptOnly" in body
        assert "Alpha2024" not in body
        assert "title = {Kept Title}" in body
        # all=1 → universe（.bib ∪ bibitem ∪ kept）
        r = client.get(f"/api/task/{tid}/refs.bib?all=1")
        body = r.text
        for k in ("Alpha2024", "Beta2024", "Gamma2023", "Delta2022", "KeptOnly"):
            assert k in body, k

    def test_download_and_truncation(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        tid = _mk_src_task(client)
        monkeypatch.setattr(refs, "_client", lambda: _mock_client(_fail_all))
        r = client.get(f"/api/task/{tid}/refs.bib?keys=Alpha2024&download=1")
        cd = r.headers["Content-Disposition"]
        assert cd.startswith('attachment; filename="texlate-')
        assert cd.endswith('-refs.bib"')
        # 超 _MAX_REFS 截短 + X-Refs-Truncated
        many = ",".join(f"k{i}" for i in range(refs._MAX_REFS + 5))  # noqa: SLF001
        r = client.get(f"/api/task/{tid}/refs.bib?keys={many}")
        assert r.headers["X-Refs-Truncated"] == "1"
        assert "truncated" in r.text.split("\n")[1]

    def test_crossref_gate_rejects_low_overlap(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Crossref 末臂 title-overlap<0.5 → 拒收降级（不门控=毒导出）。"""
        tid = _mk_src_task(client)
        calls = {"n": 0}

        def handler(req: httpx.Request) -> httpx.Response:
            calls["n"] += 1
            if "crossref.org" in req.url.host:
                return httpx.Response(
                    200,
                    json={"message": {"items": [{"DOI": "10.1/unrelated"}]}},
                )
            # doi.org 回一个标题零重叠的 bibtex → 门控应拒
            return httpx.Response(200, text="@article{x,\n title = {Quantum Zebra},\n}")

        monkeypatch.setattr(refs, "_client", lambda: _mock_client(handler))
        r = client.get(f"/api/task/{tid}/refs.bib?keys=Delta2022")
        assert r.headers["X-Refs-Degraded"] == "1"
        assert "Quantum Zebra" not in r.text  # 门控拒收
        assert "@misc{Delta2022," in r.text

    def test_src_index_cache_hit_and_invalidation(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """``/refs.bib`` 缓存 ``SrcIndex``，源包替换或删除后自动失效。"""
        tid = _mk_src_task(client)
        monkeypatch.setattr(refs, "_client", lambda: _mock_client(_fail_all))
        real_loader = refs.bibexport.load_src_index
        calls = 0

        def counting_loader(path: Path | None) -> refs.bibexport.SrcIndex:
            nonlocal calls
            calls += 1
            return real_loader(path)

        monkeypatch.setattr(refs.bibexport, "load_src_index", counting_loader)

        r1 = client.get(f"/api/task/{tid}/refs.bib?keys=Alpha2024")
        r2 = client.get(f"/api/task/{tid}/refs.bib?keys=Alpha2024")
        assert r1.status_code == HTTPStatus.OK
        assert r2.status_code == HTTPStatus.OK
        assert "@article{Alpha2024," in r1.text
        assert "@article{Alpha2024," in r2.text
        assert calls == 1

        # 替换 src.tar 内容后缓存键变化，须重新加载。
        before_update = calls
        updated_bib = "@article{Updated2025, title = {Updated Paper}, year = {2025}}\n"
        blob = make_targz({"refs.bib": updated_bib})
        reg_artifact(client, tid, "src_tar", "src.tar", blob)
        r3 = client.get(f"/api/task/{tid}/refs.bib?keys=Updated2025")
        assert r3.status_code == HTTPStatus.OK
        assert "@article{Updated2025," in r3.text
        assert calls == before_update + 1

        # 源文件删除后不得命中旧缓存。
        before_delete = calls
        src_path = client.app.state.data_dir / "tasks" / tid / "src.tar"
        src_path.unlink()
        r4 = client.get(f"/api/task/{tid}/refs.bib?keys=Updated2025")
        assert r4.status_code == HTTPStatus.OK
        assert "@misc{Updated2025}" in r4.text
        assert calls == before_delete

    def test_unreadable_source_package_is_not_taken_for_an_empty_one(
        self, tmp_path: Path
    ) -> None:
        """没有源码包和包坏了都是没有条目；一时读不出来要说出来，不能当成论文没有文献。"""
        load = refs.bibexport.load_src_index
        assert not load(None).bib
        assert not load(tmp_path / "gone.tar").bib
        whole = make_targz({"refs.bib": _BIB})
        damaged = tmp_path / "damaged.tar"
        damaged.write_bytes(whole[: len(whole) // 2])
        assert not load(damaged).bib
        # 目录打不开，和没有权限、网络盘断开一样带着系统错误号
        with pytest.raises(UnreadableError):
            load(tmp_path)


# ------------------------------------------------------------ 上传的文件不外传

_PRINTED = "A. Vaswani, N. Shazeer, et al. Attention is all you need. In NeurIPS, 2017."
_FOUND = {
    "title": "Attention is All you Need",
    "year": 2017,
    "externalIds": {"ArXiv": "1706.03762"},
}


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> list[httpx.Request]:
    """真正发往外面的请求。都有回应，漏出去一条就会被数到。"""
    out: list[httpx.Request] = []

    async def reply(
        _self: httpx.AsyncHTTPTransport, request: httpx.Request
    ) -> httpx.Response:
        out.append(request)
        path = request.url.path
        if path.endswith("/search/match"):
            return httpx.Response(200, json={"data": [_FOUND]}, request=request)
        if path.endswith("/paper/batch"):
            return httpx.Response(200, json=[_FOUND], request=request)
        return httpx.Response(200, text="@article{x, title = {X},}", request=request)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", reply)
    for cache in (refs._meta_cache, refs._neg_cache):  # noqa: SLF001
        monkeypatch.setattr(cache, "_d", type(cache._d)())  # noqa: SLF001
    return out


class TestUploadsStayHome:
    """没有 arXiv 编号的文件：没有点过就一条也不发。"""

    @pytest.fixture
    def tid(self, client: TestClient) -> str:
        return _mk_src_task(client, arxiv_id=None, kind="upload_tex")

    def _look_up(self, client: TestClient, tid: str, **body: object) -> httpx.Response:
        return client.post(f"/api/task/{tid}/refs/lookup", json=body)

    def test_opening_sends_nothing(
        self, client: TestClient, tid: str, sent: list[httpx.Request]
    ) -> None:
        """打开时要的几样全取一遍，再替页面自作主张整批去查。"""
        for path in ("", "/files", "/reader", "/reading", "/refs/kept", "/refs.bib"):
            client.get(f"/api/task/{tid}{path}")
        r = self._look_up(
            client, tid, refs=[{"key": "a", "arxivId": "1706.03762"}, {"key": "b"}]
        )
        assert r.status_code == HTTPStatus.FORBIDDEN
        assert r.json()["code"] == "refs_private"
        assert sent == []

    def test_a_single_entry_needs_a_click(
        self, client: TestClient, tid: str, sent: list[httpx.Request]
    ) -> None:
        one = [{"key": "a", "arxivId": "1706.03762"}]
        assert self._look_up(client, tid, refs=one).status_code == HTTPStatus.FORBIDDEN
        assert sent == []
        r = self._look_up(client, tid, refs=one, asked=True)
        assert r.json()["meta"]["a"]["title"] == _FOUND["title"]
        assert len(sent) == 1

    def test_a_click_covers_one_entry(
        self, client: TestClient, tid: str, sent: list[httpx.Request]
    ) -> None:
        two = [{"key": k, "arxivId": f"1706.0376{k}"} for k in "12"]
        r = self._look_up(client, tid, refs=two, asked=True)
        assert r.status_code == HTTPStatus.FORBIDDEN
        assert sent == []

    def test_entry_without_number_is_found_by_title(
        self, client: TestClient, tid: str, sent: list[httpx.Request]
    ) -> None:
        """发出去的只有印着的题目，作者和出处不跟着走。"""
        refs_ = [{"key": "a", "text": _PRINTED}]
        r = self._look_up(client, tid, refs=refs_, asked=True)
        assert r.json()["meta"]["a"]["arxivId"] == "1706.03762"
        assert sent[0].url.params["query"] == "Attention is all you need"
        assert "Vaswani" not in str(sent[0].url)

    def test_another_paper_is_not_taken_for_it(
        self, client: TestClient, tid: str, sent: list[httpx.Request]
    ) -> None:
        text = "J. Doe. Sparse rewards in long horizon robotics. In CoRL, 2025."
        r = self._look_up(client, tid, refs=[{"key": "a", "text": text}], asked=True)
        assert r.json() == {"meta": {}, "degraded": False}
        assert len(sent) == 1

    def test_bib_is_written_as_printed(
        self, client: TestClient, tid: str, sent: list[httpx.Request]
    ) -> None:
        r = client.get(f"/api/task/{tid}/refs.bib")
        assert sent == []
        assert r.headers["X-Refs-Degraded"] == "0"
        assert "nothing was looked up online" in r.text
        assert "note = {Gamma et al. Cool result. arXiv:2301.12345.}" in r.text
        online = client.get(f"/api/task/{tid}/refs.bib?online=1").text
        assert sent
        assert "nothing was looked up online" not in online

    def test_public_papers_are_looked_up_as_before(
        self, client: TestClient, sent: list[httpx.Request]
    ) -> None:
        tid = _mk_src_task(client)
        refs_ = [{"key": "a", "arxivId": "1706.03762"}]
        r = self._look_up(client, tid, refs=refs_)
        assert r.json()["meta"]["a"]["year"] == _FOUND["year"]
        client.get(f"/api/task/{tid}/refs.bib?keys=Gamma2023")
        assert [request.url.host for request in sent] == [
            "api.semanticscholar.org",
            "doi.org",
        ]


def test_a_busy_upstream_is_asked_again_only_for_a_click(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, sent: list[httpx.Request]
) -> None:
    """公共额度一时用满：点了的那一条多试两回，自动的整批不重试。"""
    monkeypatch.setattr(refs, "_ASK_AGAIN_S", (0.0, 0.0))
    calls: list[str] = []

    async def busy(
        _self: httpx.AsyncHTTPTransport, request: httpx.Request
    ) -> httpx.Response:
        calls.append(request.url.path)
        return httpx.Response(429, request=request)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", busy)
    tid = _mk_src_task(client)
    refs_ = [{"key": "a", "arxivId": "1706.03762"}]
    url = f"/api/task/{tid}/refs/lookup"
    assert client.post(url, json={"refs": refs_}).json()["degraded"] is True
    assert len(calls) == 1
    asked = client.post(url, json={"refs": refs_, "asked": True}).json()
    assert asked == {"meta": {}, "degraded": True}
    assert len(calls) == 4  # noqa: PLR2004 -- 自动 1 次，点了之后 3 次
    assert sent == []
