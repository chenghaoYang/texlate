"""探索测试用的假上游：记下每次请求，按来源给出应答。"""

from __future__ import annotations

from typing import TYPE_CHECKING

import httpx
from conftest import FakeClock, mk_fetcher

from texlate.server.explore.alphaxiv import AlphaXiv
from texlate.server.explore.sources import Sources

if TYPE_CHECKING:
    from collections.abc import Callable

    from texlate.server.explore.cache import Cache

_FEED = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"
      xmlns:arxiv="http://arxiv.org/schemas/atom"
      xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">
  <opensearch:totalResults>{total}</opensearch:totalResults>{entries}
</feed>"""
_ENTRY = """<entry><id>http://arxiv.org/abs/{aid}v1</id><title>{title}</title>
  <published>{day}T10:00:00Z</published><summary>{about}</summary>
  <author><name>{author}</name></author>{extra}</entry>"""


def atom(
    *papers: tuple[str, str, str],
    total: int = 0,
    about: str = "",
    author: str = "Ada Lovelace",
    extra: str = "",
) -> httpx.Response:
    """一次 arXiv 应答；每篇是 ``(编号, 标题, 日期)``，``extra`` 是另加的元素。"""
    entries = "".join(
        _ENTRY.format(
            aid=aid,
            title=title,
            day=day,
            about=about or f"About {title}.",
            author=author,
            extra=extra,
        )
        for aid, title, day in papers
    )
    body = _FEED.format(total=total or len(papers), entries=entries)
    return httpx.Response(200, content=body.encode())


class Upstream:
    """记录每次请求的上游；``arxiv`` 与 ``alphaxiv`` 各给一个应答函数。"""

    def __init__(self, **handlers: Callable[[httpx.Request], httpx.Response]) -> None:
        self.asked: list[httpx.URL] = []
        self.handlers = handlers

    def answer(self, request: httpx.Request) -> httpx.Response:
        self.asked.append(request.url)
        name = "alphaxiv" if "alphaxiv" in request.url.host else "arxiv"
        handler = self.handlers.get(name)
        return handler(request) if handler else httpx.Response(503)

    def sources(self, cache: Cache | None = None) -> Sources:
        def connect() -> httpx.AsyncClient:
            return httpx.AsyncClient(
                transport=httpx.MockTransport(self.answer),
                base_url="https://api.alphaxiv.org",
            )

        return Sources(
            cache,
            fetcher=mk_fetcher(self.answer, FakeClock()),
            alphaxiv=AlphaXiv(connect),
        )
