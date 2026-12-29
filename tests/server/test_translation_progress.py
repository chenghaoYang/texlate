"""翻译阶段事件只报告发生的工作，修复请求沿用最新进度。"""

from __future__ import annotations

import threading
from typing import TYPE_CHECKING

import pytest
from conftest import mk_chunk_row, mk_store

from texlate.pipeline.config import new_usage_meter
from texlate.pipeline.tex_base import parse_base
from texlate.server.events import EventBus
from texlate.server.runner import Secrets, TaskRunner
from texlate.server.runner.translate import run_translate_stage
from texlate.server.store import new_task_id

if TYPE_CHECKING:
    from pathlib import Path


@pytest.mark.asyncio
@pytest.mark.usefixtures("clean_env")
@pytest.mark.parametrize(
    ("result", "expected"),
    [
        (TimeoutError(), "术语提取超时"),
        (ValueError(), "术语提取失败"),
        ({}, "未提取到术语"),
        ({"reward": "奖励"}, "已提取 1 个术语"),
    ],
)
async def test_translation_progress(
    tmp_path: Path, result: Exception | dict[str, str], expected: str
) -> None:
    store = mk_store(tmp_path)
    runner = TaskRunner(store, EventBus(store), tmp_path)
    meter = new_usage_meter()

    class Translator:
        model = "deepseek-v4.1-flash"

        async def auto_glossary_fn(self, _texts: list[str]) -> dict[str, str]:
            if isinstance(result, Exception):
                raise result
            return result

        async def translate(self, **_kwargs: object) -> str:
            meter[0]["by_stage"]["retry"] = {"calls": 2}
            return "这是符合条件的完整译文。"

    async def run() -> list[str]:
        tid = new_task_id()
        row = store.create_task(
            task_id=tid,
            kind="upload_tex",
            target_lang="zh-CN",
            model=Translator.model,
            options={"auto_glossary": True},
        )
        root = tmp_path / "tasks" / tid
        (root / "base").mkdir(parents=True)
        store.chunks.insert_chunks(
            tid, [mk_chunk_row(0, src_text="The reward is optimal for this policy.")]
        )
        await run_translate_stage(
            runner,
            tid,
            row,
            Secrets(model=Translator.model),
            root,
            {},
            None,
            threading.Event(),
            translator=Translator(),
            usage_meter=meter,
        )
        stages = [
            e["data"] for e in store.events.events_since(tid, 0) if e["type"] == "stage"
        ]
        assert all(s["stage"] == "translating" for s in stages)
        progress = [s["progress"] for s in stages]
        assert progress == sorted(progress)
        return [s["message"] for s in stages]

    try:
        messages = await run()
        assert "正在提取全文术语" in messages
        assert expected in messages[2]
        assert "翻译正文" in messages[2]
        assert "累计 2 次修复请求" in messages[-1]
        if isinstance(result, dict) and result:
            assert not any("提取" in msg for msg in await run())
    finally:
        store.close()


@pytest.mark.asyncio
@pytest.mark.usefixtures("clean_env")
async def test_a_paper_in_several_files_is_translated_as_it_is_read(
    tmp_path: Path,
) -> None:
    store = mk_store(tmp_path)
    runner = TaskRunner(store, EventBus(store), tmp_path)
    tid = new_task_id()
    base = tmp_path / "tasks" / tid / "base"
    base.mkdir(parents=True)
    opening = "The opening paragraph tells the reader what this paper is about."
    proof = "The proof in the appendix is meant for the few who want every step."
    (base / "z_opening.tex").write_text(opening)
    (base / "a_appendix.tex").write_text(proof)
    (base / "main.tex").write_text(
        "\\documentclass{article}\n\\begin{document}\n"
        "\\input{z_opening}\n\n\\input{a_appendix}\n\\end{document}\n"
    )
    parsed = parse_base(base, "main.tex")
    assert [row["src_text"] for row in parsed.chunk_rows] == [proof, opening]
    asked: list[str] = []

    class Translator:
        model = "deepseek-v4.1-flash"

        async def translate(self, **kwargs: object) -> str:
            asked.append(str(kwargs["user"]))
            return "这是符合条件的完整译文。"

    row = store.create_task(
        task_id=tid,
        kind="upload_tex",
        target_lang="zh-CN",
        model=Translator.model,
        options={"concurrency": 1},
    )
    store.chunks.insert_chunks(tid, parsed.chunk_rows)
    try:
        await run_translate_stage(
            runner,
            tid,
            row,
            Secrets(model=Translator.model),
            base.parent,
            parsed.scans,
            None,
            threading.Event(),
            translator=Translator(),
            main="main.tex",
        )
    finally:
        store.close()
    assert asked[0].index(opening) < asked[0].index(proof)
