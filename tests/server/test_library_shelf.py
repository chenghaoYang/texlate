"""分组的颜色与顺序、批量归类与反悔、已读，以及论文上的译名和阅读位置。"""

from __future__ import annotations

import json
import os
import sqlite3
import time
from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

import pytest
from conftest import force_status, mk_task_row, reg_artifact, store_call
from library_kit import edit_library, read_library

from texlate.server.schemas.art import HUES
from texlate.server.store import Store

if TYPE_CHECKING:
    from pathlib import Path

    from starlette.testclient import TestClient


def _paper(client: TestClient, title: str, aid: str) -> str:
    store = client.app.state.store
    row = store_call(client, partial(mk_task_row, store, title=title, arxiv_id=aid))
    store_call(client, partial(store.tasks.update_fields, row["id"], published_rev=1))
    force_status(client, row["id"], "done")
    return row["id"]


def _names(view: dict[str, Any]) -> list[str]:
    return [group["name"] for group in view["groups"]]


def _view(client: TestClient, task: str) -> dict[str, Any]:
    return read_library(client)["papers"][task]


def _trash(client: TestClient, task: str, *, trashed: bool = True) -> None:
    payload = {"task_ids": [task], "trashed": trashed}
    response = client.post("/api/tasks/trash", json=payload)
    assert response.status_code == HTTPStatus.OK, response.text


def _read_until(
    client: TestClient, task: str, page: int, fraction: float = 0.0, at: float = 0.0
) -> None:
    path = client.app.state.data_dir / "tasks" / task / "reading.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    point = {"page": page, "fraction": fraction}
    path.write_text(
        json.dumps({"active": "translated", "positions": {"translated": point}}),
        encoding="utf-8",
    )
    if at:
        os.utime(path, (at, at))


def test_new_group_takes_the_least_used_colour_and_keeps_its_own(
    client: TestClient,
) -> None:
    for name in ("甲", "乙", "丙"):
        view = edit_library(client, "create", name=name)
    assert [group["hue"] for group in view["groups"]] == list(HUES[:3])
    second = view["groups"][1]["id"]
    view = edit_library(client, "color", group_id=second, hue=25)
    assert view["groups"][1]["hue"] == 25  # noqa: PLR2004
    # 让出来的颜色重新可用，已有分组不变色
    view = edit_library(client, "create", name="丁")
    assert view["groups"][3]["hue"] == HUES[1]
    bad = {"action": "color", "group_id": second, "hue": 7}
    assert client.post("/api/library", json=bad).status_code != HTTPStatus.OK


def test_groups_keep_the_order_the_user_arranged(client: TestClient) -> None:
    for name in ("甲", "乙", "丙"):
        view = edit_library(client, "create", name=name)
    a, b, c = (group["id"] for group in view["groups"])
    assert _names(edit_library(client, "arrange", group_ids=[c, a, b])) == [
        "丙",
        "甲",
        "乙",
    ]
    # 只说了其中一个时，其余保持原来的先后
    assert _names(edit_library(client, "arrange", group_ids=[b])) == ["乙", "丙", "甲"]
    assert _names(edit_library(client, "create", name="丁"))[-1] == "丁"


def test_deleted_group_comes_back_with_its_papers_colour_and_place(
    client: TestClient,
) -> None:
    one, two = _paper(client, "One", "2412.1"), _paper(client, "Two", "2412.2")
    edit_library(client, "create", name="甲", hue=350)
    view = edit_library(client, "create", name="乙", task_ids=[one, two], hue=145)
    before = view["groups"]
    gone = before[1]
    view = edit_library(client, "create", name="丙")
    order = [group["id"] for group in view["groups"]]
    view = edit_library(client, "delete", group_id=gone["id"])
    assert {paper["group_id"] for paper in view["papers"].values()} == {None}
    edit_library(
        client,
        "create",
        group_id=gone["id"],
        name=gone["name"],
        hue=gone["hue"],
        task_ids=[one, two],
    )
    view = edit_library(client, "arrange", group_ids=order)
    assert view["groups"][:2] == before
    assert {view["papers"][task]["group_id"] for task in (one, two)} == {gone["id"]}


def test_many_papers_move_together_and_can_return_to_undecided(
    client: TestClient,
) -> None:
    tasks = [_paper(client, f"Paper {i}", f"2412.{i}") for i in range(3)]
    gid = edit_library(client, "create", name="组")["groups"][0]["id"]
    view = edit_library(client, "move", task_ids=tasks, group_id=gid)
    assert {paper["group_id"] for paper in view["papers"].values()} == {gid}
    assert all(paper["decided"] for paper in view["papers"].values())
    view = edit_library(client, "forget", task_ids=tasks[:2])
    assert [view["papers"][task]["decided"] for task in tasks] == [False, False, True]
    assert view["papers"][tasks[0]]["group_id"] is None


