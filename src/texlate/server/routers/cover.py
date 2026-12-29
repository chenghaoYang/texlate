"""封面路由：已发布 PDF 的首页图，由浏览器按 ``published_rev`` 私有缓存。"""

from __future__ import annotations

import asyncio
import os
import tempfile
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Literal

from fastapi import Query, Request, Response

from texlate.core.sandbox import find_tool, run_process
from texlate.server._common import confine_task_path
from texlate.server.http import _json_error

if TYPE_CHECKING:
    from fastapi import FastAPI

    from texlate.server.routers.deps import AppDeps

_ARGS = ("-f", "1", "-l", "1", "-singlefile", "-cropbox")
_JPEG = ("-jpeg", "-jpegopt", "quality=88")
_FRESH = "private, max-age=31536000, immutable"
# PDF 不可信：子进程只拿到运行和字体缓存所需的变量，不继承模型密钥。
_ENV_KEYS = ("PATH", "HOME", "TMPDIR", "LANG", "XDG_CACHE_HOME")


def _first_page(pdfs: list[Path], px: int) -> bytes | None:
    """返回首份可渲染 PDF 的首页 JPEG，长边 ``px`` 像素；工具缺失或全部失败时返回 ``None``。"""
    tool = find_tool("pdftoppm")
    if not tool:
        return None
    env = {key: os.environ[key] for key in _ENV_KEYS if key in os.environ}
    for pdf in filter(Path.is_file, pdfs):
        with tempfile.TemporaryDirectory(prefix="texlate-cover-") as tmp:
            page = Path(tmp) / "cover.jpg"
            look = (*_JPEG, "-scale-to", str(px))
            cmd = [str(tool), *_ARGS, *look, str(pdf), str(page.with_suffix(""))]
            code, *_ = run_process(cmd, cwd=page.parent, env=env, timeout=12.0)
            if code == 0 and page.is_file():
                return page.read_bytes()
    return None


def register(app: FastAPI, deps: AppDeps) -> None:
    """挂载封面端点；全应用同时最多渲染两页，书架快速滚动时不与编译争抢。"""
    slots = asyncio.Semaphore(2)

    @app.get("/api/task/{task_id}/cover", response_class=Response)
    async def cover_get(
        request: Request,
        task_id: str,
        rev: int = 0,
        side: Literal["en", "zh"] | None = None,
        px: Annotated[int, Query(ge=200, le=2400)] = 560,
    ) -> Response:
        """返回首页 JPEG，长边 ``px`` 像素；没有可用首页时 404，由前端排版封面接替。

        ``side`` 指定要原文（``en``）还是译文（``zh``）；不指定时原文优先、译本其次。
        """
        row = deps.get_task(request, task_id)  # 归属校验先于任何文件读取
        published = int(row.get("published_rev") or 0)
        files = deps.store.files.list_files(task_id) if published else {}
        root = deps.task_dir(task_id)
        pdfs = [
            path
            for kind in ((f"{side}_pdf",) if side else ("en_pdf", "zh_pdf"))
            if (rel := str((files.get(kind) or {}).get("path") or ""))
            and (path := confine_task_path(root, rel, must_exist=False))
        ]
        try:
            async with slots:
                image = await asyncio.to_thread(_first_page, pdfs, px)
        except OSError:
            image = None
        if not image:
            return _json_error(404, "暂无可用封面", "not_found")
        # 地址与当前发布版一致才长期缓存，发布瞬间的错位请求不会把旧封面钉在新版本上。
        if rev == published:
            request.state.cache_control = _FRESH
        return Response(image, media_type="image/jpeg")
