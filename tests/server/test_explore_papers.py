"""按论文键办事：稍后读存得住、认得出同一篇，速览取不到资料时说清原因。"""

from __future__ import annotations

import asyncio
from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

import httpx
import pytest
from _locked import lock, unlock
from conftest import (
    force_status,
    make_app,
    make_targz,
    mk_task_row,
    reg_artifact,
    store_call,
)
from explore_library import outside
from explore_upstream import Upstream, atom
from starlette.testclient import TestClient

from texlate.server.explore import papers as papers_mod
from texlate.server.routers import discover as discover_mod

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator
    from pathlib import Path

    from texlate.server.explore.sources import Sources
    from texlate.server.schemas.explore import PaperCard

_LIBRARY = "TreeDraft: Faster Speculative Decoding"
_DRAFT = outside("2612.00001", "Tree Drafts for Speculative Decoding", "spec", days=9)
_BIRD = outside("2612.00002", "Where Birds Go in Winter", "bird")
#: 用户自己上传的文件引用的一篇
_QUILL = ("2501.00001", "Quill: Drafts on Paper")


class Machine:
    """一台装着应用的电脑：论文库和网络由测试拨动，可以重新启动。"""

    def __init__(self, root: Path) -> None:
        self._root = root
        self.upstream = Upstream()
        self.start()

    def start(self) -> None:
        self._app = TestClient(make_app(self._root))
        self.client = self._app.__enter__()
        fake = self.upstream.sources()
        self.sources.alphaxiv = fake.alphaxiv
        self.sources._fetcher = fake._fetcher  # noqa: SLF001 -- 只换掉网络，缓存仍在盘上

    def stop(self) -> None:
        self._app.__exit__(None, None, None)

    def restart(self) -> None:
        self.stop()
        self.start()

    @property
    def sources(self) -> Sources:
        return self.client.app.state.explore_sources

    def knows(self, *cards: PaperCard) -> None:
        """这些论文先前联网查到过。"""
        self.client.portal.call(self.sources._remember, cards)  # noqa: SLF001 -- 当作查到过

    def adds(self, title: str, aid: str = "", *, done: bool = True) -> str:
        """论文库里多了一篇，返回论文键。"""
        store = self.client.app.state.store
        make = partial(mk_task_row, store, title=title, arxiv_id=aid or None)
        tid = store_call(self.client, make)["id"]
        if done:
            publish = partial(store.tasks.update_fields, tid, published_rev=1)
            store_call(self.client, publish)
            force_status(self.client, tid, "done")
        return f"task:{tid}"

    def cites(self, key: str, aid: str, title: str) -> None:
        """这一篇的参考文献里有哪篇 arXiv 论文；要在第一次读论文库以前说。"""
        item = (
            rf"\bibitem{{a}} A. Author. \newblock {title}. \newblock arXiv:{aid}, 2025."
        )
        source = make_targz({"main.bbl": item})
        tid = key.removeprefix("task:")
        reg_artifact(self.client, tid, "src_tar", "src.tar.gz", source)

    def trash(self, key: str, *, trashed: bool = True) -> None:
        body = {"task_ids": [key.removeprefix("task:")], "trashed": trashed}
        assert self.client.post("/api/tasks/trash", json=body).is_success

    def react(self, key: str, signal: str) -> list[str]:
        """反馈一次，返回答复里稍后读各篇的键。"""
        body = {"key": key, "signal": signal}
        return self._keys(self.client.post("/api/explore/feedback", json=body))

    def react_all(self, keys: list[str], signal: str) -> list[str]:
        """对几篇给出同一种反馈。"""
        body = {"keys": keys, "signal": signal}
        return self._keys(self.client.post("/api/explore/feedback", json=body))

    def saved(self) -> list[str]:
        return self._keys(self.client.get("/api/explore/saved"))

    @staticmethod
    def _keys(response: httpx.Response) -> list[str]:
        assert response.status_code == HTTPStatus.OK, response.text
        papers = response.json()["papers"]
        assert all(paper["saved"] for paper in papers)
        return [paper["key"] for paper in papers]

    def peek(self, key: str) -> dict[str, Any]:
        response = self.client.get(f"/api/explore/paper/{key}")
        assert response.status_code == HTTPStatus.OK, response.text
        return response.json()


