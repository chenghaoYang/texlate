"""助手给星图写的标注：每一条都要有原文，通不过的不用，那里照旧是程序自己找的。"""

from __future__ import annotations

import asyncio
import json
import time
from types import SimpleNamespace
from typing import TYPE_CHECKING, Literal

import pytest
from atlas_kit import library as synthetic
from dual_kit import marked, write_dual
from explore_library import library, paper, reading, reference

from texlate.server.evidence import Pages
from texlate.server.explore import annotating
from texlate.server.explore.annotating import Progress
from texlate.server.explore.atlas import Material, Notes, draw
from texlate.server.explore.atlas_brief import AtlasBrief, gather
from texlate.server.explore.brief import Brief
from texlate.server.explore.extract import Evidence
from texlate.server.explore.islands import Island, islands_of
from texlate.server.explore.threads import Reading
from texlate.server.local_agents import AgentError, AgentReply
from texlate.server.schemas.explore import AtlasEdge, AtlasGap, PaperCard

if TYPE_CHECKING:
    from collections.abc import Callable
    from pathlib import Path

    from texlate.server.explore.corpus import Corpus, LibraryPaper

LITE, SLIM, GUESS = "task:lite", "task:slim", "task:guess"
BASE, RIVAL = "arxiv:2401.00001", "arxiv:2401.00002"
#: 每篇的称呼
NAMES = {LITE: "Lite", SLIM: "Slim", BASE: "Base", RIVAL: "Rival", GUESS: "Guess"}
#: 列在各篇下面的原文，和它出自哪一篇；依次是 E1、E2……
QUOTES = {
    LITE: [
        (LITE, "We distill a small encoder that predicts merged tokens."),
        (LITE, "Latency drops from 814.5 to 532.3 ms."),
    ],
    SLIM: [(SLIM, "We keep the encoder and merge tokens afterwards.")],
    BASE: [(LITE, "Our student is distilled from Base (Li et al., 2024).")],
    RIVAL: [(RIVAL, "Rival drops tokens at random before the encoder.")],
    GUESS: [(GUESS, "The drafter guesses twice when it is unsure.")],
}
ISLANDS = {
    "岛1": Island("g1", "看视频", 1, [LITE, SLIM]),
    "岛2": Island("g2", "快推理", 2, [GUESS]),
}
FOUND = AtlasGap(
    id="g1+g2",
    title="合并词元 × 推测解码",
    text="两边都引用了 Base。",
    clusters=["g1", "g2"],
    question="合并词元能不能用到推测解码上？",
)
DONE = {"done": True}
CONTRAST = {
    "type": "relation",
    "from": "论文1",
    "to": "论文2",
    "kind": "contrasts",
    "gist": "换编码器，还是编完再合并",
    "text": "Lite蒸馏出小编码器，Slim保留原来的编码器。[E1][E3]",
}
GAP = {
    "type": "gap",
    "id": "空白1",
    "from": "岛2",
    "to": "岛1",
    "title": "没把握时再看一眼画面",
    "text": "Guess会再猜一次，Lite只编码一次。[E6][E1]推断：难例值得多看几帧。",
    "question": "Lite能不能像Guess那样，没把握时再编码一次？",
}


def _chart(
    islands: dict[str, Island] | None = None, *, lang: Literal["zh", "en"] = "zh"
) -> AtlasBrief:
    readings = [
        Reading(paper=key, quotes=[Evidence(paper=p, page=1, quote=q) for p, q in rows])
        for key, rows in QUOTES.items()
    ]
    said = [row for rows in QUOTES.values() for row in rows]
    pages = {
        key: Pages({1: " ".join(quote for teller, quote in said if teller == key)})
        for key in (LITE, SLIM, RIVAL, GUESS)
    }
    cards = {key: PaperCard(key=key, title=name) for key, name in NAMES.items()}
    cites = AtlasEdge(source=LITE, target=BASE, kind="cites", weight=0.8)
    return AtlasBrief(
        brief=Brief("", "other", readings, cards, NAMES, pages),
        islands=islands or ISLANDS,
        gaps={"空白1": FOUND},
        edges={frozenset((LITE, BASE)): cites},
        lang=lang,
        text="岛1 看视频",
        about=[("Lite", "看 256 帧也不慢。"), ("Guess", "拿不准就再猜一次。")],
    )


