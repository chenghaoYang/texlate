"""还没归类的论文，全应用只有一种归法：论文库建议进哪个分组，各处就把它算在哪里。"""

from __future__ import annotations

from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

from conftest import force_status, mk_chunk_row, mk_task_row, store_call
from explore_library import reading
from library_kit import edit_library, read_library

from texlate.server.evidence import Pages
from texlate.server.explore.originals import Originals
from texlate.server.paper_insight import FILE_NAME, InsightFile

if TYPE_CHECKING:
    import pytest
    from starlette.testclient import TestClient

_TRAINING = (
    ("ORBIT: Technical Report", "Post-training with reinforcement learning (RL)."),
    ("VEGA: Technical Report", "Post-training by distilling an RL teacher."),
)
_AGENTS = (
    ("Tool Calling Agents", "An LLM agent plans tool calls and executes them."),
    ("Agents in a Sandbox", "An LLM agent runs function calling in a sandbox."),
)
#: 用词更像后一组，说的主题却和前一组相同
_NEW = (
    "COMET: Technical Report",
    (
        "Post-training with reinforcement learning (RL) turns an LLM into an agent that"
        " plans tool calls, executes them through function calling, and works in a"
        " sandbox."
    ),
)


def _paper(client: TestClient, title: str, abstract: str) -> str:
    store = client.app.state.store
    task = store_call(client, partial(mk_task_row, store, title=title))["id"]
    row = mk_chunk_row(0, kind="abstract", src_text=abstract)
    store_call(client, store.chunks.insert_chunks, task, [row])
    store_call(client, partial(store.tasks.update_fields, task, published_rev=1))
    force_status(client, task, "done")
    return task


def _read_through(client: TestClient, task: str) -> None:
    """给它一份写完的精读，今日刊才有话可讲。"""
    path = client.app.state.data_dir / "tasks" / task / FILE_NAME
    path.parent.mkdir(parents=True, exist_ok=True)
    file = InsightFile(rev=1, reading=reading())
    path.write_text(file.model_dump_json(), encoding="utf-8")


def _get(client: TestClient, path: str) -> dict[str, Any]:
    response = client.get(f"/api/explore/{path}")
    assert response.status_code == HTTPStatus.OK, response.text
    return response.json()


def test_an_unfiled_paper_counts_in_the_suggested_group_everywhere(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def pages(*_args: object) -> Pages:
        return Pages({3: "The new model is 2x faster than plain decoding."})

    monkeypatch.setenv("TEXLATE_OFFLINE", "1")
    monkeypatch.setattr(Originals, "pages", pages)
    groups = []
    for name, papers in (("训练方法", _TRAINING), ("自动科研", _AGENTS)):
        filed = [_paper(client, title, abstract) for title, abstract in papers]
        groups = edit_library(client, "create", name=name, task_ids=filed)["groups"]
    new = _paper(client, *_NEW)
    _read_through(client, new)
    key, home, other = f"task:{new}", *groups
    suggestion = read_library(client)["papers"][new]["suggestion"]
    assert suggestion["group_id"] == home["id"]

    themes = _get(client, "profile")["themes"]
    assert [each["id"] for each in themes if key in each["papers"]] == [home["id"]]
    nodes = _get(client, "atlas")["atlas"]["nodes"]
    assert [each["cluster"] for each in nodes if each["key"] == key] == [home["id"]]
    stories = _get(client, "today")["edition"]["stories"]
    hues = {each["art"]["hue"] for each in stories if each["papers"][0] == key}
    assert hues == {home["hue"]}
    ideas = _get(client, "asks")["suggestions"]
    about = [each["papers"] for each in ideas if other["name"] in each["question"]]
    assert all(key not in papers for papers in about)

    # 用户说不归组以后，哪儿都不再把它算进分组里。
    edit_library(client, "dismiss", task_id=new)
    themes = _get(client, "profile")["themes"]
    (own,) = (each["id"] for each in themes if key in each["papers"])
    assert own not in {home["id"], other["id"]}
