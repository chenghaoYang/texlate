"""榜单：取哪一页、存多久、连不上时怎么办，以及每篇和论文库有什么关系。"""

from __future__ import annotations

import asyncio
import time
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any, cast

import httpx
import pytest
from explore_library import TODAY, Shelf, library, outside, paper, reference
from explore_upstream import Upstream

from texlate.server.explore import sources as sources_mod
from texlate.server.explore.charts import Charts, related
from texlate.server.explore.memory import Direction, ProfileState, Reaction, Taste
from texlate.server.explore.profile import themes_of
from texlate.server.explore.sources import Sources
from texlate.server.schemas.discover import Chart

if TYPE_CHECKING:
    from collections.abc import Callable

    from texlate.server.explore.corpus import Corpus
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.explore import PaperCard


def _row(aid: str, title: str, **more: Any) -> dict[str, Any]:  # noqa: ANN401 -- 站方字段
    return {
        "universal_paper_id": aid,
        "title": title,
        "metrics": {"visits_count": {"all": 90}},
    } | more


def _feed(*rows: dict[str, Any]) -> httpx.Response:
    return httpx.Response(200, json={"papers": list(rows)})


# ---------- 取一页 ----------


@pytest.mark.asyncio
async def test_a_page_is_asked_for_once_whatever_the_order_of_directions() -> None:
    upstream = Upstream(alphaxiv=lambda _: _feed(_row("2612.00001", "Drafts")))
    sources = upstream.sources()
    found = await sources.chart("Likes", "30 Days", 2, ["reasoning", "cs.CV", " "])
    assert found is not None
    assert (found.page, [card.title for card in found.papers]) == (2, ["Drafts"])
    assert dict(upstream.asked[0].params) == {
        "sort": "Likes",
        "interval": "30 Days",
        "pageNum": "1",
        "pageSize": "30",
        "topics": '["cs.CV","reasoning"]',
    }
    assert await sources.chart("Likes", "30 Days", 2, ["cs.CV", "reasoning"]) == found
    assert len(upstream.asked) == 1


@pytest.mark.asyncio
async def test_without_directions_the_chart_covers_computer_science() -> None:
    upstream = Upstream(alphaxiv=lambda _: _feed())
    await upstream.sources().chart("Hot", "7 Days")
    asked = upstream.asked[0].params
    assert (asked["pageNum"], asked["topics"]) == (
        "0",
        '["Computer Science","stat.ML"]',
    )


@pytest.mark.asyncio
async def test_articles_published_on_alphaxiv_only_keep_their_rank() -> None:
    rows = [
        _row("2612.draft-models", "An Article"),
        _row("2612.00001", "Drafts"),
        _row("2612.00002", "Gone", withdrawn=True),
        _row("2612.00003", ""),
    ]
    sources = Upstream(alphaxiv=lambda _: _feed(*rows)).sources()
    found = await sources.chart("Hot", "7 Days")
    assert found is not None
    assert [card.key for card in found.papers] == [
        "alphaxiv:2612.draft-models",
        "arxiv:2612.00001",
    ]


@pytest.mark.asyncio
async def test_an_older_copy_stands_in_while_alphaxiv_is_down(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    upstream = Upstream(alphaxiv=lambda _: _feed(_row("2612.00001", "Drafts")))
    sources = upstream.sources()
    first = await sources.chart("Hot", "7 Days")
    assert first is not None
    monkeypatch.setattr(sources_mod, "_LIVE", -1)
    upstream.handlers.clear()
    older = first.model_copy(update={"trouble": "upstream"})
    assert await sources.chart("Hot", "7 Days") == older
    assert await sources.chart("Views", "7 Days") is None
    # 刚失败过也不歇着：用户正等着看
    monkeypatch.setattr(time, "time", lambda: first.at + 60)
    upstream.handlers["alphaxiv"] = lambda _: _feed(_row("2612.00009", "Newer"))
    again = await sources.chart("Hot", "7 Days")
    assert again is not None
    assert [card.title for card in again.papers] == ["Newer"]
    assert again.at > first.at
    assert again.trouble is None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "body",
    [
        {"error": "rate limited"},
        {"papers": None},
        {"data": {"papers": []}},
        {"papers": [{"name": "shape changed"}, "2612.00001"]},
        [],
    ],
)
async def test_an_answer_without_papers_does_not_replace_the_last_chart(
    monkeypatch: pytest.MonkeyPatch, body: object
) -> None:
    upstream = Upstream(alphaxiv=lambda _: _feed(_row("2612.00001", "Drafts")))
    sources = upstream.sources()
    first = await sources.chart("Hot", "7 Days")
    assert first is not None
    monkeypatch.setattr(sources_mod, "_LIVE", -1)
    upstream.handlers["alphaxiv"] = lambda _: httpx.Response(200, json=body)
    older = first.model_copy(update={"trouble": "upstream"})
    assert await sources.chart("Hot", "7 Days") == older