class _Progress(Progress):
    """记下说过的每一句。"""

    def __init__(self, lang: Literal["zh", "en"]) -> None:
        super().__init__(lang)
        self.told: list[str] = []

    def say(self, stage: str) -> None:
        super().say(stage)
        self.told.append(stage)


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> SimpleNamespace:
    """拨 ``now`` 才走的钟。"""
    clock = SimpleNamespace(now=0.0)
    hands = SimpleNamespace(monotonic=lambda: clock.now, time=time.time)
    monkeypatch.setattr(annotating, "time", hands)
    return clock


class _Writer:
    """照给定的几行写一遍标注，动笔前后各停一会儿。

    ``told`` 是助手写的时候报过的进展，``seen`` 是停的时候读者看到的。
    """

    def __init__(self, monkeypatch: pytest.MonkeyPatch, clock: SimpleNamespace) -> None:
        self.told: list[str] = []
        self.seen: list[str] = []
        self.streamed = True
        self._clock = clock
        self._reply = ""
        monkeypatch.setattr(annotating, "run_agent", self._run)

    def __call__(
        self, *lines: dict[str, object], chart: AtlasBrief | None = None
    ) -> Notes:
        self._reply = "\n".join(json.dumps(line, ensure_ascii=False) for line in lines)
        chart = chart or _chart()
        self._progress = _Progress(chart.lang)
        self.told = self._progress.told
        return asyncio.run(annotating.annotate(chart, "claude", self._progress))

    async def _run(
        self,
        _prompt: str,
        *,
        on_text: Callable[[str], None],
        on_think: Callable[[int], None],
        **_options: object,
    ) -> AgentReply:
        on_think(1234)
        self._pause()
        if self.streamed:
            on_text(self._reply)
        self._pause()
        await asyncio.sleep(0)
        return AgentReply(self._reply, "test")

    def _pause(self) -> None:
        self._clock.now += 5
        self.seen.append(self._progress.stage)


@pytest.fixture
def write(monkeypatch: pytest.MonkeyPatch, clock: SimpleNamespace) -> _Writer:
    return _Writer(monkeypatch, clock)


# ---------- 关系 ----------


def test_a_relation_opens_with_a_line_that_fits_on_the_map(write: _Writer) -> None:
    (edge,) = write(CONTRAST, DONE).edges
    assert (edge.source, edge.target, edge.kind) == (LITE, SLIM, "contrasts")
    assert edge.note == (
        "换编码器，还是编完再合并。Lite蒸馏出小编码器，Slim保留原来的编码器。"
    )
    assert [cite.paper for cite in edge.evidence] == [LITE, SLIM]
    assert all(cite.found for cite in edge.evidence)


def test_a_paper_built_on_another_quotes_where_it_says_so(write: _Writer) -> None:
    """自己写着从哪里来的，一句就够，不必标成推断。"""
    line = {
        "type": "relation",
        "from": "论文1",
        "to": "论文3",
        "kind": "applies",
        "gist": "当蒸馏的老师。",
        "text": "Lite的小编码器从Base蒸馏而来。[E4]",
    }
    (edge,) = write(line, DONE).edges
    assert edge.note == "当蒸馏的老师。Lite的小编码器从Base蒸馏而来。"
    assert (edge.kind, edge.weight) == ("applies", 0.8)


def test_a_relation_quoting_only_one_side_is_marked_as_inferred(write: _Writer) -> None:
    line = CONTRAST | {"text": "Slim不必重新训练，Lite要。[E3]"}
    (edge,) = write(line, DONE).edges
    assert edge.note.startswith("推断：换编码器，还是编完再合并。")


