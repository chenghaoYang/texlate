"""关掉终端窗口（SIGHUP）时，``texlate web`` 按正常停止收尾。"""

from __future__ import annotations

import signal
from typing import TYPE_CHECKING

import pytest

from texlate.cli.web import _stop_on_hangup

if TYPE_CHECKING:
    from collections.abc import Iterator

if not hasattr(signal, "SIGHUP"):
    pytest.skip("无 SIGHUP 平台不适用", allow_module_level=True)


@pytest.fixture
def stopped() -> Iterator[list[int]]:
    """记下收到的 SIGTERM，用完还原两个信号。"""
    seen: list[int] = []
    before = signal.getsignal(signal.SIGHUP)
    stop = signal.signal(signal.SIGTERM, lambda number, _: seen.append(number))
    yield seen
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGHUP, before)


def test_closing_the_terminal_stops_the_service_the_normal_way(
    stopped: list[int],
) -> None:
    signal.signal(signal.SIGHUP, signal.SIG_DFL)
    _stop_on_hangup()
    signal.raise_signal(signal.SIGHUP)
    assert stopped == [signal.SIGTERM]


def test_a_service_started_with_nohup_keeps_running(stopped: list[int]) -> None:
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    _stop_on_hangup()
    signal.raise_signal(signal.SIGHUP)
    assert stopped == []