@pytest.mark.asyncio
async def test_a_page_past_the_last_is_empty_not_missing() -> None:
    found = await Upstream(alphaxiv=lambda _: _feed()).sources().chart("Hot", "7 Days")
    assert found is not None
    assert (found.papers, found.trouble) == ([], None)


def _raising(error: httpx.TransportError) -> httpx.Response:
    raise error


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("answer", "trouble"),
    [
        (lambda: httpx.Response(429), "limited"),
        (lambda: httpx.Response(503), "upstream"),
        (lambda: httpx.Response(200, content=b"<html>"), "upstream"),
        (lambda: _raising(httpx.ReadTimeout("slow")), "upstream"),
        (lambda: _raising(httpx.ConnectError("no route")), "unreachable"),
        (lambda: _raising(httpx.ConnectTimeout("slow")), "unreachable"),
        (lambda: _raising(httpx.ProxyError("refused")), "unreachable"),
    ],
)
async def test_a_failed_chart_says_which_kind_of_failure(
    monkeypatch: pytest.MonkeyPatch, answer: Callable[[], httpx.Response], trouble: str
) -> None:
    """限流要等一会儿，连不上要看网络，对方出错只能过后再来：三种说法不一样。"""
    upstream = Upstream(alphaxiv=lambda _: _feed(_row("2612.00001", "Drafts")))
    sources = upstream.sources()
    await sources.chart("Hot", "7 Days")
    monkeypatch.setattr(sources_mod, "_LIVE", -1)
    upstream.handlers["alphaxiv"] = lambda _: answer()
    older = await sources.chart("Hot", "7 Days")
    assert older is not None
    assert ([card.title for card in older.papers], older.trouble) == (
        ["Drafts"],
        trouble,
    )
    assert await sources.chart("Views", "7 Days") is None
    assert sources.trouble == trouble


@pytest.mark.asyncio
async def test_a_chart_read_offline_is_marked_unreachable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    upstream = Upstream(alphaxiv=lambda _: _feed(_row("2612.00001", "Drafts")))
    sources = upstream.sources()
    await sources.chart("Hot", "7 Days")
    monkeypatch.setattr(sources_mod, "_LIVE", -1)
    monkeypatch.setenv("TEXLATE_OFFLINE", "1")
    older = await sources.chart("Hot", "7 Days")
    assert older is not None
    assert older.trouble == "unreachable"
    assert len(upstream.asked) == 1


# ---------- 和论文库的关系 ----------

_CITED, _SAME, _FIELD = "2612.00001", "2612.00002", "2612.00003"
_BIRDS, _MINE = "2612.00004", "2612.00005"


def _library(**state: Any) -> Corpus:  # noqa: ANN401 -- 转交语料的可选字段
    refs = (reference("DraftRoot: Speculative Decoding", _CITED, mentions=9),)
    return library(
        paper("a", "TreeDraft: Drafting Trees", "spec", group="g", refs=refs),
        paper("b", "LineDraft: Drafting Lines", "spec", group="g", aid=_MINE, opened=1),
        groups={"g": "高效推理"},
        **state,
    )


def _ranked(corpus: Corpus, *cards: PaperCard) -> tuple[Chart, dict[str, PaperCard]]:
    chart = Chart(page=1, papers=list(cards), at=1.0)
    found = related(corpus, chart, Shelf(list(cards)).material(corpus), TODAY)
    return found, {card.arxiv_id: card for card in found.papers}


def test_a_paper_says_how_it_relates_to_yours() -> None:
    chart, cards = _ranked(
        _library(),
        outside(_BIRDS, "Where Birds Go", "bird"),
        outside(_CITED, "DraftRoot: Speculative Decoding", "spec", views=9000),
        outside(_SAME, "NewDraft: Trees", "spec", days=1),
    )
    assert [card.arxiv_id for card in chart.papers] == [_BIRDS, _CITED, _SAME]
    assert cards[_BIRDS].reasons == []
    assert cards[_CITED].reasons[0].text == "TreeDraft正文9次提到它"
    assert "都研究投机解码" in cards[_SAME].reasons[0].text
    # 名次与时间范围榜单自己会说，不重复；提到的论文都附上，点得开
    kinds = {reason.kind for card in chart.papers for reason in card.reasons}
    assert not kinds & {"trending", "fresh"}
    assert chart.library.keys() == {
        key for card in chart.papers for reason in card.reasons for key in reason.papers
    }
    assert chart.library["task:a"].title == "TreeDraft: Drafting Trees"


def test_the_chart_names_the_directions_it_was_compared_with() -> None:
    quiet = ProfileState(directions={"h": Direction(muted=True)})
    corpus = library(
        paper("a", "TreeDraft: Drafting Trees", "spec", group="g"),
        paper("b", "Birds of Two Continents", "bird", group="h"),
        groups={"g": "高效推理", "h": "鸟"},
        profile=quiet,
    )
    chart, _ = _ranked(corpus, outside(_SAME, "A Robot Hand", "A robot grasps cups."))
    assert chart.themes == ["高效推理"]