@pytest.mark.parametrize(
    "change",
    [
        {"text": "Lite蒸馏，Slim不蒸馏。"},
        {"text": "Lite蒸馏，Slim不蒸馏。[E1][E9]"},
        {"text": "Lite蒸馏，Slim不蒸馏。[E1][E3][E6]"},
        {"text": "Lite快了9.5倍，Slim没有。[E1][E3]"},
        {"kind": "extends"},
        {"kind": "similar"},
        {"to": "论文1"},
        {"to": "论文9"},
        {"from": "论文3", "to": "论文4", "text": "Base蒸馏，Rival随机丢。[E4][E5]"},
    ],
    ids=[
        "没有原文",
        "编号不存在",
        "拿第三篇作证",
        "数没有印在原文里",
        "没有引用过却说是延伸",
        "没有这种关系",
        "和自己",
        "没有这篇",
        "两头都不在库里",
    ],
)
def test_a_relation_that_cannot_be_checked_is_left_out(
    write: _Writer, change: dict[str, str]
) -> None:
    good = CONTRAST | {"from": "论文2", "to": "论文5"}
    good |= {"text": "Slim编完再合并，Guess只管文字。[E3][E6]"}
    edges = write(CONTRAST | change, good, DONE).edges
    assert [{edge.source, edge.target} for edge in edges] == [{SLIM, GUESS}]


def test_two_papers_have_one_relation(write: _Writer) -> None:
    turned = CONTRAST | {"from": "论文2", "to": "论文1", "gist": "反过来再说一遍"}
    (edge,) = write(CONTRAST, turned, DONE).edges
    assert edge.source == LITE


# ---------- 岛 ----------


def test_an_island_says_what_its_papers_are_after(write: _Writer) -> None:
    told = {
        "type": "island",
        "id": "岛1",
        "text": "看得多就算不动。论文1和岛2都没试过长视频。",
    }
    counted = {"type": "island", "id": "岛2", "text": "三篇都快了2.5倍。"}
    islands = write(told, counted, DONE).islands
    assert islands["g1"].summary == "看得多就算不动。Lite和“快推理”都没试过长视频。"
    assert islands["g1"].papers == [LITE, SLIM]
    assert islands["g2"].summary == ""


def test_only_islands_split_off_by_the_program_get_a_name(write: _Writer) -> None:
    """用户自己的分组不改名；拆出来的几座，名字要能把它们分开。"""
    split = {
        "岛1": Island("g.1", "视频 · 一", 1, [LITE], split=True),
        "岛2": Island("g.2", "视频 · 二", 1, [SLIM], split=True),
        "岛3": Island("g.3", "视频 · 三", 1, [GUESS], split=True),
        "岛4": Island("g4", "视频杂项", 2, []),
    }
    names = ["视频编码", "视频合并", "猜两次", "改个名字"]
    lines = [
        {"type": "island", "id": code, "name": name, "text": "都嫌算得慢。"}
        for code, name in zip(split, names, strict=True)
    ]
    islands = write(*lines, DONE, chart=_chart(split)).islands
    named = {key: note.name for key, note in islands.items()}
    assert named == {"g.1": "", "g.2": "", "g.3": "猜两次", "g4": ""}


# ---------- 空白 ----------


def test_a_gap_has_quotes_from_both_sides(write: _Writer) -> None:
    notes = write(CONTRAST, GAP, DONE)
    (gap,) = notes.gaps
    assert (gap.id, gap.clusters) == ("g1+g2", ["g2", "g1"])
    assert gap.papers == [GUESS, LITE]
    assert gap.text == "Guess会再猜一次，Lite只编码一次。推断：难例值得多看几帧。"
    assert [cite.paper for cite in gap.evidence] == [GUESS, LITE]
    assert notes.judged == ["g1+g2"]


