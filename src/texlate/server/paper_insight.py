"""单篇精读的存档 ``insight.json``：当前格式、早期格式的转换、供检索用的要点。

当前格式记 ``version: 2``，正文是分节的内容块。早期文件没有 ``version``，只有几段
纯文字和引文；读取时在内存里转换，下一次写入才换成当前格式，因此不必重新生成。
早期引文在存盘前已逐字核对过，转换后直接视为已找到。

存档依据的是原文，不是译文：重译一段、换引擎重编都不影响它，原文换了才失效。
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache
from itertools import batched
from typing import TYPE_CHECKING, Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from texlate.core.fs import atomic_json, sha256_file
from texlate.pipeline.tex.revision import source_digest
from texlate.server.common import confine_task_path
from texlate.server.explore.blockio import skip_unreadable
from texlate.server.explore.typeset import typeset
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
    from collections.abc import Iterator, Mapping, Sequence
    from pathlib import Path

    from texlate.server.evidence import Pages

FILE_NAME = "insight.json"
VERSION = 2

_MARKUP = re.compile(r"([\\`*_$<~])")
_MARK = re.compile(r"\s?\[(\d{1,2})(?:\s*[,，、]\s*\d{1,2})*\]")
_BULLET = re.compile(r"^\s*(?:[-*]|\d+\.)\s+")
#: 早期的结论常把条件也写在一起，从句界断开，前半当得了标题。剩下的只有几个字，或以连词
#: 开头、离开前半就读不通时，不从那里断
_BREAK = re.compile(
    r"(?<=.{12})[：；。](?=.{12})"
    r"(?!但|而|并|且|却|也|又|还|或|则|不过|然而|所以|因此|同时)"
)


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


class InsightFile(BaseModel):
    """``insight.json`` 的内容。

    ``rev`` 是页码所对应的发布修订，``original`` 是所依据原文的指纹；早先的存档只有前者。
    ``previous`` 是重写时换下来的那一份，只留最近的，供换回去。
    ``version`` 比这里的新时，其余各项都读不懂，留空。
    """

    version: int = VERSION
    rev: int
    original: str = ""
    reading: InsightReading | None = None
    previous: InsightReading | None = None
    draft: InsightReading | None = None
    thread: list[AskTurn] = Field(default_factory=list)
    papers: dict[str, PaperCard] = Field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class Edition:
    """一篇论文当前发布的一版。

    ``pdf`` 与 ``sha`` 是登记在案的原文 PDF：相对任务目录的路径和 sha256，没有时为空。
    """

    folder: Path
    rev: int
    pdf: str | None
    sha: str | None

    @classmethod
    def of(cls, folder: Path, row: Mapping[str, Any]) -> Edition:
        """由论文库的一行得到。"""
        return cls(folder, row["published_rev"], row["en_path"], row["en_sha"])

    @property
    def original(self) -> str:
        """原文的指纹；没有原文 PDF 时为空。"""
        path = confine_task_path(self.folder, self.pdf) if self.pdf else None
        return _fingerprint(path, self.sha) if path else ""

    def follows(self, rev: int, original: str) -> bool:
        """第 ``rev`` 版到现在，原文是不是没换过；``original`` 是那时记下的指纹。"""
        if rev == self.rev:
            return True
        if original:
            return original == self.original
        # 早先没有记指纹，那一版的 PDF 还没清理掉时，拿它来比。
        then = self.folder.glob(f"builds/rev-{rev}-*/en.pdf")
        return any(_fingerprint(pdf) == self.original for pdf in then)


@lru_cache(maxsize=1024)
def _fingerprint(pdf: Path, sha: str | None = None) -> str:
    """优先认源文件；没有源文件可查的上传 PDF 才认它自己。"""
    return source_digest(pdf.parent) or sha or sha256_file(pdf)


def holds(file: InsightFile, edition: Edition) -> bool:
    """存档依据的是不是当前的原文；看不懂的更新格式一律当作是，以免被覆盖。"""
    return file.version > VERSION or edition.follows(file.rev, file.original)


def model_index(row: Mapping[str, Any], edition: Edition) -> tuple[str, list[str]]:
    """论文库一行里模型提炼的概述与关键词；依据的原文换掉以后不再算数。"""
    if row["summary"] and edition.follows(row["indexed_rev"], row["indexed_original"]):
        return row["summary"], json.loads(row["keywords"])
    return "", []


def load_insight(edition: Edition) -> InsightFile | None:
    """读取存档；缺失、损坏或依据的原文已经换掉时返回 ``None``。

    文件还在、只是一时读不出来时抛出 ``OSError``：当成没有的话，下次写入就把它盖掉了。
    """
    file = _load(edition)
    return file if file and holds(file, edition) else None


def load_points(edition: Edition) -> Insight | None:
    """读取精读要点；没有写完的精读，或一时读不出来时返回 ``None``。"""
    try:
        changed = (edition.folder / FILE_NAME).stat().st_mtime_ns
        return _points_at(edition, changed)
    except OSError:
        return None


@lru_cache(maxsize=1024)
def _points_at(edition: Edition, changed: int) -> Insight | None:
    """论文库每次刷新都要全部要点，文件没变就不重复解析。"""
    del changed
    file = load_insight(edition)
    return points(file.reading) if file and file.reading else None


def stamp(edition: Edition) -> None:
    """给早先的存档补上原文指纹，别的一字不动。旧的一版清理掉以后就无从比较了。"""
    path = edition.folder / FILE_NAME
    atomic_json(path, json.loads(path.read_bytes()) | {"original": edition.original})


def repage(file: InsightFile, pages: Pages, rev: int) -> None:
    """同一份原文换引擎重排以后，把出处改到引文现在所在的页。"""
    for cite in iter_cites(file):
        if cite.found and cite.page:
            cite.page = pages.moved(cite.quote, cite.page)
    file.rev = rev


def set_aside(edition: Edition) -> None:
    """依据的原文已经换掉的、已经损坏的存档改名留下，不让新写的盖掉它。"""
    path, file = edition.folder / FILE_NAME, _load(edition)
    if file and not holds(file, edition):
        path.replace(path.with_name(f"insight.rev-{file.rev}.json"))
    elif file is None and path.exists():
        path.replace(path.with_name("insight.damaged.json"))


def _load(edition: Edition) -> InsightFile | None:
    try:
        raw = (edition.folder / FILE_NAME).read_bytes()
    except FileNotFoundError:
        return None
    try:
        return _parse(json.loads(raw))
    except (ValueError, TypeError):
        return None


# ---------- 存档格式 ----------


def _parse(raw: Any) -> InsightFile:  # noqa: ANN401 -- 任意 JSON 值
    if "version" not in raw:
        return _convert(_Early.model_validate(raw))
    if raw["version"] > VERSION:
        return InsightFile(version=raw["version"], rev=0)
    try:
        return InsightFile.model_validate(raw)
    except ValidationError:
        # 块的定义会演进，读不懂的旧块跳过，不连累整份精读。
        skip_unreadable(raw)
        return InsightFile.model_validate(raw)


class _EarlyReading(Insight):
    """早期精读的正文就是要点，另加四项。"""

    problem: str = ""
    insight: str = ""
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
    original: str = ""
    result: _EarlyReading
    thread: list[_EarlyTurn] = Field(default_factory=list)


def _convert(early: _Early) -> InsightFile:
    """把早期的几段纯文字和引文排进固定的小节，文字与引文一处不少。"""
    old = early.result
    total = re.search(r"共 (\d+) 页", old.scope)
    method = {"卡在哪": _literal(old.problem), "办法": _literal(old.method)}
    limits = "\n".join(f"- {_literal(item)}" for item in old.limitations)
    trust = {"局限": limits, "推断": _literal(old.insight)}
    sections: list[tuple[SectionName, list[Block]]] = [
        ("claim", _prose("\n\n".join(_BREAK.split(_literal(old.takeaway), 1)))),
        ("method", _headed(method)),
        ("evidence", _findings(old.findings)),
        ("trust", _headed(trust)),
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
    return InsightFile(
        rev=early.rev, original=early.original, reading=reading, thread=thread
    )


def _headed(parts: dict[str, str]) -> list[Block]:
    """每段文字前面加上小标题，空的不写。"""
    return _prose("\n\n".join(f"### {k}\n\n{v}" for k, v in parts.items() if v))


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
    """早期文字是纯文本，避开会被当成标记、公式或角标的写法，标点换成全站用的。"""
    marked = _MARKUP.sub(r"\\\1", typeset(text))
    return re.sub(r"\[(\d{1,2})\]", r"［\1］", marked)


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
    )


def _blocks(reading: InsightReading, name: str) -> list[Block]:
    return [b for s in reading.sections if s.name == name for b in s.blocks]


def _paragraphs(reading: InsightReading, name: str) -> list[str]:
    """一节里的各段与各条，不含小标题。"""
    return [
        text
        for block in _blocks(reading, name)
        if isinstance(block, ProseBlock)
        for line in block.text.splitlines()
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