def test_related_papers_carry_the_colour_of_their_direction() -> None:
    corpus = _library()
    [theme] = themes_of(corpus)
    chart, cards = _ranked(
        corpus,
        outside(_BIRDS, "Where Birds Go", "bird"),
        outside(_CITED, "DraftRoot: Speculative Decoding", "spec"),
        outside(_MINE, "LineDraft: Drafting Lines", "spec"),
    )
    assert chart.hues == {
        cards[_CITED].key: theme.hue,
        cards[_MINE].key: theme.hue,
    }


def test_a_paper_you_have_shows_your_copy_and_keeps_its_heat() -> None:
    _, cards = _ranked(
        _library(), outside(_MINE, "Linedraft, Renamed", "spec", views=812, likes=30)
    )
    mine = cards[_MINE]
    assert (mine.key, mine.task_id, mine.seen) == ("task:b", "b", True)
    assert (mine.title, mine.views, mine.likes) == (
        "LineDraft: Drafting Lines",
        812,
        30,
    )
    assert mine.reasons == []


def test_a_paper_in_your_field_names_the_direction_only_when_it_is_close() -> None:
    about = "We compress the key-value cache with quantization for fast LLM inference."
    corpus = library(
        paper("a", "CacheKit: Smaller Caches", about, group="g"),
        paper("b", "Birds of Two Continents", "bird", group="h"),
        groups={"g": "高效推理", "h": "鸟"},
    )
    near = "Fast LLM inference with a compressed key-value cache on phones."
    _, cards = _ranked(
        corpus,
        outside(_FIELD, "Pocket Caches", near),
        outside(_SAME, "A Robot Hand", "A humanoid robot grasps cups."),
    )
    assert [reason.papers for reason in cards[_FIELD].reasons][:1] == [["task:a"]]
    assert cards[_SAME].reasons == []


@pytest.mark.parametrize(
    "state",
    [
        {"profile": ProfileState(directions={"g": Direction(muted=True)})},
        {
            "taste": Taste(
                papers={
                    f"arxiv:{_SAME}": Reaction(
                        card=outside(_SAME, "NewDraft: Trees", "spec"), hidden=True
                    )
                }
            )
        },
    ],
    ids=["静音的方向", "不想再看的论文"],
)
def test_what_you_turned_away_keeps_its_rank_without_a_reason(
    state: dict[str, Any],
) -> None:
    chart, cards = _ranked(
        _library(**state), outside(_SAME, "NewDraft: Trees", "spec", days=40)
    )
    assert len(chart.papers) == 1
    assert cards[_SAME].reasons == []


# ---------- 后台补全 ----------


def _charts(upstream: Upstream, corpus: Corpus) -> Charts:
    async def load(_tenant: str) -> Corpus:
        return corpus

    deps = SimpleNamespace(corpus=SimpleNamespace(load=load))
    return Charts(cast("AppDeps", deps), upstream.sources())


@pytest.mark.asyncio
async def test_missing_references_are_filled_in_one_by_one_behind_the_scenes() -> None:
    rows = [
        _row("2612.00011", "One"),
        _row("2612.an-article", "No Number"),
        _row("2310.00012", "Two"),
    ]

    def answer(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/feed"):
            return _feed(*rows)
        return httpx.Response(404)

    upstream = Upstream(alphaxiv=answer)
    charts = _charts(upstream, _library())
    assert await charts.page("local", "Hot", "7 Days", 1, ()) is not None
    for _ in range(100):
        if len(upstream.asked) == 4:  # noqa: PLR2004 -- 下面列出的四次
            break
        await asyncio.sleep(0.01)
    paths = [url.path.removeprefix("/papers/v3/") for url in upstream.asked]
    # 新论文还没有中文题目，不问；参考文献都问，没有编号的问不了
    assert paths == [
        "feed",
        "2612.00011/references",
        "2310.00012/references",
        "legacy/2310.00012",
    ]
    await charts.close()


@pytest.mark.asyncio
async def test_turning_to_another_chart_stops_filling_in_the_last_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    asked: list[str] = []
    arrived = asyncio.Event()

    async def references(_: Sources, aid: str) -> list[tuple[str, str]]:
        asked.append(aid)
        if aid == "2612.00021":
            arrived.set()
        else:
            await asyncio.Event().wait()
        return []

    def answer(request: httpx.Request) -> httpx.Response:
        hot = request.url.params["sort"] == "Hot"
        ids = ["2612.00011", "2612.00012"] if hot else ["2612.00021"]
        return _feed(*(_row(aid, f"Paper {aid}") for aid in ids))

    monkeypatch.setattr(Sources, "references", references)
    charts = _charts(Upstream(alphaxiv=answer), _library())
    await charts.page("local", "Hot", "7 Days", 1, ())
    await charts.page("local", "Views", "7 Days", 1, ())
    await asyncio.wait_for(arrived.wait(), 2)
    await charts.close()
    assert asked == ["2612.00011", "2612.00021"]


@pytest.mark.asyncio
async def test_a_chart_never_fetched_is_no_chart() -> None:
    charts = _charts(Upstream(), _library())
    assert await charts.page("local", "Hot", "7 Days", 1, ()) is None