@pytest.mark.parametrize(
    "change",
    [
        {"text": "Lite只编码一次。[E1]推断：可以多看几帧。"},
        {"text": "Rival随机丢，Guess再猜一次。[E5][E6]"},
        {"question": ""},
        {"title": "快9.5倍的编码"},
        {"to": "岛2"},
        {"to": "岛7"},
    ],
    ids=[
        "只有一边的原文",
        "另一边是库外的",
        "没有问题",
        "题目里的数查不到",
        "同一座岛",
        "没有这座岛",
    ],
)
def test_a_gap_without_grounds_is_left_out(
    write: _Writer, change: dict[str, str]
) -> None:
    """改写得不好的不用，程序原来找到的那一处照样在。"""
    notes = write(CONTRAST, GAP | change, DONE)
    assert (notes.gaps, notes.judged) == ([], [])


def test_papers_that_cite_each_other_leave_no_gap(write: _Writer) -> None:
    chart = _chart()
    linked = AtlasEdge(source=GUESS, target=LITE, kind="cites", weight=1)
    chart.edges[frozenset((GUESS, LITE))] = linked  # type: ignore[index] -- 测试里直接改
    assert write(CONTRAST, GAP, DONE, chart=chart).gaps == []


def test_a_gap_the_assistant_turns_down_is_not_offered_again(write: _Writer) -> None:
    notes = write(CONTRAST, {"type": "gap", "id": "空白1", "drop": True}, DONE)
    assert (notes.gaps, notes.judged) == ([], ["g1+g2"])


# ---------- 整份 ----------


def test_readers_hear_what_has_been_written_so_far(write: _Writer) -> None:
    write({"type": "island", "id": "岛1", "text": "都嫌算得慢。"}, CONTRAST, GAP, DONE)
    assert write.told == [
        "Claude Code在读5篇论文的要点和6处原文",
        "Claude Code在想怎么标，已想约1,200个词元",
        "写好了“看视频”的概述",
        "标好1条关系，刚写完Lite和Slim",
        "写好1处空白，刚写完“没把握时再看一眼画面”",
    ]


def test_a_silent_assistant_leaves_the_reader_something_to_read(
    clock: SimpleNamespace,
) -> None:
    """说完了就照旧说它在做什么；它开口以后再安静，接着往下说，不从头来。"""
    progress = Progress("zh")
    progress.say("在读论文")
    progress.asides += ["甲的要点", "乙的要点", "丙的要点"]

    def after(seconds: float) -> str:
        clock.now += seconds
        return progress.stage

    assert [after(0), after(3)] == ["在读论文", "已用3秒，在读论文"]
    assert [after(1), after(3)] == ["已用4秒，甲的要点", "已用7秒，甲的要点"]
    progress.say("在想怎么标")
    assert [after(1), after(3)] == ["已用8秒，在想怎么标", "已用11秒，乙的要点"]
    assert [after(4), after(4)] == ["已用15秒，丙的要点", "已用19秒，在想怎么标"]


def test_once_writing_starts_only_what_is_written_is_shown(write: _Writer) -> None:
    """动笔以前给读者看各篇的要点，动笔以后不再拿别的话来填。"""
    write(CONTRAST, DONE)
    assert write.seen == [
        "已用5秒，先看看Lite：看256帧也不慢。",
        "已用10秒，标好1条关系，刚写完Lite和Slim",
    ]


def test_a_reply_that_never_streamed_is_read_all_the_same(write: _Writer) -> None:
    write.streamed = False
    assert len(write(CONTRAST, DONE).edges) == 1


@pytest.mark.parametrize(
    ("lines", "reason"),
    [
        ([CONTRAST], "没有写完就停了"),
        ([CONTRAST | {"text": "没有出处。"}, DONE], "都没有通过核对"),
    ],
    ids=["写到一半", "没有一条用得上"],
)
def test_an_unusable_reply_says_why(
    write: _Writer, lines: list[dict[str, object]], reason: str
) -> None:
    with pytest.raises(AgentError, match=reason):
        write(*lines)


def test_english_readers_get_english_words(write: _Writer) -> None:
    line = CONTRAST | {
        "gist": "New encoder",
        "text": "Lite retrains, Slim does not. [E3]",
    }
    notes = write(line, DONE, chart=_chart(lang="en"))
    assert notes.lang == "en"
    assert notes.edges[0].note == "Inferred: New encoder. Lite retrains, Slim does not."
    assert write.told[-1] == "Marked relation 1, between Lite and Slim"
    assert write.seen[0] == "5 s so far. Meanwhile, Lite: 看256帧也不慢。"