@pytest.fixture
def machine(
    tmp_path: Path,
    clean_env: pytest.MonkeyPatch,  # noqa: ARG001 -- fixture 副作用（env 清洗）
) -> Iterator[Machine]:
    found = Machine(tmp_path)
    yield found
    found.stop()


# ---------- 稍后读 ----------


def test_reading_list_is_still_there_after_a_restart(machine: Machine) -> None:
    machine.knows(_DRAFT, _BIRD)
    own = machine.adds(_LIBRARY)
    machine.react(_DRAFT.key, "save")
    machine.react(own, "save")
    assert machine.react(_BIRD.key, "save") == [_BIRD.key, own, _DRAFT.key]
    machine.restart()
    assert machine.saved() == [_BIRD.key, own, _DRAFT.key]
    assert machine.react(own, "unsave") == [_BIRD.key, _DRAFT.key]
    machine.restart()
    assert machine.saved() == [_BIRD.key, _DRAFT.key]


def test_several_papers_saved_together_keep_their_order(machine: Machine) -> None:
    machine.knows(_DRAFT, _BIRD)
    own = machine.adds(_LIBRARY)
    keys = [_BIRD.key, own, _DRAFT.key]
    assert machine.react_all([*keys, "task:t_deleted"], "save") == keys
    machine.restart()
    assert machine.saved() == keys
    assert machine.react_all([own, _DRAFT.key], "unsave") == [_BIRD.key]


def test_feedback_is_refused_while_the_list_cannot_be_read(machine: Machine) -> None:
    machine.knows(_DRAFT, _BIRD)
    machine.react(_DRAFT.key, "save")
    kept = machine.client.app.state.data_dir / "explore" / "taste.json"
    lock(kept)
    body = {"key": _BIRD.key, "signal": "save"}
    refused = machine.client.post("/api/explore/feedback", json=body)
    assert refused.status_code == HTTPStatus.INTERNAL_SERVER_ERROR
    assert refused.json()["detail"] == "存在本机的探索记录一时读不出来，请再试一次"
    unlock(kept)
    assert machine.saved() == [_DRAFT.key]
    assert machine.react(_BIRD.key, "save") == [_BIRD.key, _DRAFT.key]


def test_feedback_on_one_paper_answers_with_the_whole_list(machine: Machine) -> None:
    machine.knows(_DRAFT, _BIRD)
    machine.react(_DRAFT.key, "save")
    for signal in ("open", "more", "less", "undo", "hide", "unhide"):
        assert machine.react(_BIRD.key, signal) == [_DRAFT.key]


def test_saved_paper_is_recognised_once_it_is_in_the_library(machine: Machine) -> None:
    machine.knows(_DRAFT)
    machine.react(_DRAFT.key, "save")
    own = machine.adds(_DRAFT.title, _DRAFT.arxiv_id)
    assert machine.saved() == [own]
    assert machine.peek(_DRAFT.key)["paper"]["key"] == own
    assert machine.react(_DRAFT.key, "unsave") == []


def test_saved_paper_stays_listed_after_leaving_the_library(machine: Machine) -> None:
    own = machine.adds(_DRAFT.title, _DRAFT.arxiv_id)
    machine.react(own, "save")
    machine.trash(own)
    assert machine.saved() == [_DRAFT.key]
    machine.trash(own, trashed=False)
    assert machine.saved() == [own]


def test_deleted_upload_leaves_the_list_until_it_is_restored(machine: Machine) -> None:
    own = machine.adds("My own notes")
    machine.react(own, "save")
    machine.trash(own)
    assert machine.saved() == []
    machine.trash(own, trashed=False)
    assert machine.saved() == [own]


def test_paper_still_being_translated_can_be_saved(machine: Machine) -> None:
    upload = machine.adds("My own notes", done=False)
    named = machine.adds(_DRAFT.title, _DRAFT.arxiv_id, done=False)
    machine.react(upload, "save")
    assert machine.react(named, "save") == [_DRAFT.key, upload]
    assert machine.peek(upload)["note"] == "这篇还没有译好，译好以后这里会有摘要。"


def test_papers_saved_at_the_same_moment_are_all_kept(machine: Machine) -> None:
    machine.knows(_DRAFT, _BIRD)
    service = machine.client.app.state.explore_papers

    async def both() -> None:
        cards = (_DRAFT, _BIRD)
        await asyncio.gather(*(service.react("local", [c.key], "save") for c in cards))

    machine.client.portal.call(both)
    machine.restart()
    assert set(machine.saved()) == {_DRAFT.key, _BIRD.key}