def test_papers_deleted_for_good_do_not_hold_back_the_rest_of_a_batch(
    client: TestClient,
) -> None:
    kept, gone = _paper(client, "Kept", "2412.1"), _paper(client, "Gone", "2412.2")
    _trash(client, gone)
    assert client.delete(f"/api/task/{gone}").status_code == HTTPStatus.OK
    view = edit_library(client, "read", task_ids=[gone, kept])
    assert view["papers"][kept]["finished"]
    payload = {"action": "read", "task_ids": [gone]}
    response = client.post("/api/library", json=payload)
    assert response.status_code == HTTPStatus.NOT_FOUND


def test_deleting_a_group_tells_who_was_in_it_even_in_recently_deleted(
    client: TestClient,
) -> None:
    here, trashed = _paper(client, "Here", "2412.1"), _paper(client, "Away", "2412.2")
    gid = edit_library(client, "create", name="组", task_ids=[here, trashed])["groups"][
        0
    ]["id"]
    _trash(client, trashed)
    payload = {"action": "delete", "group_id": gid}
    change = client.post("/api/library", json=payload).json()
    assert set(change["papers"]) == {here, trashed}
    members = list(change["papers"])
    edit_library(client, "create", group_id=gid, name="组", task_ids=members)
    _trash(client, trashed, trashed=False)
    assert _view(client, trashed)["group_id"] == gid


def test_paper_reports_translated_title_section_and_progress(
    client: TestClient,
) -> None:
    task = _paper(client, "Learning to Read", "2412.9")
    store = client.app.state.store
    store_call(
        client,
        store.chunks.insert_chunks,
        task,
        [
            {
                "seq": seq,
                "chunk_id": f"c{seq}",
                "src_file": "main.tex",
                "byte_start": at,
                "byte_end": at + 1,
                "kind": "section_title",
                "src_text": title,
            }
            for seq, at, title in ((1, 9, "Method"), (2, 25, "Results"))
        ],
    )
    root = client.app.state.data_dir / "tasks" / task
    (root / "base").mkdir(parents=True)
    source = "\\section{Method}\n\\section{Results}\n"
    (root / "base/main.tex").write_text(source, encoding="utf-8")
    dual = {
        "documents": {"original": {"pages": 12}, "translated": {"pages": 10}},
        "chunks": [{"seq": 0, "en": "Learning to {Read}", "zh": "学会\\\\阅读 BERT"}],
    }
    reg_artifact(
        client, task, "dual_json", "build/dual.json", json.dumps(dual).encode()
    )
    spots = {
        "1": {"o": {"page": 2}, "t": {"page": 2}},
        "2": {"o": {"page": 8}, "t": {"page": 7, "fraction": 0.5}},
    }
    located = {"seqpos": spots}
    (root / "build/seqpos.json").write_text(json.dumps(located), encoding="utf-8")
    paper = _view(client, task)
    assert (paper["title_zh"], paper["pages"]) == ("学会阅读 BERT", 12)
    assert paper["place"] is None
    _read_until(client, task, 6, 0.5)
    place = _view(client, task)["place"]
    assert (place["page"], place["section"]) == (6, "Method")
    assert place["fraction"] == pytest.approx(0.55)
    _read_until(client, task, 7, 0.6)
    assert _view(client, task)["place"]["section"] == "Results"


@pytest.mark.parametrize(
    ("title", "en", "zh", "shown"),
    [
        (
            "Mull-Tokens: Latent Thinking",
            "[[CMD_1]]: Latent Thinking",
            "[[CMD_1]]：潜在思维",
            "Mull-Tokens：潜在思维",
        ),
        (
            "INTELLECT-4: Technical Report",
            "\\INTELLECT: Technical Report",
            "\\INTELLECT 技术报告",
            "INTELLECT-4 技术报告",
        ),
        (
            "Training on the Tsallis Loss Continuum",
            "\\LARGE Training on the [[MATH_1]] Loss Continuum",
            "\\LARGE 在 [[MATH_1]] 损失连续谱上训练",
            "在 Tsallis 损失连续谱上训练",
        ),
        ("Cost Report", "[[CMD_1]] Loss Report", "[[CMD_1]] 损失报告", ""),
        ("A Very Long Name: Report", "[[CMD_1]] Report", "[[CMD_1]] 报告", ""),
    ],
)
def test_translated_title_fills_macros_from_the_known_title(
    client: TestClient, title: str, en: str, zh: str, shown: str
) -> None:
    task = _paper(client, title, "2412.7")
    texts = [*((f"Paragraph {n}.", f"第 {n} 段。") for n in range(60)), (en, zh)]
    chunks = [{"seq": n, "en": en, "zh": zh} for n, (en, zh) in enumerate(texts)]
    dual = {"documents": {}, "chunks": chunks}
    reg_artifact(
        client, task, "dual_json", "build/dual.json", json.dumps(dual).encode()
    )
    assert _view(client, task)["title_zh"] == shown


def test_a_title_full_of_commands_does_not_hold_up_the_library(
    client: TestClient,
) -> None:
    task = _paper(client, "On the Many Ways of Learning to Read Better", "2412.7")
    commands = r"\LARGE\bfseries\sffamily\scshape\centering\selectfont\noindent"
    chunk = {"seq": 0, "en": f"{commands} Learning to Read", "zh": "学会阅读"}
    blob = json.dumps({"documents": {}, "chunks": [chunk]}).encode()
    reg_artifact(client, task, "dual_json", "build/dual.json", blob)
    start = time.process_time()
    assert _view(client, task)["title_zh"] == ""
    assert time.process_time() - start < 1


