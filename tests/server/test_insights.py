"""逐篇解读按原文发布版本保存，清理中间文件不应丢失用户的追问。"""

from __future__ import annotations

import asyncio
import json
from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING
from unittest.mock import AsyncMock

import pytest
from conftest import force_status, mk_task_row, reg_artifact, store_call

from texlate.server import evidence, paper_insight
from texlate.server.paper_insight import Evidence, Finding, Insight, Turn
from texlate.server.routers import insights

if TYPE_CHECKING:
    from pathlib import Path

    from fastapi.testclient import TestClient


def _publish(client: TestClient) -> str:
    store = client.app.state.store
    tid = store_call(
        client, partial(mk_task_row, store, kind="upload_pdf", title="Survey")
    )["id"]
    store_call(client, partial(store.tasks.update_fields, tid, published_rev=1))
    force_status(client, tid, "done")
    reg_artifact(client, tid, "en_pdf", "builds/rev-1-babeldoc/en.pdf")
    return tid


def test_insights_survive_slim_but_do_not_cross_revisions(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    tid = _publish(client)
    url = f"/api/task/{tid}/insight"
    src = Evidence(page=4, quote="Results are reported for a fixed compute budget.")
    result = Insight(
        takeaway="对比时算力相同。",
        problem="控制变量",
        method="固定计算量",
        findings=[Finding(claim="比较使用固定计算量。", evidence=src)],
        limitations=["未说明运行时间。"],
        insight="比较延迟还需要硬件信息。",
        scope="全文",
        model="test",
    )
    analyze = AsyncMock(return_value=result)
    monkeypatch.setattr(insights, "analyze", analyze)
    ask = AsyncMock(
        return_value=Turn(
            question="如何比较？", answer="固定计算预算。", evidence=[src]
        )
    )
    monkeypatch.setattr(insights, "ask", ask)
    assert client.get(url).json()["status"] == "empty"
    analyze.assert_not_called()
    assert (
        client.post(url, json={"action": "ask", "question": "如何比较？"}).status_code
        == HTTPStatus.CONFLICT
    )
    client.post(url, json={"action": "analyze"}).raise_for_status()
    assert client.post(url, json={"action": "analyze"}).json()["status"] == "ready"
    analyze.assert_awaited_once()
    client.post(
        url, json={"action": "ask", "question": "如何比较？"}
    ).raise_for_status()
    saved = client.get(url).json()
    assert saved["thread"][0]["evidence"] == [src.model_dump()]
    client.post("/api/tasks/slim").raise_for_status()
    assert client.get(url).json() == saved
    analyze.side_effect = ValueError("failed")
    client.post(url, json={"action": "analyze", "force": True}).raise_for_status()
    failed = client.get(url).json()
    assert failed["status"] == "error"
    assert failed["thread"] == saved["thread"]
    assert failed["result"] == saved["result"]
    update = client.app.state.store.tasks.update_fields
    store_call(client, partial(update, tid, published_rev=2))
    assert client.get(url).json()["result"] is None


def test_another_paper_can_run_while_first_is_busy(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    hold = asyncio.Event()
    analyze = AsyncMock()

    async def pause(*_: object) -> None:
        await hold.wait()

    analyze.side_effect = pause
    monkeypatch.setattr(insights, "analyze", analyze)
    a, b = (f"/api/task/{_publish(client)}/insight" for _ in range(2))
    for url in (a, a, b):
        client.post(url, json={"action": "analyze"}).raise_for_status()
    assert [client.get(url).json()["status"] for url in [a, b]] == [
        "running",
        "running",
    ]
    assert analyze.await_count == len({a, b})


def test_full_text_and_original_page_numbers(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """长报告也保留中间的证据，空白页占用页码。"""
    data = "a" * 130000 + "\f\fFinding with exact numbers.\f" + "b" * 130000 + "\f"
    monkeypatch.setattr(evidence, "run_quietly", AsyncMock(return_value=data.encode()))
    proof = {"page": 2, "quote": "Finding with exact numbers."}
    answer = {
        "takeaway": "核心结论",
        "problem": "关键问题",
        "method": "方法",
        "findings": [{"claim": "实验条件", "evidence": proof}],
        "limitations": ["适用范围"],
        "insight": "下一步",
    }
    cli = AsyncMock(return_value=(json.dumps(answer), "test"))
    monkeypatch.setattr(paper_insight, "_claude", cli)
    path = tmp_path / "paper.pdf"
    read = asyncio.run(paper_insight.analyze(path, "Report"))
    assert "全文" in read.scope
    assert "[第 3 页]\nFinding with exact numbers." in cli.await_args.args[0]
    assert read.findings[0].evidence == Evidence(page=3, quote=proof["quote"])
    proof["quote"] = "Invented result"
    cli.return_value = (json.dumps(answer), "test")
    with pytest.raises(paper_insight.InsightError, match="核实"):
        asyncio.run(paper_insight.analyze(path, "Report"))
