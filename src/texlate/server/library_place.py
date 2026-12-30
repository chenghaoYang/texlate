"""论文库里「读到哪里」：已发布版本的页数、章节位置与上次阅读的地方。"""

from __future__ import annotations

import json
from bisect import bisect_right
from typing import TYPE_CHECKING, Any, NamedTuple

from texlate.core.fs import read_saved
from texlate.server.schemas.library import LibraryPlace

if TYPE_CHECKING:
    from pathlib import Path

    from texlate.server.schemas.library import LibrarySection
    from texlate.server.store._library import ReadMark

#: 读过全文的这一比例即算读完；之后多半只剩空白页脚
_END = 0.98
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


def last_read(folder: Path, outline: Outline) -> tuple[LibraryPlace | None, float]:
    """上次读到的地方与时间，以当时正在看的一栏为准；没有记录时为 ``(None, 0)``。"""
    path = folder / "reading.json"
    try:
        read_at = path.stat().st_mtime
        reading = json.loads(path.read_bytes())
        points = reading["positions"]
        side = reading.get("active")
        if side not in points:
            side = next(iter(points))
        fraction = _progress(points[side], outline.pages.get(side, 1))
        marks = outline.marks.get(side, [])
        passed = bisect_right(marks, fraction, key=lambda mark: mark[0])
        section = marks[passed - 1][1] if passed else ""
        page = int(points[side]["page"])
    except (OSError, ValueError, KeyError, TypeError, AttributeError, StopIteration):
        return None, 0.0
    return LibraryPlace(page=page, fraction=fraction, section=section), read_at


def reading_state(
    mark: ReadMark | None, place: LibraryPlace | None, read_at: float
) -> tuple[LibraryPlace | None, bool]:
    """结合用户的标记，得出显示的阅读位置与是否读完。

    标为未读之后没有再打开，就当作没读过；之后又读起来，按新的位置重新算。
    """
    if mark is not None and not mark.finished and read_at <= mark.at:
        return None, False
    ended = place is not None and place.fraction >= _END
    return place, ended or (mark is not None and mark.finished)