def test_a_paper_goes_by_the_same_name_as_on_its_card(client: TestClient) -> None:
    named = _paper(client, "FrameLite: Small Encoders", "2412.8")
    plain = _paper(client, "Learning to Read Tables with Very Small Encoders", "2412.9")
    assert [
        (paper["nick"], paper["short"], paper["short_zh"])
        for paper in (_view(client, named), _view(client, plain))
    ] == [
        ("FrameLite", "FrameLite", "FrameLite"),
        ("", "Learning to Read Tables", "Learning to Read Tables"),
    ]


def test_takeaway_is_not_carried_over_from_an_unknown_original(
    client: TestClient,
) -> None:
    task = _paper(client, "Insightful", "2412.8")
    root = client.app.state.data_dir / "tasks" / task
    root.mkdir(parents=True, exist_ok=True)
    result = {
        "takeaway": "小模型也够用",
        "problem": "问题",
        "method": "方法",
        "findings": [],
        "limitations": ["范围有限"],
        "insight": "推断",
        "scope": "全文",
        "model": "m",
    }
    for rev, shown in ((1, "小模型也够用"), (0, "")):
        saved = {"rev": rev, "result": result, "thread": []}
        (root / "insight.json").write_text(json.dumps(saved), encoding="utf-8")
        assert _view(client, task)["takeaway"] == shown


def test_groups_and_marks_are_ready_before_papers_are_sorted(
    client: TestClient,
) -> None:
    task = _paper(client, "Speculative Decoding", "2412.6")
    dual = json.dumps({"documents": {"translated": {"pages": 9}}}).encode()
    reg_artifact(client, task, "dual_json", "build/dual.json", dual)
    # 还没译好的一篇没有内容可整理，不算在等待之内
    store = client.app.state.store
    store_call(client, partial(mk_task_row, store, title="Running"))
    for action in ("create", "read"):
        payload = {"action": action, "name": "组", "task_ids": [task]}
        assert client.post("/api/library", json=payload).status_code == HTTPStatus.OK
    first = client.get("/api/library?wait=0").json()
    assert first["pending"] == 1
    assert _names(first) == ["组"]
    paper = first["papers"][task]
    assert (paper["group_id"], paper["finished"]) == (first["groups"][0]["id"], True)
    assert (paper["marked"], paper["pages"]) == (True, 0)
    rest = client.get("/api/library?wait=5").json()
    assert (rest["pending"], rest["papers"][task]["pages"]) == (0, 9)
    assert client.get("/api/library?wait=0").json() == rest


def test_reading_to_the_end_finishes_a_paper_unless_the_user_disagrees(
    client: TestClient,
) -> None:
    task = _paper(client, "Read Me", "2412.7")
    dual = json.dumps({"documents": {"translated": {"pages": 4}}}).encode()
    reg_artifact(client, task, "dual_json", "build/dual.json", dual)
    _read_until(client, task, 3)
    assert not _view(client, task)["finished"]
    _read_until(client, task, 5)
    assert _view(client, task)["finished"]
    _read_until(client, task, 5, at=time.time() - 60)
    paper = edit_library(client, "unread", task_ids=[task])["papers"][task]
    assert (paper["finished"], paper["place"], paper["marked"]) == (False, None, True)
    # 标为未读之后又读到末尾，重新算读完
    _read_until(client, task, 5, at=time.time() + 60)
    assert _view(client, task)["finished"]
    _read_until(client, task, 1)
    assert edit_library(client, "read", task_ids=[task])["papers"][task]["finished"]
    # 撤回标记后，回到按阅读位置判断
    paper = edit_library(client, "unmark", task_ids=[task])["papers"][task]
    assert (paper["finished"], paper["marked"]) == (False, False)
    assert paper["place"]["page"] == 1


def test_existing_groups_gain_colours_and_order_when_the_database_upgrades(
    tmp_path: Path,
) -> None:
    path = tmp_path / "old.db"
    store = Store(path)
    store.open()
    store.close()
    raw = sqlite3.connect(path)
    raw.executescript(
        """
        ALTER TABLE paper_groups DROP COLUMN hue;
        ALTER TABLE paper_groups DROP COLUMN position;
        ALTER TABLE tasks DROP COLUMN trashed_at;
        INSERT INTO paper_groups(id, tenant, name) VALUES
          ('g1', 'local', '甲'), ('g2', 'other', '别人的'), ('g3', 'local', '乙');
        PRAGMA user_version = 6;
        """
    )
    raw.commit()
    raw.close()
    store.open()
    try:
        assert store.library.groups("local") == {"g1": "甲", "g3": "乙"}
        hues = store.library.group_hues("local")
        assert (hues["g1"], hues["g3"]) == HUES[:2]
        assert store.library.group_hues("other") == {"g2": HUES[0]}
    finally:
        store.close()
