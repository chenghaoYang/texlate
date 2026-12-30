"""精读跟着原文走：译文怎么重做都还在；原文换了才收起来，也只是改名留着。"""

from __future__ import annotations

import time
from dataclasses import replace
from functools import partial
from http import HTTPStatus
from itertools import count
from typing import TYPE_CHECKING, Any

import pytest
from conftest import (
    MINI_TEX,
    FakeEngine,
    live_app,
    store_call,
    upload_tex,
    wait_terminal,
)
from insight_kit import CLAIM, EARLY, METHOD, NEXT, PAGES, TRUST, Agent, Paper, block
from starlette.testclient import TestClient

from texlate.server.evidence import Pages
from texlate.server.explore import compose, issues
from texlate.server.explore.originals import Originals
from texlate.xlat.mock import MockTranslator

if TYPE_CHECKING:
    from collections.abc import Iterator
    from pathlib import Path

    from texlate.compile.engine import CompRes

CONCLUSION = "看八倍的帧反而更快。"


class _Engine(FakeEngine):
    """和真引擎一样，内容不变，每次编译出的 PDF 字节也都不同。"""

    runs = count()

    def compile(self, wdir: Path, main: str, **options: Any) -> CompRes:  # noqa: ANN401
        done = super().compile(wdir, main, **options)
        with done.pdf.open("ab") as pdf:
            pdf.write(f"% {next(self.runs)}\n".encode())
        return replace(done, pdf_bytes=done.pdf.stat().st_size)


@pytest.fixture
def agent(monkeypatch: pytest.MonkeyPatch) -> Agent:
    return Agent(monkeypatch)


@pytest.fixture
def translated(tmp_path: Path, clean_env: pytest.MonkeyPatch) -> Iterator[Paper]:
    """真的译好、编译好的一篇，后面的重译和重编也都走真实流程。"""
    del clean_env
    app = live_app(
        tmp_path, lambda _: MockTranslator(), engine_factory=lambda _: _Engine()
    )
    with TestClient(app) as client:
        task = upload_tex(client)["task_id"]
        assert wait_terminal(client, task)["status"] == "done"
        yield Paper(client, task=task)


def _until(paper: Paper, rev: int) -> None:
    """等到发布了这一版。"""
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        found = wait_terminal(paper.client, paper.id)
        if found["published_rev"] == rev:
            return
        time.sleep(0.05)
    pytest.fail(f"没有发布第 {rev} 版: {found}")


def _retranslate(paper: Paper) -> None:
    url = f"/api/task/{paper.id}/chunk/0/retranslate"
    paper.client.post(url).raise_for_status()


def _rebuild(paper: Paper, **changes: Any) -> None:  # noqa: ANN401 -- 任意请求字段
    """换引擎重编，或换入口文件重做。"""
    store = paper.client.app.state.store
    store_call(paper.client, partial(store.transition, paper.id, "partial", force=True))
    paper.client.post(f"/api/task/{paper.id}/retry", json=changes).raise_for_status()


def _original(paper: Paper) -> str:
    record = paper.client.app.state.store.files.file_record
    return store_call(paper.client, partial(record, paper.id, "en_pdf"))["sha256"]


def _shown(paper: Paper) -> dict[str, Any]:
    """精读页上和译文版本无关的一切。"""
    state = paper.get()
    return {key: state[key] for key in ("reading", "draft", "thread", "source")}


def _listed(paper: Paper) -> dict[str, Any]:
    """论文库里的这一篇。"""
    papers = paper.client.get("/api/library").raise_for_status().json()["papers"]
    return papers[paper.id]


def _pages(state: dict[str, Any]) -> list[int]:
    """精读和最近一次回答里，第一块各处引文的页码。"""
    shown = [state["reading"] and block(state["reading"], "claim")]
    shown += [turn["blocks"][0] for turn in state["thread"][-1:]]
    return [cite["page"] for each in shown if each for cite in each["cites"]]


