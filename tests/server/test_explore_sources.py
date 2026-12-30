"""库外来源：发出去的内容、缓存时效与上游失败时的兜底。"""

from __future__ import annotations

from datetime import date
from typing import TYPE_CHECKING, Any

import httpx
import pytest
from conftest import FakeClock
from explore_upstream import Upstream, atom

from texlate.arxiv.ratelimit import RateLimiter
from texlate.server.explore import sources as sources_mod
from texlate.server.explore.alphaxiv import card_of
from texlate.server.explore.cache import Cache
from texlate.server.explore.sources import Sources

if TYPE_CHECKING:
    from pathlib import Path


@pytest.mark.asyncio
async def test_search_asks_only_ai_categories_and_is_reused_for_the_day() -> None:
    upstream = Upstream(
        arxiv=lambda _: atom(("2612.00001", "Draft Models", "2026-12-28"))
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
    upstream = Upstream(arxiv=lambda _: atom(("2612.00001", "Old", "2026-12-20")))
    sources = upstream.sources()
    await sources.search(["speculative decoding"], limit=5)
    monkeypatch.setattr(sources_mod, "_FRESH", -1)
    upstream.handlers.clear()
    again = await sources.search(["speculative decoding"], limit=5)
    assert [card.title for card in again] == ["Old"]


@pytest.mark.asyncio
async def test_chinese_phrases_never_leave_the_machine() -> None:
    upstream = Upstream(arxiv=lambda _: atom())
    sources = upstream.sources()
    assert await sources.search(["我的分组：高效推理", "推测解码"], limit=5) == []
    assert await sources.monthly(["推测解码"], ["2026-01"]) == []
    assert upstream.asked == []


@pytest.mark.asyncio
async def test_lookup_answers_by_the_requested_key_and_skips_unknown_ones() -> None:
    upstream = Upstream(
        arxiv=lambda _: atom(("2612.00001", "Known", "2026-12-28")),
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


@pytest.mark.asyncio
async def test_a_number_arxiv_does_not_have_is_not_asked_again() -> None:
    upstream = Upstream(
        arxiv=lambda _: atom(("2612.00001", "Known", "2026-12-28")),
        alphaxiv=lambda _: httpx.Response(404),
    )
    sources = upstream.sources()
    await sources.lookup(["arxiv:2612.00001", "arxiv:2612.99999"])
    assert not sources.lacks("2612.99999")
    upstream.asked.clear()
    assert await sources.lookup(["arxiv:2612.99999"]) == {}
    assert upstream.asked == []


@pytest.mark.asyncio
async def test_a_request_that_failed_does_not_count_as_asking() -> None:
    sources = Upstream(alphaxiv=lambda _: httpx.Response(404)).sources()
    assert await sources.lookup(["arxiv:2612.00001"]) == {}
    assert sources.lacks("2612.00001")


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
    sources = Upstream(alphaxiv=_alphaxiv).sources()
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
    upstream = Upstream(
        arxiv=lambda _: atom(("2303.11366", "Reflexion", "2023-03-20")),
        alphaxiv=_alphaxiv,
    )
    sources = upstream.sources()
    await sources.lookup(["arxiv:2303.11366"])
    card = await sources.describe("2303.11366")
    assert card is not None
    assert card.published == "2023-03-20"
    assert card.views == 13437  # noqa: PLR2004 -- 与应答一致


@pytest.mark.asyncio
async def test_only_the_current_month_is_counted_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    upstream = Upstream(arxiv=lambda _: atom(total=86))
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
    upstream = Upstream(arxiv=lambda _: atom(), alphaxiv=_alphaxiv)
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
    upstream = Upstream(alphaxiv=lambda _: httpx.Response(500))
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


def test_an_article_published_on_alphaxiv_only_has_its_own_kind_of_key() -> None:
    card = card_of(
        _record(
            universal_paper_id="2612.looped-weights", image_url=None, title="Looped"
        )
    )
    assert card is not None
    assert (card.key, card.arxiv_id) == ("alphaxiv:2612.looped-weights", "")
    # 首页缩略图按 arXiv 编号存，它没有
    assert (card.published, card.image) == ("2026-12-28", "")


@pytest.mark.parametrize(
    "changes", [{"universal_paper_id": None}, {"title": ""}, {"withdrawn": True}]
)
def test_nameless_and_withdrawn_entries_are_skipped(changes: dict[str, Any]) -> None:
    assert card_of(_record(**changes)) is None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "odd", [_record(authors=3), _record(title="Odd", topics=True), "words", None]
)
async def test_one_odd_entry_does_not_cost_the_whole_board(odd: object) -> None:
    rows = [odd, _record(universal_paper_id="2612.00001"), odd]
    upstream = Upstream(alphaxiv=lambda _: httpx.Response(200, json={"papers": rows}))
    found = await upstream.sources().trending("Hot", "7 Days")
    assert [card.arxiv_id for card in found] == ["2612.00001"]


@pytest.mark.asyncio
async def test_odd_bibliography_counts_as_an_empty_one() -> None:
    body = {"status": "ok", "entries": 3}
    upstream = Upstream(alphaxiv=lambda _: httpx.Response(200, json=body))
    assert await upstream.sources().alphaxiv.references("2612.00001") == []


@pytest.mark.asyncio
async def test_suggestions_draw_only_on_arxiv_papers() -> None:
    rows = [_record(universal_paper_id="2612.looped-weights"), _record()]
    upstream = Upstream(alphaxiv=lambda _: httpx.Response(200, json={"papers": rows}))
    found = await upstream.sources().trending("Hot", "7 Days")
    assert [card.key for card in found] == ["arxiv:2612.44397"]


def test_damaged_cache_file_is_rebuilt(tmp_path: Path) -> None:
    path = tmp_path / "explore" / "cache.sqlite"
    path.parent.mkdir()
    path.write_bytes(b"not a database" * 100)
    cache = Cache(path)
    cache.put("card", "2612.00001", {"title": "x"})
    cache.close()
    assert Cache(path).get("card", "2612.00001") == {"title": "x"}


# ---------------------------------------------------------------- 一篇论文的首页信息


@pytest.mark.asyncio
async def test_about_a_paper_says_what_its_author_wrote_down() -> None:
    upstream = Upstream(
        arxiv=lambda _: atom(
            ("2612.00001", "Draft Models", "2026-12-28"),
            extra="<arxiv:comment>15 pages, 7 figures</arxiv:comment>"
            '<arxiv:primary_category term="cs.CL"/>',
        )
    )
    sources = upstream.sources()
    paper = (await sources.about(["2612.00001"]))["2612.00001"]
    assert (paper.title, paper.version, paper.category, paper.pages) == (
        *("Draft Models", 1, "cs.CL", 15),
    )
    assert (paper.authors, paper.published) == (["Ada Lovelace"], "2026-12-28")
    assert await sources.about(["2612.00001"]) == {"2612.00001": paper}
    assert len(upstream.asked) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "comment",
    ["", "Accepted at NeurIPS", "9 pages of main text, 23 pages in total"],
)
async def test_about_does_not_guess_the_number_of_pages(comment: str) -> None:
    extra = f"<arxiv:comment>{comment}</arxiv:comment>"
    upstream = Upstream(
        arxiv=lambda _: atom(("2612.00001", "Draft", "2026-12-28"), extra=extra)
    )
    found = await upstream.sources().about(["2612.00001"])
    assert found["2612.00001"].pages is None


