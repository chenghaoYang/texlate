"""翻译段用模拟译者真跑一遍：译文写回源码树，逐块明细与术语指标照常产出。"""

from __future__ import annotations

import json
from types import SimpleNamespace
from typing import TYPE_CHECKING

from specs.soak import xlat

from texlate.llm.mock import MockTranslator

if TYPE_CHECKING:
    from pathlib import Path

    import pytest

_PAPER = r"""\documentclass{article}
\begin{document}
Speculative decoding drafts several tokens and then verifies them together.
\end{document}
"""


def test_the_translated_tree_replaces_the_parsed_one(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    zh = tmp_path / "zh"
    zh.mkdir()
    (zh / "main.tex").write_text(_PAPER, encoding="utf-8")
    (zh / "parse.json").write_text("{}", encoding="utf-8")
    ctx = SimpleNamespace(
        arm="baseline",
        idc="2211.17192",
        cell={},
        params={
            "model": "m",
            "no_probe": True,
            "max_tries": 1,
            "concurrency": 2,
            "oversize_cap": 0,
        },
        src_path=lambda: None,
        gateway=lambda: None,
        seg_cache=lambda **_: {},
        paper_dir=lambda: tmp_path,
        asset_dir=lambda kind: tmp_path / kind,
        upstream_asset_dir=lambda kind: tmp_path / kind,
    )
    monkeypatch.setattr(xlat, "GatewayTranslator", lambda *_a, **_k: MockTranslator())

    done = xlat._xlat(ctx)  # noqa: SLF001 -- 整段的入口

    assert done["status"] == "ok", done
    stats = done["metrics"]["translate"]
    assert (stats["chunks"], stats["ok"], stats["files"]) == (1, 1, 1)
    assert "term_note" not in stats
    written = (zh / "main.tex").read_text(encoding="utf-8")
    assert "这是译文" in written
    assert "Speculative" not in written
    detail = (tmp_path / "state" / "xlat-detail.jsonl").read_text(encoding="utf-8")
    assert json.loads(detail)["status"] == "ok"
