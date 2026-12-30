"""封面图案参数：由论文题目与主题词决定，前端据此每次画出同一张图。"""

from __future__ import annotations

import re
import zlib
from typing import TYPE_CHECKING, Any, Literal, get_args

from pydantic import BaseModel, ConfigDict

if TYPE_CHECKING:
    from collections.abc import Mapping
    from sqlite3 import Row

Motif = Literal[
    "field", "orbit", "lattice", "wave", "strata", "bloom", "circuit", "terrain"
]

Hue = Literal[255, 45, 165, 85, 350, 145, 295, 25]

#: 八种主题色相，按此顺序分配；相邻两种在色弱模拟下仍可区分，不要重排
HUES: tuple[Hue, ...] = get_args(Hue)

#: 图案、缺省色相与命中的主题词，先命中者为准：越具体的方向越靠前
_TOPICS: tuple[tuple[Motif, int, str], ...] = (
    ("orbit", 295, "agent|tool[- ]use|tool call|computer use|web navigat|planner"),
    ("circuit", 25, "serving|hardware|gpu|kernel|compiler|parallelism|throughput"),
    (
        "strata",
        85,
        "quantiz|prun|distill|low-rank|compress|speculative|kv[- ]cache|efficien|inference",
    ),
    ("wave", 165, "video|audio|speech|diffusion|flow matching|denois|music"),
    ("bloom", 350, "multimodal|vision|visual|image|vlm|clip|embedding|retriev"),
    ("terrain", 145, "reinforcement|reward|policy|rlhf|dpo|grpo|prefer|optimi[sz]"),
    ("lattice", 255, "attention|transformer|context|token|mamba|state space"),
)
_MOTIFS = tuple(
    (motif, hue, re.compile(rf"\b(?:{words})", re.IGNORECASE))
    for motif, hue, words in _TOPICS
)


class Art(BaseModel):
    """``motif`` 选图案，``hue`` 定主色相，``seed`` 定细节。"""

    model_config = ConfigDict(json_schema_serialization_defaults_required=True)

    motif: Motif
    hue: int
    seed: int


def art_of(key: str, text: str, hue: int | None = None) -> Art:
    """``text`` 用题目加主题词；给出 ``hue`` 时改用所属兴趣的颜色。"""
    motif, own = next(
        ((motif, own) for motif, own, words in _MOTIFS if words.search(text)),
        ("field", HUES[0]),
    )
    return Art(
        motif=motif, hue=own if hue is None else hue, seed=zlib.crc32(key.encode())
    )


def task_art(row: Mapping[str, Any] | Row) -> dict[str, Any]:
    """一次翻译的封面图案；编号与论文名片的 ``key`` 相同，各处画出同一张。"""
    return art_of(f"task:{row['id']}", row["title"] or row["source_name"]).model_dump()


__all__ = ["HUES", "Art", "Hue", "Motif", "art_of", "task_art"]