def test_everything_stays_when_the_same_original_is_translated_again(
    translated: Paper, agent: Agent
) -> None:
    paper, other = translated, Paper(translated.client, "Another")
    paper.read()
    paper.post("ask", "多快?")
    paper.wait(lambda s: s["thread"][-1]["status"] == "done")
    before, original = _shown(paper), _original(paper)
    assert [c["page"] for c in block(before["reading"], "claim")["cites"]] == [3, 3]
    other.read()
    assert CONCLUSION in agent.prompts[-1]

    _retranslate(paper)
    _until(paper, 2)
    for rev, engine in ((3, "xelatex"), (4, "hjfy-pdflatex")):
        assert _shown(paper) == before
        # 论文库，以及今日、星图与别的精读共用的语料，也都还认得这篇的结论。
        assert _listed(paper)["takeaway"] == CONCLUSION
        other.post("refresh")
        other.wait(lambda s: s["draft"] is None)
        assert CONCLUSION in agent.prompts[-1]
        _rebuild(paper, options={"engine": engine})
        _until(paper, rev)
    assert _shown(paper) == before
    assert _original(paper) != original
    paper.client.post("/api/tasks/slim").raise_for_status()
    assert _shown(paper) == before

    paper.post("ask", "多准?")
    after = paper.wait(lambda s: s["thread"][-1]["status"] == "done")
    assert [turn["question"] for turn in after["thread"]] == ["多快?", "多准?"]
    assert (after["reading"], after["thread"][0]) == (
        before["reading"],
        before["thread"][0],
    )


