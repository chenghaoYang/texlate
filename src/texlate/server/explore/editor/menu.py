"""给主编看的选题单：论文库里有什么，这几天来了什么，程序数出了哪些线索。

每篇论文编一个代号，主编选题时只写代号。单子上只有精读和摘要里的要点，正文等题目定了
再按题目去翻。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from typing import TYPE_CHECKING, Final

from texlate.server.explore.compose import clues
from texlate.server.explore.excerpt import clip
from texlate.server.explore.notes import conclusion, method_of, stats_of
from texlate.server.explore.questions import doubts_of, puzzles
from texlate.server.explore.rank import pick
from texlate.server.paper_insight import plain
from texlate.server.schemas.blocks import ProseBlock, QuoteBlock, TimelineBlock

if TYPE_CHECKING:
    from collections.abc import Collection, Iterator, Sequence

    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.edition import Moment, Told
    from texlate.server.explore.facts import Candidate
    from texlate.server.explore.stories.desk import Desk, Draft, Format
    from texlate.server.schemas.blocks import Block

#: 库内论文列这么多篇，最近看过或收进来的在前；这几天的新论文和没收进来的各列几篇
_LIBRARY, _FRESH, _MISSING, _CLASSIC = 40, 14, 8, 4
#: 新论文算到几天以内；说「没收进来」的至少这么多篇引用过，或一篇里提到过这么多次
_DAYS, _CITERS, _OFTEN = 10, 2, 5
#: 各种版式给几条程序数出来的线索
_CLUES: Final[dict[Format, int]] = {"thread": 3, "gap": 3, "versus": 3}
#: 各项写到多长，以汉字计
_CLAIM, _POINT, _ABSTRACT, _OUTLINE = 170, 110, 230, 200
#: 一篇列几个关键数字、几条论点、几条疑点、几个没解决的问题
_STATS, _FINDINGS, _DOUBTS, _OPEN = 4, 2, 2, 2
_DAY: Final = 86400
_WEEKDAYS: Final = "一二三四五六日"
_KINDS: Final[dict[Format, str]] = {
    "thread": "一条脉络",
    "gap": "空白",
    "versus": "两种做法",
}


@dataclass(slots=True)
class Menu:
    """选题单；``papers`` 把代号对应到论文键，``clues`` 把线索对应到它的草稿。"""

    text: str = ""
    papers: dict[str, str] = field(default_factory=dict)
    clues: dict[str, Draft] = field(default_factory=dict)

    def code(self, key: str) -> str:
        """一篇论文的代号，第一次用到时编上。"""
        for code, known in self.papers.items():
            if known == key:
                return code
        code = f"论文{len(self.papers) + 1}"
        self.papers[code] = key
        return code


def menu_of(desk: Desk, moment: Moment, told: Sequence[Told]) -> Menu:
    """今天的选题单；``told`` 是近来登过的几则。"""
    menu = Menu()
    known = {story.about for story in told}
    sections = {
        "论文库, 最近看过或收进来的在前": _library(desk, menu),
        f"近{_DAYS}天的新论文, 只有摘要": _fresh(desk, menu),
        "库里的论文引用过、读者还没收进来的, 只有摘要": _missing(desk, menu),
        "程序数出来的线索, 可用可不用": _clues(desk, menu, known),
        "近来登过的, 不要重复": _published(menu, told),
    }
    parts = [_opening(moment)]
    for name, rows in sections.items():
        if text := "\n".join(rows):
            parts.append(f"<{name}>\n{text}")
    menu.text = "\n\n".join(parts)
    return menu


def _opening(moment: Moment) -> str:
    """今天是什么日子：有没有新论文，读者隔了几天才来。"""
    if moment.quiet:
        news = "这两天没有新论文公布"
    elif moment.due is not None:
        news = f"今天的新论文{moment.due}点后才公布, 下面列的是到昨天为止的"
    else:
        news = "今天的新论文已经公布"
    away = f"。读者上次打开这份日报是{moment.away}天前" if moment.away > 1 else ""
    weekday = _WEEKDAYS[date.fromisoformat(moment.day).weekday()]
    return f"今天是{moment.day}, 星期{weekday}。{news}{away}。"


# ---------- 论文库 ----------


def _library(desk: Desk, menu: Menu) -> Iterator[str]:
    corpus = desk.corpus
    muted = {key for theme in desk.themes if theme.muted for key in theme.papers}
    left = corpus.papers.keys() - muted - corpus.taste.unwanted()
    papers = [corpus.papers[key] for key in left]
    papers.sort(key=lambda paper: (-max(paper.opened, paper.added), paper.key))
    homes = {key: theme.name for theme in desk.themes for key in theme.papers}
    for paper in papers[:_LIBRARY]:
        home = homes.get(paper.key)
        facts = (f"方向“{home}”" if home else "", _since(paper, corpus.now))
        yield _heading(desk, menu, paper.key, *facts)
        yield from _reading(paper) if paper.reading else _abstract(desk, paper.key)


def _since(paper: LibraryPaper, now: float) -> str:
    """读者上次看它是什么时候；还没打开过的说收进来多久了。"""
    days = int((now - (paper.opened or paper.added)) // _DAY)
    when = f"{days}天前" if days > 0 else "今天"
    return f"{when}打开过" if paper.opened else f"{when}收进来, 还没打开过"


def _reading(paper: LibraryPaper) -> Iterator[str]:
    """精读里的要点。"""
    if claim := "".join(f"{part.rstrip('。')}。" for part in conclusion(paper)[:2]):
        yield f"结论: {clip(claim, _CLAIM)}"
    if insight := method_of(paper).insight:
        yield f"关键观察: {clip(insight.plain, _POINT)}"
    if stats := stats_of(paper):
        items = [
            f"{item.label} {item.value}{item.unit}"
            + (f" ({item.note})" if item.note else "")
            for item in stats.items[:_STATS]
        ]
        yield f"数字: {'; '.join(items)}"
    elif paper.insight:
        found = (clip(x.claim, _POINT) for x in paper.insight.findings[:_FINDINGS])
        yield f"测到的: {' / '.join(found)}"
    if doubts := doubts_of(paper)[:_DOUBTS]:
        yield f"要打折扣的: {' / '.join(clip(x.plain, _POINT) for x in doubts)}"
    if asked := [puzzle.question for puzzle in puzzles(paper)[:_OPEN]]:
        yield f"没解决的: {' / '.join(asked)}"


# ---------- 库外的 ----------


def _fresh(desk: Desk, menu: Menu) -> Iterator[str]:
    for each in pick(desk.judge.fresh(_DAYS), _FRESH):
        key, age = each.card.key, each.age or 0
        when = f"{age}天前提交" if age else "今天提交"
        yield _heading(desk, menu, key, when)
        yield from _abstract(desk, key)
        if each.near and (why := desk.explainer.toward(each, each.near)):
            yield f"和库里的关系: {why.text}"


def _missing(desk: Desk, menu: Menu) -> Iterator[str]:
    """库里的论文倚重的；没有摘要的写不出什么，不列。"""
    judge = desk.judge
    ranked = [
        *pick(judge.cited(), _MISSING * 2),
        *pick(judge.classics(), _CLASSIC * 2),
    ]
    listed = [each for each in ranked if each.card.abstract and _leant_on(each)]
    for each in listed[: _MISSING + _CLASSIC]:
        yield _heading(desk, menu, each.card.key)
        yield from _abstract(desk, each.card.key)
        citers = sorted(each.citing.items(), key=lambda row: (-row[1], row[0]))
        named = (f"{menu.code(key)}提到{n}次" for key, n in citers)
        yield f"谁引用了它: {'、'.join(named)}"


def _leant_on(each: Candidate) -> bool:
    return len(each.citing) >= _CITERS or max(each.citing.values(), default=0) >= _OFTEN


# ---------- 线索 ----------


def _clues(desk: Desk, menu: Menu, told: Collection[str]) -> Iterator[str]:
    for draft in clues(desk, _CLUES, told):
        name = f"线索{len(menu.clues) + 1}"
        menu.clues[name] = draft
        yield f"{name} [{_KINDS[draft.format]}] {draft.title}。{draft.dek}"
        for key in draft.papers:
            if key not in menu.papers.values():
                yield f"  {_heading(desk, menu, key)}"
        yield f"  论文: {'、'.join(map(menu.code, draft.papers))}"
        if outline := _outline(draft.blocks):
            yield f"  {clip(outline, _OUTLINE)}"


def _outline(blocks: Sequence[Block]) -> str:
    """草稿里数出来的事实，或照录的原话；各篇讲了什么上面已经列过，不重复。"""
    for block in blocks:
        if isinstance(block, TimelineBlock):
            return "; ".join(f"{item.date} {item.title}" for item in block.items)
        if isinstance(block, QuoteBlock):
            return f"原话: {block.text}"
    texts = (block.text for block in blocks if isinstance(block, ProseBlock))
    bodies = (plain(text.rpartition("\n\n")[2]) for text in texts)
    return next((body for body in bodies if not body.startswith("- ")), "")


# ---------- 登过的 ----------


def _published(menu: Menu, told: Sequence[Told]) -> Iterator[str]:
    """近来登过的标题，和各自讲的几篇；同一则登了几天只列一次。"""
    codes = {key: code for code, key in menu.papers.items()}
    seen = set[str]()
    for story in told:
        if story.title and story.title not in seen:
            seen.add(story.title)
            about = "、".join(codes[key] for key in story.papers if key in codes)
            yield " | ".join(filter(None, (story.title, about)))


# ---------- 名片 ----------


def _heading(desk: Desk, menu: Menu, key: str, *facts: str) -> str:
    card = desk.card(key)
    parts = (menu.code(key), desk.label(key), card.title, card.title_zh)
    return " | ".join(filter(None, (*parts, card.published[:7], *facts)))


def _abstract(desk: Desk, key: str) -> Iterator[str]:
    """界面语言的介绍；没有就用原文摘要的开头。"""
    if told := desk.brief(key) or desk.card(key).abstract:
        yield f"讲什么: {clip(' '.join(told.split()), _ABSTRACT)}"


__all__ = ["Menu", "menu_of"]
