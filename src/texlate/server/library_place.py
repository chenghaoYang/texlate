"""论文库里「读到哪里」：已发布版本的页数、章节位置、上次阅读的地方，以及算不算在读。"""

from __future__ import annotations

import json
from bisect import bisect_right
from typing import TYPE_CHECKING, Any, Final, NamedTuple

from texlate.core.fs import read_saved
from texlate.server.schemas.library import LibraryPlace, ReadState

if TYPE_CHECKING:
    from collections.abc import Iterable
    from pathlib import Path

    from texlate.server.schemas.library import LibrarySection
    from texlate.server.store._library import ReadMark

#: 停留满这么多秒，或往下读过全文的这一比例，才算在读；都不到的只是打开过
_STAYED: Final = 60
_BEGUN: Final = 0.03
#: 读过全文的这一比例即算读完；之后多半只剩空白页脚
_END: Final = 0.98
#: 「读到哪里」按窗口靠上两成的那条线算，刚打开时它就在第一页的这个地方，不算读过
_OPENING: Final = 0.2
#: 「上次读到」只报到小节，再细的标题离开上下文看不懂
_DEPTH = 2


class Outline(NamedTuple):
    """原文与译文各自的页数，以及按先后排好的 ``(全文进度, 章节标题)``。"""

    pages: dict[str, int]
    marks: dict[str, list[tuple[float, str]]]


def _progress(point: dict[str, Any], pages: int) -> float:
    """把页码与页内比例换算成全文进度。"""
    at = point["page"] - 1 + point.get("fraction", 0)
    return min(1.0, max(0.0, at / max(1, pages)))


def read_outline(dual: Path | None, sections: list[LibrarySection]) -> Outline:
    """读取页数与章节位置；对位缓存还没生成或已损坏时只有页数。

    一时读不出来抛 ``UnreadableError``。
    """
    outline = Outline({}, {})
    if dual is None:
        return outline
    content = read_saved(dual, "译文") or b""
    spots = read_saved(dual.with_name("seqpos.json"), "章节位置") or b""
    try:
        documents = json.loads(content)["documents"]
        outline.pages.update(
            {side: int(documents[side]["pages"]) for side in documents}
        )
        located = json.loads(spots)["seqpos"]
        for side, pages in outline.pages.items():
            points = (
                (section, (located.get(str(section.seq)) or {}).get(side[0]))
                for section in sections
                if section.level <= _DEPTH
            )
            outline.marks[side] = sorted(
                (_progress(point, pages), section.title)
                for section, point in points
                if point
            )
    except (ValueError, KeyError, TypeError, AttributeError):
        pass
    return outline


class LastRead(NamedTuple):
    """一个译本的阅读记录。从没打开过时都是空的。"""

    #: 读到哪里；打开后没有动过的没有位置
    place: LibraryPlace | None = None
    #: 上次打开的时间
    at: float = 0
    #: 前后一共停留了多少秒
    seconds: float = 0
    #: 从开头往下读过全文的多少
    passed: float = 0

    @property
    def begun(self) -> bool:
        """真正读起来了，不只是打开看了一眼。"""
        return self.seconds >= _STAYED or self.passed >= _BEGUN


def last_read(folder: Path, outline: Outline) -> LastRead:
    """``reading.json`` 里的阅读记录，位置以当时正在看的一栏为准。"""
    path = folder / "reading.json"
    try:
        opened = LastRead(at=path.stat().st_mtime)
    except OSError:
        return LastRead()
    try:
        reading = json.loads(path.read_bytes())
        opened = opened._replace(seconds=float(reading.get("seconds", 0)))
        points = reading["positions"]
        side = reading.get("active")
        if side not in points:
            side = next(iter(points))
        pages = outline.pages.get(side, 1)
        fraction = _progress(points[side], pages)
        marks = outline.marks.get(side, [])
        above = bisect_right(marks, fraction, key=lambda mark: mark[0])
        section = marks[above - 1][1] if above else ""
        page = int(points[side]["page"])
    except (OSError, ValueError, KeyError, TypeError, AttributeError, StopIteration):
        return opened
    # 不分页的文档只有一页，开头那一段占不了多少
    opening = _OPENING / pages if pages > 1 else 0
    return opened._replace(
        place=LibraryPlace(page=page, fraction=fraction, section=section),
        passed=fraction - opening,
    )


def since(mark: ReadMark | None, record: LastRead) -> LastRead:
    """算上用户的标记之后还作数的记录：标为未读之后没有再打开的，就当作没读过。"""
    if mark is not None and not mark.finished and record.at <= mark.at:
        return LastRead()
    return record


def reading_state(
    mark: ReadMark | None, records: Iterable[LastRead]
) -> tuple[ReadState, float]:
    """一篇论文读到什么程度，以及上次打开它的时间；没有打开过的时间为 0。

    ``records`` 是它各个译本的阅读记录，读得最多的那个算数。论文库与今日都以这里为准。
    """
    known = [since(mark, record) for record in records]
    opened = max((record.at for record in known), default=0.0)
    ended = any(r.place is not None and r.place.fraction >= _END for r in known)
    if ended or (mark is not None and mark.finished):
        return "finished", opened
    if any(record.begun for record in known):
        return "reading", opened
    return ("glanced" if opened else "unopened"), opened
