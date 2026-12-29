"""库外来源：发出去的内容、缓存时效与上游失败时的兜底。"""

from __future__ import annotations

from datetime import date
from typing import TYPE_CHECKING, Any

import httpx
import pytest
from conftest import FakeClock, mk_fetcher

from texlate.arxiv.ratelimit import RateLimiter
from texlate.server.explore import sources as sources_mod
from texlate.server.explore.alphaxiv import AlphaXiv, card_of
from texlate.server.explore.cache import Cache
from texlate.server.explore.corpus import title_key
from texlate.server.explore.sources import Sources

if TYPE_CHECKING:
    from collections.abc import Callable
    from pathlib import Path

_FEED = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"
      xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">
  <opensearch:totalResults>{total}</opensearch:totalResults>{entries}
</feed>"""
_ENTRY = """<entry><id>http://arxiv.org/abs/{aid}v1</id><title>{title}</title>
  <published>{day}T10:00:00Z</published><summary>About {title}.</summary>
  <author><name>Ada Lovelace</name></author></entry>"""


def _atom(*papers: tuple[str, str, str], total: int = 0) -> httpx.Response:
    entries = "".join(_ENTRY.format(aid=a, title=t, day=d) for a, t, d in papers)
    body = _FEED.format(total=total or len(papers), entries=entries)
    return httpx.Response(200, content=body.encode())


class _Upstream:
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


@pytest.mark.asyncio
async def test_search_asks_only_ai_categories_and_is_reused_for_the_day() -> None:
    upstream = _Upstream(
        arxiv=lambda _: _atom(("2612.00001", "Draft Models", "2026-12-28"))
    )
    sources = upstream.sources()
    phrases = ["speculative decoding", "draft model"]
    first = await sources.search(phrases, limit=20)
    assert [(c.key, c.published, c.authors) for c in first] == [
        ("arxiv:2612.00001", "2026-12-28", ["Ada Lovelace"])
    ]
    assert first[0].image.endswith("/2612.00001v1.png")
    asked = upstream.asked[0].params["search_query"]
    assert 'abs:"speculative decoding"' in asked
    assert 'ti:"draft model"' in asked
    assert "cat:cs.*" in asked
    assert await sources.search(phrases, limit=20) == first
    assert len(upstream.asked) == 1


@pytest.mark.asyncio
async def test_search_serves_yesterdays_result_when_arxiv_is_down(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    upstream = _Upstream(arxiv=lambda _: _atom(("2612.00001", "Old", "2026-12-20")))
    sources = upstream.sources()
    await sources.search(["speculative decoding"], limit=5)
    monkeypatch.setattr(sources_mod, "_FRESH", -1)
    upstream.handlers.clear()
    again = await sources.search(["speculative decoding"], limit=5)
    assert [card.title for card in again] == ["Old"]


@pytest.mark.asyncio
async def test_chinese_phrases_never_leave_the_machine() -> None:
    upstream = _Upstream(arxiv=lambda _: _atom())
    sources = upstream.sources()
    assert await sources.search(["我的分组：高效推理", "推测解码"], limit=5) == []
    assert await sources.monthly(["推测解码"], ["2026-01"]) == []
    assert upstream.asked == []


@pytest.mark.asyncio
async def test_lookup_answers_by_the_requested_key_and_skips_unknown_ones() -> None:
    upstream = _Upstream(
        arxiv=lambda _: _atom(("2612.00001", "Known", "2026-12-28")),
        alphaxiv=lambda _: httpx.Response(404),
    )
    sources = upstream.sources()
    keys = ["arxiv:2612.00001", "arxiv:2612.99999", "task:abc", "arxiv:not-an-id"]
    found = await sources.lookup(keys)
    assert {key: card.title for key, card in found.items()} == {
        "arxiv:2612.00001": "Known"
    }
    assert upstream.asked[0].params["id_list"] == "2612.00001,2612.99999"
    upstream.asked.clear()
    assert "arxiv:2612.00001" in await sources.lookup(["arxiv:2612.00001"])
    assert upstream.asked == []


_DETAIL = {
    "paper": {
        "paper_version": {"id": "uuid", "title": "Reflexion", "abstract": "Agents"},
        "paper_group": {
            "universal_paper_id": "2303.11366",
            "first_publication_date": "Tue Oct 10 2023 05:21:45 GMT+0000",
            "metrics": {"visits_count": {"all": 13437}, "public_total_votes": 221},
            "topics": ["Computer Science", "cs.AI", "language-agents"],
        },
        "authors_v2": [{"full_name": "Noah Shinn"}],
        "organization_info": [{"name": "Princeton", "organization": None}],
    }
}


def _alphaxiv(request: httpx.Request) -> httpx.Response:
    path = request.url.path
    if path.endswith("/overview/zh"):
        points = {"summary": "让智能体从失败中学习。"}
        return httpx.Response(200, json={"title": "反思", "summary": points})
    if path.endswith("/legacy/2303.11366"):
        return httpx.Response(200, json=_DETAIL)
    return httpx.Response(404)


@pytest.mark.asyncio
async def test_lookup_turns_to_alphaxiv_when_arxiv_is_down() -> None:
    sources = _Upstream(alphaxiv=_alphaxiv).sources()
    found = await sources.lookup(["arxiv:2303.11366"])
    card = found["arxiv:2303.11366"]
    assert (card.title, card.title_zh, card.org) == ("Reflexion", "反思", "Princeton")
    assert (card.views, card.likes) == (13437, 221)
    assert card.topics == ["language agents"]
    # 站方记的是收录日，只取编号里可靠的年月
    assert card.published == "2023-03"
    assert sources.digest("2303.11366")["summary"] == "让智能体从失败中学习。"


@pytest.mark.asyncio
async def test_exact_arxiv_date_is_not_overwritten_by_a_vaguer_one() -> None:
    upstream = _Upstream(
        arxiv=lambda _: _atom(("2303.11366", "Reflexion", "2023-03-20")),
        alphaxiv=_alphaxiv,
    )
    sources = upstream.sources()
    await sources.lookup(["arxiv:2303.11366"])
    card = await sources.describe("2303.11366")
    assert card is not None
    assert card.published == "2023-03-20"
    assert card.views == 13437  # noqa: PLR2004 -- 与应答一致


@pytest.mark.asyncio
async def test_titles_are_claimed_whatever_their_punctuation() -> None:
    upstream = _Upstream(
        arxiv=lambda _: _atom(
            ("2303.17651", "Self-Refine: Iterative Refinement", "2023-03-30"),
            ("2405.00001", "Something Else", "2024-05-01"),
        )
    )
    sources = upstream.sources()
    wanted = ["Self-refine: iterative refinement", "Mastering the game of Go"]
    found = await sources.find(wanted)
    assert {key: card.arxiv_id for key, card in found.items()} == {
        title_key(wanted[0]): "2303.17651"
    }
    # 没找到的也记下，不会每天重查
    assert (await sources.find(wanted)).keys() == found.keys()
    assert len(upstream.asked) == 1


@pytest.mark.asyncio
async def test_only_the_current_month_is_counted_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    upstream = _Upstream(arxiv=lambda _: _atom(total=86))
    sources = upstream.sources()
    today = f"{date.today():%Y-%m}"  # noqa: DTZ011 -- 与实现口径一致
    months = ["2025-12", today]
    counted = await sources.monthly(["speculative decoding"], months)
    assert [(m.month, m.count) for m in counted] == [("2025-12", 86), (today, 86)]
    asked = upstream.asked[0].params["search_query"]
    assert "submittedDate:[202512010000 TO 202601010000]" in asked
    upstream.asked.clear()
    monkeypatch.setattr(sources_mod, "DAY", -1)
    await sources.monthly(["speculative decoding"], months)
    assert len(upstream.asked) == 1


@pytest.mark.asyncio
async def test_offline_switch_stops_every_request(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("TEXLATE_OFFLINE", "1")
    upstream = _Upstream(arxiv=lambda _: _atom(), alphaxiv=_alphaxiv)
    sources = upstream.sources()
    assert await sources.search(["speculative decoding"], limit=5) == []
    assert await sources.lookup(["arxiv:2303.11366"]) == {}
    assert await sources.trending("Hot", "7 Days") == []
    assert await sources.references("2303.11366") == []
    assert upstream.asked == []


@pytest.mark.asyncio
async def test_exploring_leaves_part_of_the_daily_budget_to_translation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    state = tmp_path / "ratelimit.json"
    clock = FakeClock()
    limiter = RateLimiter(state, sleep=clock.sleep)
    for _ in range(sources_mod._ARXIV_SHARE):  # noqa: SLF001 -- 验证份额边界
        limiter.acquire("https://arxiv.org/src/1")

    def no_network(*_a: object, **_k: object) -> None:
        pytest.fail("份额用完后不应再建立连接")

    monkeypatch.setattr(sources_mod, "Fetcher", no_network)
    assert await Sources(ratelimit=state).search(["draft model"], limit=5) == []


@pytest.mark.asyncio
async def test_a_failed_request_pauses_the_rest_instead_of_timing_out_one_by_one() -> (
    None
):
    upstream = _Upstream(alphaxiv=lambda _: httpx.Response(500))
    sources = upstream.sources()
    assert await sources.trending("Hot", "7 Days") == []
    assert await sources.similar("2611.05724") == []
    assert await sources.describe("2611.05724") is None
    assert len(upstream.asked) == 1


def _record(**changes: object) -> dict[str, Any]:
    return {
        "universal_paper_id": "2612.44397",
        "title": "ReDAPT",
        "first_publication_date": "2026-12-28T07:23:25.000Z",
        "feed_description": "One line.",
        "metrics": {"visits_count": {"all": 73}, "public_total_votes": 11},
        "github_stars": 0,
    } | changes


def test_board_entries_become_cards() -> None:
    card = card_of(_record())
    assert card is not None
    assert (card.key, card.published, card.summary) == (
        "arxiv:2612.44397",
        "2026-12-28",
        "One line.",
    )
    assert (card.views, card.likes, card.stars) == (73, 11, None)


@pytest.mark.parametrize(
    "changes",
    [
        {"universal_paper_id": "2612.looped-weight-space-programming"},
        {"universal_paper_id": None},
        {"title": ""},
        {"withdrawn": True},
    ],
)
def test_entries_without_an_arxiv_paper_are_skipped(changes: dict[str, Any]) -> None:
    assert card_of(_record(**changes)) is None


def test_damaged_cache_file_is_rebuilt(tmp_path: Path) -> None:
    path = tmp_path / "explore" / "cache.sqlite"
    path.parent.mkdir()
    path.write_bytes(b"not a database" * 100)
    cache = Cache(path)
    cache.put("card", "2612.00001", {"title": "x"})
    cache.close()
    assert Cache(path).get("card", "2612.00001") == {"title": "x"}