def test_citations_follow_their_sentences_when_the_pages_shift(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    old = paper.read()["reading"]
    paper.post("refresh")
    paper.wait(lambda s: s["draft"] is None)
    agent.script = (CLAIM, NEXT)
    paper.post("ask", "多快?")
    before = paper.wait(lambda s: s["thread"][-1]["status"] == "done")
    assert _pages(before) == [3, 3, 3, 3]
    # 换引擎重编，同一句话挪到了后一页。
    agent.sheets = {page + 1: text for page, text in PAGES.items()}
    paper.publish(2)
    after = paper.get()
    assert _pages(after) == [4, 4, 4, 4]
    # 改好就存下，以后不必再读原文；留着的上一份也一起改了。
    agent.sheets = {}
    assert paper.get() == after
    assert _pages(paper.post("restore", finished_at=old["finished_at"])) == [4, 4, 4, 4]


def test_a_reading_in_progress_gets_its_pages_right_once_written(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    agent.script = (CLAIM, None, METHOD, TRUST, NEXT)
    paper.post("analyze")
    paper.wait(lambda s: s["draft"]["sections"])
    agent.sheets = {page + 1: text for page, text in PAGES.items()}
    paper.publish(2)
    assert paper.get()["draft"]["sections"]
    client.portal.call(agent.gate.set)
    done = paper.wait(lambda s: s["reading"])
    # 换版以后才写出来的那几块，依据的也还是原来那一版的页。
    assert _pages(done) == [4, 4]
    assert block(done["reading"], "trust")["cites"][0]["page"] == 5  # noqa: PLR2004


def test_extracted_points_stay_with_the_same_original_too(
    client: TestClient, agent: Agent
) -> None:
    paper, other = Paper(client), Paper(client, "Another")
    enrich = client.app.state.store.library.enrich
    store_call(client, partial(enrich, paper.id, 1, "先蒸馏, 再适配。", ["视频理解"]))
    # 早先提炼的没有记下原文，第一次用到时补上；之后旧的一版清理掉也认得出。
    for rev in (1, 2, 3):
        paper.publish(rev)
        client.post("/api/tasks/slim").raise_for_status()
        listed = _listed(paper)
        assert (listed["summary"], listed["enriched"]) == ("先蒸馏, 再适配。", True)
        assert "视频理解" in listed["keywords"]
    other.read()
    assert "先蒸馏, 再适配。" in agent.prompts[-1]

    paper.publish(4, b"%PDF-1.4 another paper")
    listed = _listed(paper)
    assert (listed["summary"], listed["enriched"]) == ("", False)
    assert "视频理解" not in listed["keywords"]
    other.post("refresh")
    other.wait(lambda s: s["draft"] is None)
    assert "先蒸馏, 再适配。" not in agent.prompts[-1]


def test_a_different_original_puts_the_old_reading_away_without_losing_it(
    translated: Paper, agent: Agent
) -> None:
    del agent
    paper = translated
    paper.read()
    old = paper.saved()
    other = MINI_TEX.replace("Intro", "Other")
    (paper.folder / "src" / "other.tex").write_text(other, encoding="utf-8")
    _rebuild(paper, main="other.tex")
    _until(paper, 2)
    assert (paper.get()["reading"], _listed(paper)["takeaway"]) == (None, "")
    # 只是不显示；要写新的时才让出位置。
    assert paper.saved() == old
    paper.post("ask", "多快?")
    paper.wait(lambda s: s["thread"][-1]["status"] == "done")
    kept = paper.path.with_name("insight.rev-1.json")
    paper.client.post("/api/tasks/slim").raise_for_status()
    assert kept.is_file()
    paper.path.unlink()
    kept.rename(paper.path)
    assert paper.saved() == old


def _today(paper: Paper) -> dict[str, Any]:
    """今日刊，等它排好再给。"""
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        found = paper.client.get("/api/explore/today").raise_for_status().json()
        if found["job"]["status"] == "idle":
            return found["edition"]
        time.sleep(0.05)
    pytest.fail(f"今日刊没有排好: {found['job']}")


def test_todays_stories_stay_until_the_original_is_replaced(
    translated: Paper, agent: Agent, monkeypatch: pytest.MonkeyPatch
) -> None:
    del agent
    paper = translated

    async def pages(*_args: object) -> Pages:
        return Pages(PAGES)

    async def written(*args: Any) -> list[Any]:  # noqa: ANN401 -- 原样转交
        times.append(1)
        return await compose.compose(*args)

    times: list[int] = []
    monkeypatch.setenv("TEXLATE_OFFLINE", "1")
    monkeypatch.setattr(Originals, "pages", pages)
    monkeypatch.setattr(issues, "compose", written)
    paper.read()
    before = _today(paper)
    assert "532.3 ms" in str(before["stories"])
    _retranslate(paper)
    _until(paper, 2)
    assert _today(paper)["stories"] == before["stories"]
    assert len(times) == 1
    other = MINI_TEX.replace("Intro", "Other")
    (paper.folder / "src" / "other.tex").write_text(other, encoding="utf-8")
    _rebuild(paper, main="other.tex")
    _until(paper, 3)
    # 照旧原文写的不再登；新的还没有精读，也就没有数字可讲。
    assert "532.3 ms" not in str(_today(paper))


@pytest.mark.parametrize("early", [True, False], ids=["early", "current"])
@pytest.mark.parametrize("rev", [1, 2], ids=["same edition", "next edition"])
def test_a_file_that_never_noted_its_original_is_recognised_while_it_can_be(
    client: TestClient, agent: Agent, rev: int, *, early: bool
) -> None:
    del agent
    paper = Paper(client)
    if early:
        paper.save(EARLY)
    else:
        paper.read()
        paper.save({k: v for k, v in paper.saved().items() if k != "original"})
    before = paper.saved()
    paper.publish(rev)
    shown = _shown(paper)
    assert shown["reading"]
    noted = paper.saved()
    assert noted.pop("original")
    if rev == 1:
        assert noted == before
    # 旧的一版清理掉以后就无从比较了，靠的是认出来时记下的指纹。
    paper.publish(3)
    client.post("/api/tasks/slim").raise_for_status()
    assert not (paper.folder / f"builds/rev-{rev}-fake").exists()
    assert _shown(paper) == shown


def test_an_old_file_is_not_shown_for_another_original(
    client: TestClient, agent: Agent
) -> None:
    del agent
    paper = Paper(client)
    paper.save(EARLY)
    paper.publish(2, b"%PDF-1.4 another paper")
    assert (paper.get()["reading"], paper.get()["thread"]) == (None, [])
    assert paper.saved() == EARLY


def test_retranslating_does_not_interrupt_the_reading_in_progress(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    agent.script = (CLAIM, None, METHOD, TRUST, NEXT)
    paper.post("analyze")
    paper.wait(lambda s: s["draft"]["sections"])
    paper.publish(2)
    client.portal.call(agent.gate.set)
    assert paper.wait(lambda s: s["reading"])["draft"] is None
    assert paper.saved()["rev"] == 2  # noqa: PLR2004


def test_a_reading_in_progress_is_dropped_when_its_original_is_replaced(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    agent.script = (CLAIM, None, METHOD, TRUST, NEXT)
    paper.post("analyze")
    paper.wait(lambda s: s["draft"]["sections"])
    paper.publish(2, b"%PDF-1.4 another paper")
    client.portal.call(agent.gate.set)
    assert paper.wait(lambda s: s["draft"] is None)["reading"] is None
    assert paper.saved()["reading"] is None


def test_a_file_from_a_newer_version_is_left_alone_and_the_reason_is_given(
    client: TestClient, agent: Agent
) -> None:
    paper = Paper(client)
    newer = {"version": 3, "rev": 1, "reading": "换了写法, 这里读不懂"}
    paper.save(newer)
    state = paper.get()
    assert (state["source"], state["reading"], state["thread"]) == ("newer", None, [])
    for body in ({"action": "analyze"}, {"action": "ask", "question": "多快?"}):
        refused = client.post(paper.url, json=body)
        assert refused.status_code == HTTPStatus.CONFLICT
        assert "更新版本" in refused.json()["detail"]
    batch = {"action": "refresh", "tasks": [paper.id]}
    index = client.post("/api/insights", json=batch).raise_for_status().json()
    assert index["papers"] == {}
    assert (paper.saved(), agent.prompts) == (newer, [])