@pytest.mark.asyncio
async def test_several_papers_are_asked_about_in_one_request() -> None:
    """arXiv 每三秒才答一次，六篇分开问，最后一篇要等十五秒。"""
    ids = [f"2612.0000{n}" for n in range(1, 7)]
    upstream = Upstream(
        arxiv=lambda _: atom(*((aid, f"Paper {aid}", "2026-12-28") for aid in ids))
    )
    sources = upstream.sources()
    found = await sources.about([*ids, "2612.00001", "not-a-paper"])
    assert {name: paper.title for name, paper in found.items()} == {
        aid: f"Paper {aid}" for aid in ids
    }
    assert [asked.params["id_list"] for asked in upstream.asked] == [",".join(ids)]


@pytest.mark.asyncio
async def test_about_asks_for_the_version_that_was_named() -> None:
    # 只答了 v1：另一个写法问的是别的版本，不能拿 v1 的记录充数，但题目是对的
    upstream = Upstream(arxiv=lambda _: atom(("2612.00001", "Draft", "2026-12-28")))
    sources = upstream.sources()
    found = await sources.about(["2612.00001v1", "arXiv:2612.00001v3"])
    assert upstream.asked[0].params["id_list"] == "2612.00001v1,2612.00001v3"
    assert {name: (p.title, p.version) for name, p in found.items()} == {
        "2612.00001v1": ("Draft", 1),
        "arXiv:2612.00001v3": ("Draft", 3),
    }


@pytest.mark.asyncio
async def test_a_version_arxiv_does_not_have_does_not_rule_out_the_paper() -> None:
    upstream = Upstream(
        arxiv=lambda _: atom(("2612.00001", "Known", "2026-12-28")),
        alphaxiv=lambda _: httpx.Response(404),
    )
    sources = upstream.sources()
    asked = ["2612.00001", "2612.00002v9", "2612.99999"]
    assert await sources.about(asked) == await sources.about(["2612.00001"])
    assert sources.lacks("2612.00002")
    assert not sources.lacks("2612.99999")


@pytest.mark.asyncio
async def test_about_uses_what_is_known_when_arxiv_is_down() -> None:
    sources = Upstream(alphaxiv=_alphaxiv).sources()
    paper = (await sources.about(["2303.11366"]))["2303.11366"]
    assert (paper.title, paper.abstract, paper.pages) == ("Reflexion", "Agents", None)
    assert await Upstream().sources().about(["2303.11366"]) == {}
