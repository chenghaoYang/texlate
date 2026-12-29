"""arXiv 什么时候公布新论文：美东周日到周四晚上八点，折合北京时间周一到周五上午。

周末没有新论文，那两天的今日刊换一种排法。美国节假日的顺延不算在内。
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Final
from zoneinfo import ZoneInfo

_ARXIV: Final = ZoneInfo("America/New_York")
_AT: Final = time(20)
#: 周五、周六晚上不公布，以 ``date.weekday()`` 计
_SILENT: Final = frozenset({4, 5})


def announcement(day: date) -> datetime | None:
    """本地 ``day`` 这一天里公布新论文的时刻；这天没有时为空。"""
    for near in (day - timedelta(days=1), day, day + timedelta(days=1)):
        moment = datetime.combine(near, _AT, _ARXIV).astimezone()
        if near.weekday() not in _SILENT and moment.date() == day:
            return moment
    return None


def latest(now: datetime) -> datetime:
    """``now`` 之前最近一次公布的时刻。"""
    days = (now.date() - timedelta(days=back) for back in range(5))
    moments = (moment for day in days if (moment := announcement(day)))
    return next(moment for moment in moments if moment <= now)


__all__ = ["announcement", "latest"]
