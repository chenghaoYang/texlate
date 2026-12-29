"""论文解读路由：后台分析英文原文，并支持基于结果连续追问。

作业进度只保存在内存，成功结果才写入任务目录的 insight.json，因此进程重启
不会残留 running。存储访问以及「校验 + 写盘」都在事件循环线程内同步完成，
中途不让出控制权，避免过期结果写入新修订或重建已删除任务的目录。
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Literal

from fastapi import Request  # noqa: TC002
from pydantic import BaseModel

from texlate.core.fs import atomic_json
from texlate.server._common import confine_task_path
from texlate.server.http import _api_error
from texlate.server.paper_insight import Insight, InsightError, Turn, analyze, ask
from texlate.server.settings import server_mode

if TYPE_CHECKING:
    from pathlib import Path

    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps

logger = logging.getLogger(__name__)

_SOURCE_KIND = "en_pdf"
_RESULT_FILE = "insight.json"
_MAX_PARALLEL = 3
_FAILURES = {
    "analyze": "论文分析失败，请稍后重试",
    "ask": "追问未能完成，请稍后重试",
}

_Action = Literal["analyze", "ask"]
_Status = Literal["empty", "queued", "running", "ready", "error"]


class InsightRequest(BaseModel):
    """论文解读操作：发起分析，或基于已有结果追问。"""

    action: _Action
    question: str | None = None
    force: bool = False


class InsightState(BaseModel):
    """当前发布修订的解读状态，供前端轮询。"""

    status: _Status
    result: Insight | None
    thread: list[Turn]
    error: str


class _Saved(BaseModel):
    """insight.json 的内容，仅对 rev 所指的发布修订有效。"""

    rev: int
    result: Insight
    thread: list[Turn]


@dataclass(slots=True)
class _Job:
    """单篇论文的内存作业；成功即移除，失败则保留到下次操作。"""

    rev: int
    action: _Action
    question: str
    status: _Status = "queued"
    error: str = ""
    runner: asyncio.Task[None] = field(init=False)


class _InsightService:
    """调度后台作业并读写结果，只能在事件循环线程使用。"""

    def __init__(self, deps: AppDeps) -> None:
        self._deps = deps
        self._slots = asyncio.Semaphore(_MAX_PARALLEL)
        self._jobs: dict[str, _Job] = {}
        self._runners: set[asyncio.Task[None]] = set()

    def state(self, row: dict[str, Any]) -> InsightState:
        """合并当前修订的已存结果与内存作业状态。"""
        rev = row["published_rev"]
        saved = self._load(row["id"], rev)
        job = self._jobs.get(row["id"])
        status: _Status = "empty" if saved is None else "ready"
        error = ""
        if job is not None and job.rev == rev:
            status, error = job.status, job.error
        return InsightState(
            status=status,
            result=None if saved is None else saved.result,
            thread=[] if saved is None else saved.thread,
            error=error,
        )

    def submit(self, row: dict[str, Any], body: InsightRequest) -> None:
        """受理操作并立即返回；重复请求合并，已有结果默认跳过分析。"""
        task_id, rev = row["id"], row["published_rev"]
        question = (body.question or "").strip() if body.action == "ask" else ""
        if body.action == "ask" and not question:
            raise _api_error(400, "请输入追问内容", "invalid_request")

        job = self._jobs.get(task_id)
        if job is not None and job.rev != rev:
            # 旧修订的结果已无处可写，取消作业以让出并行名额。
            job.runner.cancel()
            del self._jobs[task_id]
        elif job is not None and job.status != "error":
            same = job.action == body.action and job.question == question
            if same or (body.action == "analyze" and not body.force):
                return
            # 不同的追问或刷新不能静默丢弃，明确告知调用方稍后再试。
            raise _api_error(409, "这篇论文正在处理中，请稍后再试", "conflict")

        saved = self._load(task_id, rev)
        if body.action == "analyze" and saved is not None and not body.force:
            # 有效结果已满足本次请求，不再展示此前的失败提示。
            self._jobs.pop(task_id, None)
            return
        if body.action == "ask" and saved is None:
            raise _api_error(409, "请先完成论文分析，再进行追问", "conflict")
        if self._source(task_id) is None:
            raise _api_error(409, "原文 PDF 尚未就绪，暂时无法解读", "conflict")

        job = _Job(rev=rev, action=body.action, question=question)
        job.runner = asyncio.create_task(self._run(task_id, job))
        self._runners.add(job.runner)
        job.runner.add_done_callback(self._runners.discard)
        self._jobs[task_id] = job

    async def close(self) -> None:
        """取消并等待全部作业；已落盘的结果不受影响。"""
        runners = list(self._runners)
        for runner in runners:
            runner.cancel()
        await asyncio.gather(*runners, return_exceptions=True)
        self._jobs.clear()

    async def _run(self, task_id: str, job: _Job) -> None:
        """排队执行作业；失败只记录通用提示，已存结果与对话保持不变。"""
        try:
            async with self._slots:
                job.status = "running"
                await self._execute(task_id, job)
        except InsightError as exc:
            job.status = "error"
            job.error = str(exc)
        except Exception as exc:  # noqa: BLE001
            # 异常文本可能夹带凭据，日志只记录类型。
            logger.warning(
                "论文解读失败 task=%s action=%s error=%s",
                task_id,
                job.action,
                type(exc).__name__,
            )
            job.status = "error"
            job.error = _FAILURES[job.action]
        finally:
            if job.status != "error" and self._jobs.get(task_id) is job:
                del self._jobs[task_id]

    async def _execute(self, task_id: str, job: _Job) -> None:
        """取得名额后重新校验任务，再调用模型并提交结果。"""
        row = self._current(task_id, job.rev)
        if row is None:
            return
        pdf = self._source(task_id)
        if pdf is None:
            raise FileNotFoundError(_SOURCE_KIND)
        title = row["title"] or row["source_name"] or task_id
        saved = self._load(task_id, job.rev)
        if job.action == "analyze":
            result = await analyze(pdf, title)
            # 同一修订的原文未变，刷新后既有对话依然有效。
            thread = [] if saved is None else saved.thread
            saved = _Saved(rev=job.rev, result=result, thread=thread)
        elif saved is not None:
            history = list(saved.thread)
            turn = await ask(pdf, title, saved.result, history, job.question)
            saved.thread.append(turn)
        else:
            raise FileNotFoundError(_RESULT_FILE)
        self._commit(task_id, saved)

    def _commit(self, task_id: str, saved: _Saved) -> None:
        """仅在任务仍存在且修订未变时落盘；须保持同步，校验与写入之间不得 await。"""
        if self._current(task_id, saved.rev) is None:
            return
        folder = self._deps.task_dir(task_id)
        # atomic_json 会按需创建父目录，目录已被删除时必须放弃写入。
        if folder.is_dir():
            data = saved.model_dump(mode="json", by_alias=True, round_trip=True)
            atomic_json(folder / _RESULT_FILE, data)

    def _current(self, task_id: str, rev: int) -> dict[str, Any] | None:
        """任务仍存在且发布修订未变时返回其记录。"""
        row = self._deps.store.get(task_id)
        return row if row is not None and row["published_rev"] == rev else None

    def _source(self, task_id: str) -> Path | None:
        """返回已登记且真实存在的英文原文路径。"""
        entry = self._deps.store.files.list_files(task_id).get(_SOURCE_KIND)
        if entry is None:
            return None
        return confine_task_path(self._deps.task_dir(task_id), entry["path"])

    def _load(self, task_id: str, rev: int) -> _Saved | None:
        """读取指定修订的结果；缺失、损坏或属于其他修订时视为没有。"""
        path = self._deps.task_dir(task_id) / _RESULT_FILE
        try:
            saved = _Saved.model_validate_json(path.read_bytes())
        except (OSError, ValueError):
            return None
        return saved if saved.rev == rev else None


def _local_task(deps: AppDeps, request: Request, task_id: str) -> dict[str, Any]:
    """限定本机模式，并完成任务 ID 与归属校验。"""
    if server_mode() != "local":
        raise _api_error(403, "论文解读仅在本机模式下可用", "forbidden")
    return deps.get_task(request, task_id)


def register(app: FastAPI, deps: AppDeps) -> None:
    """注册论文解读接口；此时存储尚未打开，仅创建调度器。"""
    service = _InsightService(deps)
    app.state.insight_service = service

    @app.get("/api/task/{task_id}/insight")
    async def get_insight(request: Request, task_id: str) -> InsightState:
        """查询论文解读状态，只读且不触发模型。"""
        return service.state(_local_task(deps, request, task_id))

    @app.post("/api/task/{task_id}/insight")
    async def post_insight(
        request: Request,
        task_id: str,
        body: InsightRequest,
    ) -> InsightState:
        """提交分析或追问，后台执行并立即返回最新状态。"""
        row = _local_task(deps, request, task_id)
        service.submit(row, body)
        return service.state(row)


async def aclose(app: FastAPI) -> None:
    """停止全部后台作业；宿主须在 store.close() 之前 await 本函数。"""
    service: _InsightService | None = getattr(app.state, "insight_service", None)
    if service is not None:
        await service.close()
