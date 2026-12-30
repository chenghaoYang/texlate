"""译本测试用具：几段话写成 ``dual.json``，连同阅读器的定位缓存。"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from pathlib import Path


def write_dual(
    folder: Path, chunks: list[dict[str, Any]], **pages: dict[str, int]
) -> Path:
    """译本与定位缓存；``pages`` 每项是 ``s段号={"o": 原文页, "t": 译文页}``。"""
    rows = [
        {"seq": seq, "src_file": "main.tex", "kind": "para", "en": "", "ph": {}} | chunk
        for seq, chunk in enumerate(chunks)
    ]
    dual = folder / "dual.json"
    dual.write_text(json.dumps({"chunks": rows}), encoding="utf-8")
    places = {
        name[1:]: {side: {"page": page, "fraction": 0} for side, page in sides.items()}
        for name, sides in pages.items()
    }
    dual.with_name("seqpos.json").write_text(json.dumps({"seqpos": places}))
    return dual


def marked(
    text: str, *, side: str = "zh", en: str = "", **marks: str
) -> dict[str, Any]:
    """一段带占位符的话，``marks`` 是各占位符代表的 TeX 命令，``en`` 是它的原文。"""
    said = {"en": en, side: text} if en else {side: text}
    return said | {"ph": {f"[[{name}]]": value for name, value in marks.items()}}


__all__ = ["marked", "write_dual"]
