"""想一想：精读留下的疑问，怎样分辨，看到什么结果说明什么。"""

from __future__ import annotations

from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import tight
from texlate.server.explore.notes import cited, method_of
from texlate.server.explore.questions import puzzles
from texlate.server.explore.stories.desk import (
    Draft,
    callout,
    cite_finding,
    lately,
    owned_by,
    paragraph,
    prose,
)
from texlate.server.explore.stories.sentences import closest
from texlate.server.schemas.blocks import TableBlock, TableCell, TableColumn, TableRow

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.questions import Puzzle
    from texlate.server.explore.stories.desk import Desk
    from texlate.server.schemas.blocks import Block

_TEXT: Final = {
    "dek": "读{name}时留下的疑问。",
    "teaser": "想想{name}留下的一个问题",
    "test": "怎么分辨",
    "offers": "后面有分辨它的实验，以及看到什么结果说明什么。",
    "tests": "后面有分辨它的实验。",
    "problem": "论文要解决的",
    "how": "论文的做法",
    "found": "论文测到的",
    "doubt": "疑问在哪",
    "outcomes": "看到什么结果，说明什么",
    "seen": "如果看到",
    "means": "那就说明",
    "note": "疑问和实验都是精读时的推断，不是论文的结论。",
    "note_plain": "这个疑问是精读时的推断，不是论文的结论。",
}


def questions(desk: Desk) -> Iterator[Draft]:
    """每篇留下的问题，最近读过或入库的论文在前。精读只有中文的。"""
    if desk.lang != "zh":
        return
    for paper in lately(desk):
        for puzzle in puzzles(paper):
            yield _draft(desk, paper, puzzle)


def _draft(desk: Desk, paper: LibraryPaper, puzzle: Puzzle) -> Draft:
    about = f"{puzzle.question}{puzzle.doubt.plain}"
    blocks: list[Block] = [*_background(paper, about)]
    findings = {f.claim: f for f in paper.insight.findings} if paper.insight else {}
    if findings:
        claim = closest(about, list(findings)) or next(iter(findings))
        cite = cite_finding(paper, findings[claim])
        blocks.append(paragraph(_TEXT["found"], cited(claim, [cite])))
    if puzzle.doubt.cites:
        blocks.append(paragraph(_TEXT["doubt"], puzzle.doubt))
    else:
        blocks.append(callout("question", _TEXT["doubt"], puzzle.doubt.plain))
    if puzzle.test:
        blocks.append(callout("idea", _TEXT["test"], puzzle.test))
    if puzzle.outcomes:
        blocks.append(_outcomes(puzzle))
    blocks.append(prose(_TEXT["note" if puzzle.test else "note_plain"]))
    dek = _TEXT["dek"].format(name=desk.name(paper.key))
    if puzzle.test:
        dek += _TEXT["offers"] if puzzle.outcomes else _TEXT["tests"]
    return Draft(
        format="question",
        title=puzzle.question,
        dek=dek,
        papers=[paper.key],
        blocks=owned_by(paper.key, blocks),
        about=f"{paper.key} {puzzle.question}",
        teaser=_TEXT["teaser"].format(name=desk.name(paper.key)),
        leads=[paper.key],
    )


def _background(paper: LibraryPaper, about: str) -> Iterator[Block]:
    """读懂这个疑问要知道的一句：先找讲做法的，没有就说论文要解决什么。"""
    method = method_of(paper)
    steps = {
        each.plain: each for each in (method.how.sentences() if method.how else [])
    }
    if found := closest(about, list(steps)):
        yield paragraph(_TEXT["how"], steps[found])
    elif method.problem:
        yield paragraph(_TEXT["problem"], method.problem)


def _outcomes(puzzle: Puzzle) -> TableBlock:
    return TableBlock(
        type="table",
        title=_TEXT["outcomes"],
        columns=[TableColumn(label=_TEXT["seen"]), TableColumn(label=_TEXT["means"])],
        rows=[
            TableRow(cells=[TableCell(text=tight(seen)), TableCell(text=tight(means))])
            for seen, means in puzzle.outcomes
        ],
    )


__all__ = ["questions"]