@pytest.mark.parametrize(
    "key", ["", "2612", "arxiv:", "arxiv:not-an-id", "task:t_missing", "task:../../x"]
)
def test_keys_that_name_no_paper_are_refused(machine: Machine, key: str) -> None:
    body = {"key": key, "signal": "save"}
    answers = [machine.client.post("/api/explore/feedback", json=body)]
    if key:
        answers.append(machine.client.get(f"/api/explore/paper/{key}"))
    assert {answer.status_code for answer in answers} == {HTTPStatus.NOT_FOUND}
    assert machine.saved() == []


# ---------- 库外论文的速览 ----------


def _alphaxiv(request: httpx.Request) -> httpx.Response:
    """站方知道 2612.00001 这一篇，中文摘要也有了。"""
    path = request.url.path
    if path.endswith("/overview/zh"):
        told = {"title": "树状草稿", "abstract": "我们用树状草稿加速投机解码。"}
        return httpx.Response(200, json=told)
    if path.endswith("/references"):
        return httpx.Response(200, json={"status": "ok", "entries": []})
    if not path.endswith("/legacy/2612.00001"):
        return httpx.Response(404)
    paper = {
        "paper_version": {"id": "v", "title": _DRAFT.title, "abstract": "We draft."},
        "paper_group": {
            "universal_paper_id": "2612.00001",
            "first_publication_date": "2026-12-21T07:23:25.000Z",
        },
        "authors_v2": [{"full_name": "Ann Li"}, {"full_name": "Bo Wu"}],
        "organization_info": [{"name": "Tsinghua"}],
    }
    return httpx.Response(200, json={"paper": paper})


def test_unseen_paper_is_looked_up_by_its_number_and_nothing_else(
    machine: Machine,
) -> None:
    own = machine.adds(_LIBRARY)
    machine.upstream.handlers["alphaxiv"] = _alphaxiv
    detail = machine.peek("arxiv:2612.00001")
    paper = detail["paper"]
    assert (paper["title"], paper["title_zh"]) == (_DRAFT.title, "树状草稿")
    assert (paper["authors"], paper["org"]) == (["Ann Li", "Bo Wu"], "Tsinghua")
    assert paper["published"] == "2026-12-21"
    assert paper["abstract"] == "我们用树状草稿加速投机解码。"
    assert detail["links"]["arxiv"] == "https://arxiv.org/abs/2612.00001"
    assert detail["note"] == ""
    assert [row["paper"]["key"] for row in detail["related"]] == [own]
    asked = {str(url) for url in machine.upstream.asked}
    assert asked == {
        "https://api.alphaxiv.org/papers/v3/legacy/2612.00001",
        "https://api.alphaxiv.org/papers/v3/v/overview/zh",
        "https://api.alphaxiv.org/papers/v3/2612.00001/references",
    }
    machine.upstream.asked.clear()
    assert machine.peek("arxiv:2612.00001") == detail
    assert machine.upstream.asked == []


def test_paper_saved_by_its_number_alone_gets_its_title_soon(machine: Machine) -> None:
    machine.upstream.handlers["alphaxiv"] = _alphaxiv
    machine.react("arxiv:2612.00001", "save")
    titles = (
        machine.client.get("/api/explore/saved").json()["papers"][0]["title"]
        for _ in range(200)
    )
    assert _DRAFT.title in titles


def test_arxiv_answers_when_alphaxiv_has_never_heard_of_it(machine: Machine) -> None:
    found = atom(("2612.00001", _DRAFT.title, "2026-12-21"), about="We draft.")
    machine.upstream.handlers |= {
        "arxiv": lambda _: found,
        "alphaxiv": lambda _: httpx.Response(404),
    }
    detail = machine.peek("arxiv:2612.00001")
    assert detail["paper"]["abstract"] == "We draft."
    assert detail["paper"]["authors"] == ["Ada Lovelace"]
    assert detail["note"] == ""


def _unplugged(request: httpx.Request) -> httpx.Response:
    msg = "no route to host"
    raise httpx.ConnectError(msg, request=request)


