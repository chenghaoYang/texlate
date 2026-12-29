"""单篇精读的存档 ``insight.json``：当前格式、早期格式的转换、供检索用的要点。

当前格式记 ``version: 2``，正文是分节的内容块。早期文件没有 ``version``，只有几段
纯文字和引文；读取时在内存里转换，下一次写入才换成当前格式，因此不必重新生成。
早期引文在存盘前已逐字核对过，转换后直接视为已找到。
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from itertools import batched
from typing import TYPE_CHECKING, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError

from texlate.server.schemas.blocks import (
    MAX_CITES,
    Block,
    Cite,
    ProseBlock,
    StatsBlock,
    iter_cites,
)
from texlate.server.schemas.explore import AskTurn, PaperCard
from texlate.server.schemas.insight import InsightReading, InsightSection, SectionName

if TYPE_CHECKING:
    from collections.abc import Iterator, Sequence
    from pathlib import Path

FILE_NAME = "insight.json"

_BLOCK: TypeAdapter[Block] = TypeAdapter(Block)
_MARKUP = re.compile(r"([\\`*_$<~])")
_MARK = re.compile(r"\s?\[(\d{1,2})\]")
_BULLET = re.compile(r"^\s*(?:[-*]|\d+\.)\s+")
#: 「哪里要当心」里的小标题，下面是助手自己看出来的，不是作者说的
_GUESSES = "### 推断"
#: 早期的结论常把条件也写在同一句里，从这里断开，前半句才当得了标题
_BREAK = re.compile(r"(?<=.{12})(?:[：；。](?=.)|，(?=但))")


class Evidence(BaseModel):
    """一处原文依据；``page`` 是 PDF 物理页序，从 1 起。"""

    page: int
    quote: str


class Finding(BaseModel):
    """一条论点及其原文依据。"""

    claim: str
    evidence: Evidence


class Insight(BaseModel):
    """一篇精读的要点，除引文外都是纯文字，供语料、画像、检索与全库提问使用。"""

    takeaway: str
    method: str = ""
    findings: list[Finding] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    #: 还没有定论的一条推断
    insight: str = ""
    #: 值得接着问的问题，早期精读没有
    questions: list[str] = Field(default_factory=list)


class InsightFile(BaseModel):
    """``insight.json`` 的内容，仅对 ``rev`` 所指的发布修订有效。"""

    version: Literal[2] = 2
    rev: int
    reading: InsightReading | None = None
    draft: InsightReading | None = None
    thread: list[AskTurn] = Field(default_factory=list)
    papers: dict[str, PaperCard] = Field(default_factory=dict)


def load_insight(folder: Path, rev: int) -> InsightFile | None:
    """读取指定修订的存档；缺失、损坏或属于其他修订时返回 ``None``。"""
    try:
        file = _parse(json.loads((folder / FILE_NAME).read_bytes()))
    except (OSError, ValueError, TypeError):
        return None
    return file if file.rev == rev else None


def load_points(folder: Path, rev: int) -> Insight | None:
    """读取指定修订的精读要点；没有写完的精读时返回 ``None``。"""
    try:
        changed = (folder / FILE_NAME).stat().st_mtime_ns
    except OSError:
        return None
    return _points_at(folder, rev, changed)


@lru_cache(maxsize=1024)
def _points_at(folder: Path, rev: int, changed: int) -> Insight | None:
    """论文库每次刷新都要全部要点，文件没变就不重复解析。"""
    del changed
    file = load_insight(folder, rev)
    return points(file.reading) if file and file.reading else None


# ---------- 存档格式 ----------


def _parse(raw: Any) -> InsightFile:  # noqa: ANN401 -- 任意 JSON 值
    if "version" not in raw:
        return _convert(_Early.model_validate(raw))
    try:
        return InsightFile.model_validate(raw)
    except ValidationError:
        # 块的定义会演进，读不懂的旧块跳过，不连累整份精读。
        _skip_unreadable(raw)
        return InsightFile.model_validate(raw)


def _skip_unreadable(value: Any) -> None:  # noqa: ANN401 -- 任意 JSON 值
    if isinstance(value, dict):
        if isinstance(value.get("blocks"), list):
            value["blocks"] = [item for item in value["blocks"] if _readable(item)]
        for item in value.values():
            _skip_unreadable(item)
    elif isinstance(value, list):
        for item in value:
            _skip_unreadable(item)


def _readable(item: object) -> bool:
    try:
        _BLOCK.validate_python(item)
    except ValidationError:
        return False
    return True


class _EarlyReading(Insight):
    """早期精读的正文就是要点，另加三项。"""

    problem: str = ""
    scope: str = ""
    model: str = ""


class _EarlyTurn(BaseModel):
    """早期的一轮追问。"""

    model_config = ConfigDict(str_strip_whitespace=True, str_min_length=1)

    question: str
    answer: str
    evidence: list[Evidence]


class _Early(BaseModel):
    """早期的 ``insight.json``。"""

    rev: int
    result: _EarlyReading
    thread: list[_EarlyTurn] = Field(default_factory=list)


def _convert(early: _Early) -> InsightFile:
    """把早期的几段纯文字和引文排进固定的小节，文字与引文一处不少。"""
    old = early.result
    total = re.search(r"共 (\d+) 页", old.scope)
    method = [("### 卡在哪", old.problem), ("### 办法", old.method)]
    trust = ["\n".join(f"- {_literal(item)}" for item in old.limitations)]
    trust += [_GUESSES, _literal(old.insight)] if old.insight else []
    sections: list[tuple[SectionName, list[Block]]] = [
        ("claim", _prose("\n\n".join(_BREAK.split(_literal(old.takeaway), 1)))),
        (
            "method",
            _prose("\n\n".join(f"{k}\n\n{_literal(v)}" for k, v in method if v)),
        ),
        ("evidence", _findings(old.findings)),
        ("trust", _prose("\n\n".join(trust))),
    ]
    reading = InsightReading(
        status="done",
        sections=[InsightSection(name=n, blocks=b) for n, b in sections if b],
        pages=int(total[1]) if total else 0,
        abstract_only=old.scope.startswith("仅摘要"),
        agent="claude",
        model=old.model,
        legacy=True,
    )
    thread = [_convert_turn(turn) for turn in early.thread]
    return InsightFile(rev=early.rev, reading=reading, thread=thread)


def _findings(findings: list[Finding]) -> list[Block]:
    blocks: list[Block] = []
    for group in batched(findings, MAX_CITES):
        lines = [f"- {_literal(f.claim)}[{i}]" for i, f in enumerate(group, 1)]
        blocks += _prose("\n".join(lines), [f.evidence for f in group])
    return blocks


def _convert_turn(turn: _EarlyTurn) -> AskTurn:
    """早期回答没有标明哪句对应哪处引文，出处统一放在末尾。"""
    text = _literal(turn.answer)
    blocks = [] if turn.evidence else _prose(text)
    for group in batched(turn.evidence, MAX_CITES):
        marks = "".join(f"[{i}]" for i in range(1, len(group) + 1))
        blocks += _prose(text + marks, group)
        text = ""
    return AskTurn(
        question=turn.question,
        status="done",
        steps=[],
        blocks=blocks,
        followups=[],
        agent="claude",
        started_at=0,
    )


def _prose(text: str, evidence: Sequence[Evidence] = ()) -> list[Block]:
    """一段文字及其出处；没有文字就没有块。"""
    if not text.strip():
        return []
    cites = [Cite(page=item.page, quote=item.quote, found=True) for item in evidence]
    return [ProseBlock(type="prose", text=text, cites=cites)]


def _literal(text: str) -> str:
    """早期文字是纯文本，避开会被当成标记、公式或角标的写法。"""
    return re.sub(r"\[(\d{1,2})\]", r"［\1］", _MARKUP.sub(r"\\\1", text))


# ---------- 要点 ----------


def plain(text: str) -> str:
    """去掉角标、加粗与转义，得到可读的纯文字。"""
    text = _MARK.sub("", text).replace("**", "")
    return re.sub(r"\\([\\`*_$<~])", r"\1", text).strip()


def takeaway(reading: InsightReading) -> str:
    """一句话结论；还没写到时为空串。"""
    return next(iter(_paragraphs(reading, "claim")), "")


def points(reading: InsightReading) -> Insight:
    """从内容块提炼要点。"""
    return Insight(
        takeaway=takeaway(reading),
        method="\n".join(_paragraphs(reading, "method")),
        findings=[
            Finding(claim=claim, evidence=Evidence(page=cite.page, quote=cite.quote))
            for name in ("numbers", "evidence")
            for block in _blocks(reading, name)
            for claim, cite in _claims(block)
            if cite.page is not None
        ],
        limitations=_paragraphs(reading, "trust"),
        insight=next(iter(_paragraphs(reading, "trust", _GUESSES)), ""),
        questions=reading.followups,
    )


def _blocks(reading: InsightReading, name: str) -> list[Block]:
    return [b for s in reading.sections if s.name == name for b in s.blocks]


def _paragraphs(reading: InsightReading, name: str, under: str = "") -> list[str]:
    """一节里的各段与各条，不含小标题；``under`` 只取某个小标题下面的。"""
    blocks = _blocks(reading, name)
    whole = "\n".join(block.text for block in blocks if isinstance(block, ProseBlock))
    return [
        text
        for line in (whole.partition(under)[2] if under else whole).splitlines()
        if not line.startswith("#") and (text := plain(_BULLET.sub("", line)))
    ]


def _claims(block: Block) -> Iterator[tuple[str, Cite]]:
    """一块里每条有出处的论点；图表以标题为论点。"""
    if isinstance(block, StatsBlock):
        for item in block.items:
            if item.cite:
                note = f"（{item.note}）" if item.note else ""
                yield f"{item.label} {item.value}{item.unit}{note}", item.cite
    elif isinstance(block, ProseBlock):
        for line in block.text.splitlines():
            marks = [int(found) for found in _MARK.findall(line)]
            if marks and marks[0] <= len(block.cites):
                yield plain(_BULLET.sub("", line)), block.cites[marks[0] - 1]
    elif title := getattr(block, "title", ""):
        for cite in iter_cites(block)[:1]:
            yield title, cite