# ---------- 材料 ----------


class _Shelf:
    """各篇的分页原文；没有列出的读不到。"""

    def __init__(self, **texts: str) -> None:
        self._texts = texts

    async def pages(self, paper: LibraryPaper) -> Pages | None:
        text = self._texts.get(paper.key.removeprefix("task:"))
        return Pages({1: text}) if text else None


def _gathered(corpus: Corpus, **texts: str) -> AtlasBrief:
    saved = draw(Material(corpus, lambda _: {}))
    islands = islands_of(corpus, saved.layout.islands)
    return asyncio.run(gather(corpus, saved.atlas, islands, _Shelf(**texts)))  # type: ignore[arg-type] -- 只用到这一个方法


def test_the_assistant_sees_quotes_and_where_each_paper_stands() -> None:
    found = ("时延降到 532.3 毫秒", 1, "Latency drops to 532.3 ms.")
    lite = paper(
        "lite",
        "Lite: A Small Video Encoder",
        "video",
        group="g1",
        reading=reading(findings=[found]),
    )
    slim = paper("slim", "Slim: Merging Visual Tokens", "video", group="g1")
    guess = paper("guess", "Guess: Drafting Twice", "spec", group="g2")
    corpus = library(lite, slim, guess, groups={"g1": "看视频", "g2": "快推理"})
    chart = _gathered(corpus, lite=f"{lite.abstract_original} {found[2]}")
    assert [each.paper for each in chart.brief.readings] == [LITE, SLIM, GUESS]
    assert [q.quote for q in chart.brief.readings[0].quotes] == [
        found[2],
        lite.abstract_original,
    ]
    lines = chart.text.splitlines()
    assert lines[:4] == [
        "岛1 看视频",
        "  库里的：论文1、论文2",
        "岛2 快推理",
        "  库里的：论文3",
    ]
    assert lines[4].startswith("挨得近的 论文1 和 论文2：")


def test_what_a_paper_says_about_a_cited_one_is_listed_under_the_cited(
    tmp_path: Path,
) -> None:
    """两篇是什么关系，引用的那句自己就说了；取印在 PDF 上的整句。"""
    row = marked(
        "我们的小编码器由大编码器蒸馏而来，分两个阶段 [[CITE_1]]。",
        CITE_1=r"\cite{li24}",
        en="Our small student encoder is distilled in two stages from Base [[CITE_1]].",
    )
    base = reference("Base: A Large Video Encoder", "2401.00001", cite_keys=("li24",))
    lite, slim = (
        paper(name, f"{name.title()}: Video Encoder", "video", group="g1", refs=(base,))
        for name in ("lite", "slim")
    )
    lite.dual = write_dual(tmp_path, [row])
    corpus = library(lite, slim, groups={"g1": "看视频"})
    printed = (
        "Our small student encoder is distilled in two stages from Base (Li et al.,"
        " 2024)."
    )
    chart = _gathered(corpus, lite=f"We train it.\n{printed} It runs faster.")
    (quote,) = next(r.quotes for r in chart.brief.readings if r.paper == BASE)
    assert (quote.paper, quote.page, quote.quote) == (LITE, 1, printed)
    assert "Lite引用它时写道" in chart.brief.materials()


def test_a_large_library_sends_a_few_papers_of_every_island() -> None:
    """几百篇时各岛轮流出几篇给原文，其余的只说一句在讲什么。"""
    corpus = synthetic(220, 3)
    chart = _gathered(corpus)
    sent = {each.paper for each in chart.brief.readings} & corpus.papers.keys()
    assert len(sent) == 24  # noqa: PLR2004 -- 最多给这么多篇
    homes = [len(sent & {*island.papers}) for island in chart.islands.values()]
    assert min(homes) > 0
    assert max(homes) - min(homes) <= 1
    assert "另有" in chart.text