@pytest.mark.parametrize(
    ("answer", "note"),
    [
        (_unplugged, "现在连不上网，作者和摘要要等联网以后才能取来。"),
        (
            lambda _: httpx.Response(503),
            "这次没能取到作者和摘要，过一会儿再打开试试。",
        ),
    ],
)
def test_peek_says_why_there_is_no_abstract(
    machine: Machine, answer: Callable[[httpx.Request], httpx.Response], note: str
) -> None:
    machine.upstream.handlers["alphaxiv"] = answer
    detail = machine.peek("arxiv:2612.00001")
    assert detail["note"] == note
    assert detail["paper"]["title"] == "arXiv:2612.00001"
    assert detail["paper"]["published"] == "2026-12"


def test_slow_answer_does_not_hold_up_the_peek(
    machine: Machine, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(papers_mod, "_PATIENCE", 0.01)
    arrived = asyncio.Event()

    async def fill(_aid: str) -> None:
        await arrived.wait()
        machine.sources._remember([_DRAFT])  # noqa: SLF001 -- 当作这时才取到

    monkeypatch.setattr(machine.sources, "fill", fill)
    detail = machine.peek(_DRAFT.key)
    assert detail["note"] == "正在取这篇的作者和摘要，过一会儿再打开就有。"
    machine.client.portal.call(arrived.set)
    detail = machine.peek(_DRAFT.key)
    assert (detail["note"], detail["paper"]["title"]) == ("", _DRAFT.title)


def test_known_paper_is_shown_at_once_with_what_ties_it_to_the_library(
    machine: Machine,
) -> None:
    own = machine.adds(_LIBRARY)
    machine.knows(_DRAFT)
    detail = machine.peek(_DRAFT.key)
    (reason,) = detail["paper"]["reasons"]
    assert reason["text"] == "和TreeDraft都研究投机解码"
    assert detail["paper"]["abstract"] == _DRAFT.abstract
    (row,) = detail["related"]
    assert (row["paper"]["key"], row["reason"]) == (own, reason)
    assert reason["papers"] == [own]


def test_library_paper_gets_its_authors_from_arxiv(machine: Machine) -> None:
    own = machine.adds(_DRAFT.title, _DRAFT.arxiv_id)
    known = _DRAFT.model_copy(update={"authors": ["Ann Li"], "org": "Tsinghua"})
    machine.knows(known)
    paper = machine.peek(own)["paper"]
    assert (paper["key"], paper["authors"], paper["org"]) == (
        own,
        ["Ann Li"],
        "Tsinghua",
    )
    assert paper["published"] == known.published


def test_what_only_an_upload_cites_is_never_asked_about(machine: Machine) -> None:
    """自己上传的文件引用了谁不往外说：速览和反馈都不拿编号去问，速览说明原因。"""
    aid, title = _QUILL
    machine.cites(machine.adds("My Own Draft"), aid, title)
    for signal in ("open", "save", "more"):
        machine.react(f"arxiv:{aid}", signal)
    detail = machine.peek(f"arxiv:{aid}")
    assert detail["paper"]["title"] == title
    assert detail["note"].startswith("只有你上传的文件引用过这篇，所以没有联网查它。")
    assert machine.upstream.asked == []


def test_it_is_asked_about_once_a_public_paper_cites_it_too(machine: Machine) -> None:
    machine.cites(machine.adds("My Own Draft"), *_QUILL)
    machine.cites(machine.adds(_LIBRARY, "2611.00001"), *_QUILL)
    detail = machine.peek(f"arxiv:{_QUILL[0]}")
    assert "只有你上传的文件" not in detail["note"]
    assert any(_QUILL[0] in str(url) for url in machine.upstream.asked)


@pytest.mark.parametrize(("own", "asked"), [("", 0), ("2611.00001", 1)])
def test_guide_is_not_asked_for_when_only_an_upload_cites_the_paper(
    machine: Machine, monkeypatch: pytest.MonkeyPatch, own: str, asked: int
) -> None:
    """界面会顺带去要眼前这篇的导读，这时也不能把编号发出去。"""
    paths: list[str] = []

    async def guide(path: str, _params: object = None) -> httpx.Response:
        paths.append(path)
        return httpx.Response(HTTPStatus.NOT_FOUND)

    monkeypatch.setattr(discover_mod, "_ax_get", guide)
    machine.cites(machine.adds(_LIBRARY, own), *_QUILL)
    answer = machine.client.get(f"/api/discover/overview/{_QUILL[0]}v2")
    assert answer.json() == {"available": False}
    assert len(paths) == asked
