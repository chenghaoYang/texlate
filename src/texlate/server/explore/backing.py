"""回答里的实测值都点得回原文：所配的引文没写着它时，就近补上写着它的那一处。

只在读过的原文里找，不再问模型：先把引文放宽，再看别的摘录里有没有。都没有就维持原样，
界面也就只说引文见于哪一页，不说数字也在。引的是表格里的一行、这些数却一个也不在里面时，
是行引错了还是数写错了分不清，也维持原样。
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any, Final

from texlate.server.explore.footnotes import MARKED, Clause, clauses
from texlate.server.explore.numerals import (
    claimed,
    measured,
    missing,
    numerals,
    stated,
)
from texlate.server.explore.widening import is_row, widened
from texlate.server.schemas.blocks import (
    MAX_CITES,
    Cite,
    ExplorerBlock,
    HeatmapBlock,
    LinesBlock,
    QuoteBlock,
)

if TYPE_CHECKING:
    from collections.abc import Collection, Iterable, Sequence

    from pydantic import BaseModel

    from texlate.server.explore.footnotes import Marked
    from texlate.server.explore.grounding import Sources
    from texlate.server.explore.numerals import Numeral

#: 构件里会写数的字段
FIELDS: Final = ("value", "x", "y", "text", "detail", "reason")
#: 引文就是正文、或整块共用一处出处的，不动
_WHOLE: Final = (QuoteBlock, LinesBlock, HeatmapBlock, ExplorerBlock)
#: 助手自己推出来的话以此开头，不配出处
_INFERRED: Final = "推断"
_DECIMAL: Final = re.compile(r"\d\.\d")


def back(part: BaseModel, sources: Sources) -> None:
    """给一个构件里的实测值补上出处，就地改；原有的出处须已核对过。"""
    if isinstance(part, MARKED):
        _back_text(part, sources)
    elif not isinstance(part, _WHOLE):
        _back_part(part, sources)


def _back_part(part: Any, sources: Sources) -> None:  # noqa: ANN401 -- 各种带出处的构件
    """只能有一处出处的构件：放宽它，或换成写全了的另一处。"""
    cite = getattr(part, "cite", None)
    if cite is None or not cite.found:
        return
    said = " ".join(str(getattr(part, name, "")) for name in FIELDS)
    wanted = measured(said)
    absent = _unstated(wanted, [cite])
    if (
        absent
        and not _widen(cite, absent, sources)
        and not _wrong_row(wanted, absent, [cite])
    ):
        part.cite = _passage(claimed(said), {cite.paper}, sources) or cite


def _back_text(part: Marked, sources: Sources) -> None:
    """正文：放宽已有的引文，或在写着数的那半句后面添一个角标。"""
    text, at = "", 0
    for clause in clauses(part.text):
        number = _another(clause, part.cites, sources)
        text += part.text[at : clause.end] + (f"[{number}]" if number else "")
        at = clause.end
    part.text = text + part.text[at:]


def _another(clause: Clause, cites: list[Cite], sources: Sources) -> int:
    """这半句还要添第几处出处，没列出的先列进 ``cites``；不用添时为 0。"""
    listed = enumerate(cites, 1)
    own = [cite for number, cite in listed if number in clause.marks and cite.found]
    wanted = measured(clause.text)
    absent = _unstated(wanted, own)
    if not absent or any(_widen(cite, absent, sources) for cite in own):
        return 0
    if _wrong_row(wanted, absent, own):
        return 0
    if own:
        found = _passage(absent, {cite.paper for cite in own}, sources)
    else:
        found = (
            _passage(claimed(clause.text), (), sources) if _telling(clause) else None
        )
    if found is None:
        return 0
    if found not in cites:
        if len(cites) == MAX_CITES:
            return 0
        cites.append(found)
    return cites.index(found) + 1


def _telling(clause: Clause) -> bool:
    """单凭里面的数认得出说的是哪一处：孤零零一个 256 在哪篇里都可能出现，不行。"""
    if clause.text.startswith(_INFERRED):
        return False
    return len(measured(clause.text)) > 1 or bool(_DECIMAL.search(clause.text))


def _unstated(wanted: Iterable[Numeral], cites: Iterable[Cite]) -> list[Numeral]:
    """这几处引文都没写着的数。"""
    return missing(wanted, [each for cite in cites for each in numerals(cite.quote)])


def _wrong_row(
    wanted: Sequence[Numeral], absent: Sequence[Numeral], cites: Iterable[Cite]
) -> bool:
    """引的是表格里的一行，要找的数却一个也不在里面。"""
    return len(absent) == len(wanted) and any(is_row(cite.quote) for cite in cites)


def _widen(cite: Cite, wanted: Sequence[Numeral], sources: Sources) -> bool:
    """放宽一处引文；附近没有这些数时不动，返回假。"""
    wider = widened(sources.around(cite), cite.quote, wanted)
    cite.quote = wider or cite.quote
    return bool(wider)


def _passage(
    wanted: Sequence[Numeral], papers: Collection[str], sources: Sources
) -> Cite | None:
    """已核对的摘录里写着全部这些数的一处；不知道是哪篇时，只有一篇写着才算。"""
    found = [
        cite
        for cite in sources.evidence.values()
        if (not papers or cite.paper in papers) and stated(wanted, numerals(cite.quote))
    ]
    return found[0].model_copy() if len({cite.paper for cite in found}) == 1 else None


__all__ = ["FIELDS", "back"]
