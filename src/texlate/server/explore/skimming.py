"""没有细读的论文：从已有的精读里取几条仍能在原文找到的，没有精读就用摘要。"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Final

from texlate.server.evidence import Pages
from texlate.server.explore.extract import Evidence, enough
from texlate.server.explore.numerals import numerals, stated
from texlate.server.explore.passages import readable
from texlate.server.explore.threads import Reading

if TYPE_CHECKING:
    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.numerals import Numeral
    from texlate.server.schemas.explore import PaperCard

#: 一篇只取几条
_QUOTES: Final = 4
_SENTENCE: Final = re.compile(r"(?<=[.!?])\s+(?=[A-Z])")
_SHORT: Final = 40
#: 论点里的一句，括号里的不拆
_CLAUSE: Final = re.compile(r"(?:[（(][^（()）]*[）)]|[^。；;])+[。；;]?")
#: 更小的整数容易碰巧相同，对上了也说明不了什么
_TELLING: Final = 10


def summary(paper: LibraryPaper, pages: Pages | None) -> Reading:
    """一篇的几条依据和小结；精读里原文撑不住的部分只写进小结。"""
    insight, quotes = paper.insight, []
    note = [insight.takeaway] if insight else []
    for finding in insight.findings if insight and pages else ():
        proof = finding.evidence
        page = pages.locate(proof.quote, proof.page) if pages else None
        if pages and page is not None and len(quotes) < _QUOTES:
            quote = enough(finding.claim, proof.quote, pages.pages[page])
            says, rest = backed(finding.claim, quote)
            quotes.append(Evidence(paper=paper.key, page=page, quote=quote, says=says))
            note.append(rest)
    quotes = quotes or abstract(paper, pages, _QUOTES)
    return Reading(paper=paper.key, quotes=quotes, note="\n".join(filter(None, note)))


def abstract(paper: LibraryPaper, pages: Pages | None, most: int) -> list[Evidence]:
    """摘要的头几句，找得到的那几句带上页码；没有原文时以摘要自己为准。"""
    source = pages or Pages({0: paper.abstract_original})
    return [
        Evidence(paper=paper.key, page=page or None, quote=text)
        for text in sentences(paper.abstract_original)[:most]
        if (page := source.locate(text, 1)) is not None
    ]


def from_abstract(card: PaperCard, most: int | None = None) -> list[Evidence]:
    r"""只读得到摘要的论文，摘要逐句当作依据。

    arXiv 的摘要里常有 ``\textbf``、``\emph`` 一类排版命令，读者不该看到。
    """
    said = sentences(readable(card.abstract, {}))[:most]
    return [Evidence(paper=card.key, quote=text) for text in said]


def sentences(text: str) -> list[str]:
    """摘要逐句拆开，太短的碎句不要。"""
    parts = _SENTENCE.split(" ".join(text.split()))
    return [part for part in parts if len(part) >= _SHORT]


def backed(claim: str, quote: str) -> tuple[str, str]:
    """把一条论点分成两半：这句原文撑得住的，和原文里没有写的。

    精读的一条论点常常归纳了好几处，引文只摘了其中一句。带数的句子至少要有一个数写在
    引文里；不带数的只认第一句。
    """
    written, clauses = numerals(quote), _CLAUSE.findall(claim)
    kept = [
        clause
        for place, clause in enumerate(clauses)
        if (
            any(stated([number], written) for number in numbers)
            if (numbers := _numbers(clause))
            else place == 0
        )
    ]
    if clauses and not kept:
        # 冒号后面多半是具体的数，一个也对不上就只留前面的结论。
        head, _, detail = clauses[0].partition("：")
        kept, clauses[:1] = [head], [head, detail]
    rest = "".join(clause for clause in clauses if clause not in kept)
    return "".join(kept).strip("；;"), rest


def _numbers(text: str) -> list[Numeral]:
    sizes = ((n, n.full if n.kind == "count" else n.value) for n in numerals(text))
    return [n for n, size in sizes if size >= _TELLING or size % 1]


__all__ = ["abstract", "backed", "from_abstract", "sentences", "summary"]
