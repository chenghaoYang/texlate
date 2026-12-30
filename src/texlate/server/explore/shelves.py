"""书架：同一个理由的论文放一排，一篇只在一排里出现。

一排里每篇的第一条理由必须正是这一排的那种，说不出来的不放；凑不够几篇的整排不要。
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import TYPE_CHECKING, Final

from texlate.server.explore.rank import pick
from texlate.server.schemas.explore import Shelf

if TYPE_CHECKING:
    from collections.abc import Callable, Collection, Iterator

    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.facts import Candidate
    from texlate.server.explore.stories.desk import Desk
    from texlate.server.schemas.explore import Reason, ReasonKind

#: 一排至少几篇；被隐藏的论文由排在最后的补上，因此比一屏放得下的多备几篇
_LEAST: Final = 3
_MOST: Final[dict[ReasonKind, int]] = {
    "fresh": 8,
    "cocited": 10,
    "similar": 8,
    "trending": 10,
    "bridge": 8,
}
#: 每个来源给这么多篇补全资料，比上架的多一些，补完以后名次还会变
_SHORTLIST: Final = 14
#: 有新论文的日子，与没有新论文的日子，各排的先后；两排都想要的论文归前面那排
_WEEKDAY: Final[tuple[ReasonKind, ...]] = (
    "fresh",
    "cocited",
    "similar",
    "trending",
    "bridge",
)
_QUIET: Final[tuple[ReasonKind, ...]] = (
    "cocited",
    "similar",
    "bridge",
    "trending",
    "fresh",
)
#: 新论文按这几种天数报：两周，或一个月
_SPANS: Final = (14, 30)
#: 上次联网在这么多天以前，就写明查到哪天为止
_STALE: Final = 3
_DAY: Final = 86400

_TEXT: Final = {
    "zh": {
        "fresh": "新到的论文",
        "fresh_note": "arXiv近{n}天的投稿里，和你的方向最近的几篇",
        "fresh_until": "上次联网查到{month}月{day}日为止",
        "cocited": "你的论文反复提到",
        "cocited_note": "还没收进论文库",
        "similar_opened": "接着{}往下读",
        "similar_added": "{}周围还有这些",
        "trending": "同行正在读",
        "trending_note": "alphaXiv上近来的热度，只留和你方向有关的",
        "bridge": "离你平时读的远一点",
        "bridge_note": "同时连着你的两个方向",
    },
    "en": {
        "fresh": "Just posted",
        "fresh_note": "Closest to your work among {n} days of arXiv submissions",
        "fresh_until": "As of the last check on {year}-{month:02}-{day:02}",
        "cocited": "Your papers keep citing these",
        "cocited_note": "Not in your library yet",
        "similar_opened": "After {}",
        "similar_added": "Around {}",
        "trending": "What others are reading",
        "trending_note": "Popular on alphaXiv lately, kept to your directions",
        "bridge": "A little further out",
        "bridge_note": "Each links two of your directions",
    },
}

#: 上次打开或收进来是今天、昨天，还是更早；键的后半是打开过没有
_SINCE: Final = {
    ("zh", True): ("你今天打开过它", "你昨天打开过它", "你{n}天前打开过它"),
    ("zh", False): ("你今天把它收了进来", "你昨天把它收了进来", "你{n}天前收进来的"),
    ("en", True): (
        "You opened it today",
        "You opened it yesterday",
        "You opened it {n} days ago",
    ),
    ("en", False): (
        "You added it today",
        "You added it yesterday",
        "You added it {n} days ago",
    ),
}


@dataclass(frozen=True, slots=True)
class Row:
    """一排论文，连同各篇的理由；键为论文键，按先后排好。"""

    shelf: Shelf
    reasons: dict[str, list[Reason]]


def shelves(
    desk: Desk, taken: Collection[str], *, quiet: bool = False, checked: float = 0
) -> list[Row]:
    """今天的几排。``taken`` 是故事已经讲过的，``checked`` 是上次联网收集的时刻。"""
    build: dict[ReasonKind, Callable[[set[str]], Row | None]] = {
        "fresh": lambda used: _fresh(desk, used, checked),
        "cocited": lambda used: _plain(desk, "cocited", desk.judge.cited(), used),
        "similar": lambda used: _similar(desk, used),
        "trending": lambda used: _plain(desk, "trending", desk.judge.trending(), used),
        "bridge": lambda used: _plain(desk, "bridge", desk.judge.bridges(), used),
    }
    used, rows = set(taken), []
    for kind in _QUIET if quiet else _WEEKDAY:
        if row := build[kind](used):
            rows.append(row)
            used.update(row.shelf.papers)
    return rows


def focus(desk: Desk) -> tuple[LibraryPaper, bool] | None:
    """最近打开或刚收进来的一篇，以及是不是打开过；没有它的相近论文时顺次往后找。"""
    papers = desk.corpus.papers
    near = [papers[key] for key, ids in desk.material.near.items() if ids]
    found = max(near, key=lambda p: (max(p.opened, p.added), p.key), default=None)
    return (found, found.opened >= found.added) if found else None


def shortlist(desk: Desk) -> list[str]:
    """多半会上架、又能拿去查的论文的 arXiv 编号；联网时先给它们补全资料。"""
    judge, found, private = desk.judge, focus(desk), desk.material.private
    rankings = [
        judge.fresh(),
        judge.cited(),
        judge.trending(),
        judge.bridges(),
        judge.near(found[0].key) if found else [],
    ]
    chosen = (each for ranked in rankings for each in pick(ranked, _SHORTLIST))
    ids = dict.fromkeys(each.card.arxiv_id for each in chosen)
    return [aid for aid in ids if aid not in private]


def _row(
    kind: ReasonKind, title: str, note: str, found: dict[str, list[Reason]]
) -> Row | None:
    if len(found) < _LEAST:
        return None
    papers = list(found)
    shelf = Shelf(id=kind, kind=kind, title=title, note=note, papers=papers)
    return Row(shelf, found)


def _plain(
    desk: Desk, kind: ReasonKind, ranked: list[Candidate], used: set[str]
) -> Row | None:
    """理由只有一种说法的一排：引用的、热门的、跨方向的。"""
    words = _TEXT[desk.lang]
    found = _reasoned(desk, kind, pick(ranked, _MOST[kind], used))
    return _row(kind, words[kind], words[f"{kind}_note"], found)


def _reasoned(
    desk: Desk, kind: ReasonKind, chosen: list[Candidate], near: str = ""
) -> dict[str, list[Reason]]:
    """说得出这一种理由的几篇。"""
    found = {each.card.key: desk.explainer.of(each, kind, near=near) for each in chosen}
    return {key: why for key, why in found.items() if why and why[0].kind == kind}


# ---------- 新到的 ----------


def _fresh(desk: Desk, used: set[str], checked: float) -> Row | None:
    """近一个月里最值得看的几篇新论文。"""
    words = _TEXT[desk.lang]
    chosen = pick(desk.judge.fresh(), _MOST["fresh"], used)
    found = {each.card.key: why for each in chosen if (why := _because(desk, each))}
    oldest = max((each.age or 0 for each in chosen), default=0)
    note = words["fresh_note"].format(n=next(n for n in _SPANS if oldest <= n))
    if checked and desk.corpus.now - checked > _STALE * _DAY:
        last = _local(checked)
        note = words["fresh_until"].format(
            year=last.year, month=last.month, day=last.day
        )
    return _row("fresh", words["fresh"], note, found)


def _because(desk: Desk, each: Candidate) -> list[Reason]:
    """新论文和库里的联系各不相同，哪种理由都行，只是「从多少篇里选出」放在最后。

    最像用户保存过或想多看的那一篇时，先说是因为它。
    """
    first: tuple[ReasonKind, ...] = ("feedback",) if each.favoured else ()
    return desk.explainer.of(each, *first, "fresh", "similar", "cocited")


# ---------- 接着读 ----------


def _similar(desk: Desk, used: set[str]) -> Row | None:
    """和最近读的一篇内容相近、说得出怎样相近的。"""
    found = focus(desk)
    if found is None:
        return None
    (paper, opened), words = found, _TEXT[desk.lang]
    chosen = pick(desk.judge.near(paper.key), _MOST["similar"] * 2, used, mixed=False)
    rows = dict(_about(desk, paper.key, chosen))
    kept = dict(list(rows.items())[: _MOST["similar"]])
    moment = paper.opened if opened else paper.added
    days = (_day(desk.corpus.now) - _day(moment)).days
    name = desk.name(paper.key)
    title = words["similar_opened" if opened else "similar_added"].format(name)
    note = _SINCE[desk.lang, opened][min(max(days, 0), 2)].format(n=days)
    return _row("similar", title, note, kept)


def _about(
    desk: Desk, key: str, chosen: list[Candidate]
) -> Iterator[tuple[str, list[Reason]]]:
    """理由要说的正是和这一篇的关系；说的是别的论文的不算。"""
    for each in chosen:
        why = desk.explainer.of(each, "similar", "fresh", near=key)
        lead = next((r for r in why if key in r.papers), None)
        if lead:
            yield each.card.key, [lead, *(r for r in why if r is not lead)]


def _day(moment: float) -> date:
    return _local(moment).date()


def _local(moment: float) -> datetime:
    """按这台电脑的时区读。先读成 UTC：离 1970 年太近的本地时刻，Windows 换算不了。"""
    return datetime.fromtimestamp(moment, UTC).astimezone()


__all__ = ["Row", "focus", "shelves", "shortlist"]
