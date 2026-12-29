"""论文库语料：每篇的文本、精读、参考文献与内容向量。

``CorpusLoader`` 按任务修订缓存解析结果，首次读取几十篇约需数秒，之后只处理
新增或重新发布的论文。所有解析都在工作线程内完成，存储读取留在事件循环线程。
"""

from __future__ import annotations

import asyncio
import json
import math
import re
from collections import defaultdict
from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Any

from texlate.arxiv.fetch import normalize_arxiv_id
from texlate.server._common import confine_task_path, src_tar_path
from texlate.server.bibexport import clean_bib_text, extract_ids, load_src_index
from texlate.server.explore.text import Space, Vector, cosine
from texlate.server.library_index import build_paper, paper_key
from texlate.server.paper_insight import Insight
from texlate.server.schemas.explore import PaperCard

if TYPE_CHECKING:
    from pathlib import Path

    from texlate.server.routers.deps import AppDeps

_FIELD = r"(?im)^\s*,?\s*{name}\s*=\s*"
_YEAR = re.compile(r"\b(19[89]\d|20[0-4]\d)\b")
_NEW_ID = re.compile(r"^(\d{2})(\d{2})\.\d{4,5}$")
_MIN_TITLE = 12
#: 期刊、会议名常被写进 title 字段，或被当作条目标题解析出来
_NOT_TITLE = re.compile(
    r"^(advances in neural|proceedings|international conference|conference on"
    r"|arxiv preprint|transactions|journal of)",
    re.IGNORECASE,
)


@dataclass(frozen=True, slots=True)
class Reference:
    r"""一条参考文献。

    ``key`` 优先用 arXiv 编号，否则用规范化标题；``cite_keys`` 是源码里 ``\cite`` 用的
    键名，凭它找到正文在哪一句引用了这篇。
    """

    key: str
    title: str
    arxiv_id: str = ""
    year: int | None = None
    authors: str = ""
    cite_keys: tuple[str, ...] = ()


@dataclass(slots=True)
class LibraryPaper:
    """库内一篇论文及其可用于理解兴趣的全部本机材料。"""

    key: str
    row: dict[str, Any]
    card: PaperCard
    keywords: list[str]
    abstract_original: str
    group_id: str | None = None
    insight: Insight | None = None
    references: tuple[Reference, ...] = ()
    read: bool = False

    def parts(self) -> list[tuple[str, float]]:
        """参与内容相似度的文本及权重。"""
        parts = [
            (self.card.title, 3.0),
            (self.abstract_original or self.card.abstract, 1.0),
            *((word, 2.0) for word in self.keywords),
        ]
        if self.insight is not None:
            parts.append((f"{self.insight.takeaway} {self.insight.method}", 0.5))
        return parts


@dataclass(slots=True)
class Corpus:
    """同一时刻的论文库快照。"""

    papers: dict[str, LibraryPaper]
    groups: dict[str, str]
    space: Space = field(init=False)
    _cited: dict[str, set[str]] | None = field(default=None, init=False)
    _known: dict[str, Reference] = field(default_factory=dict, init=False)
    _refs: dict[str, set[str]] = field(default_factory=dict, init=False)

    def __post_init__(self) -> None:
        """建立全库共享的词权空间。"""
        self.space = Space({key: p.parts() for key, p in self.papers.items()})

    def vector(self, key: str) -> Vector:
        """某篇库内论文的内容向量。"""
        return self.space.vectors[key]

    def coupling(self, a: str, b: str) -> tuple[float, list[Reference]]:
        """两篇论文共同引用了多少：越冷门的共同文献分量越重。"""
        if self._cited is None:
            self._cited, self._known = self._citations()
            self._refs = defaultdict(set)
            for ref, papers in self._cited.items():
                for paper in papers:
                    self._refs[paper].add(ref)
        mine, other = self._refs[a], self._refs[b]
        if not mine or not other:
            return 0.0, []
        weight = {r: 1 / math.log2(1 + len(self._cited[r])) for r in mine & other}
        score = sum(weight.values()) / math.sqrt(len(mine) * len(other))
        shared = sorted(weight, key=lambda r: (-weight[r], r))
        return min(1.0, score * 4), [self._known[r] for r in shared]

    def affinity(self, a: str, b: str) -> float:
        """内容相似与共同引用合成的关系强度，范围 0 到 1。"""
        text = min(1.0, cosine(self.vector(a), self.vector(b)) * 3)
        return 0.6 * text + 0.4 * self.coupling(a, b)[0]

    def owned(self) -> dict[str, str]:
        """可用来识别「已在库中」的编号与规范标题，值为论文键。"""
        out: dict[str, str] = {}
        for key, paper in self.papers.items():
            if paper.card.arxiv_id:
                out[f"arxiv:{paper.card.arxiv_id}"] = key
            out[title_key(paper.card.title)] = key
        return out

    def cocited(self, minimum: int = 2) -> list[tuple[Reference, list[str]]]:
        """被至少 ``minimum`` 篇库内论文引用、但自己不在库中的文献，按引用数降序。"""
        cited, known = self._citations()
        owned = self.owned()
        rows = [
            (known[key], sorted(papers))
            for key, papers in cited.items()
            if len(papers) >= minimum
            and key not in owned
            and title_key(known[key].title) not in owned
        ]
        rows.sort(key=lambda r: (-len(r[1]), -(r[0].year or 0), r[0].title))
        return rows

    def citations_within(self) -> list[tuple[str, str]]:
        """库内论文之间的引用关系 ``(引用者, 被引者)``。"""
        owned = self.owned()
        out: set[tuple[str, str]] = set()
        for key, paper in self.papers.items():
            for ref in paper.references:
                target = owned.get(ref.key) or owned.get(title_key(ref.title))
                if target and target != key:
                    out.add((key, target))
        return sorted(out)

    def _citations(self) -> tuple[dict[str, set[str]], dict[str, Reference]]:
        # 同一文献在不同论文里可能一处有 arXiv 编号、一处只有标题，按标题并到一起。
        by_title: dict[str, str] = {}
        known: dict[str, Reference] = {}
        for paper in self.papers.values():
            for ref in paper.references:
                if ref.arxiv_id:
                    by_title.setdefault(title_key(ref.title), ref.key)
                    known.setdefault(ref.key, ref)
        cited: dict[str, set[str]] = defaultdict(set)
        for key, paper in self.papers.items():
            for ref in paper.references:
                merged = by_title.get(title_key(ref.title), ref.key)
                known.setdefault(merged, ref)
                cited[merged].add(key)
        return cited, known


def title_key(title: str) -> str:
    """忽略大小写、标点与 LaTeX 花括号的标题键。"""
    return "title:" + re.sub(r"[^a-z0-9一-鿿]+", "", title.lower())


def published_of(arxiv_id: str) -> str:
    """新式 arXiv 编号自带投稿年月；旧式编号与上传文件返回空串。"""
    match = _NEW_ID.match(arxiv_id)
    return f"20{match[1]}-{match[2]}" if match else ""


def _bib_field(raw: str, name: str) -> str:
    """取 BibTeX 字段值，支持花括号嵌套与引号。"""
    match = re.search(_FIELD.format(name=name), raw)
    if not match:
        return ""
    rest = raw[match.end() :]
    if not rest:
        return ""
    if rest[0] == '"':
        end = rest.find('"', 1)
        return rest[1:end] if end > 0 else ""
    if rest[0] != "{":
        return re.split(r"[,\n}]", rest, maxsplit=1)[0]
    depth = 0
    for i, ch in enumerate(rest):
        depth += (ch == "{") - (ch == "}")
        if depth == 0:
            return rest[1:i]
    return ""


def _reference(title: str, text: str, year: str, authors: str) -> Reference | None:
    title = " ".join(clean_bib_text(title).split()).strip(" .,\"'“”")
    if len(title) < _MIN_TITLE or _NOT_TITLE.match(title):
        return None
    arxiv, _ = extract_ids(text)
    aid = normalize_arxiv_id(arxiv)[0] if arxiv else ""
    found = _YEAR.search(year)
    first = re.split(r"\s+and\s+|,", clean_bib_text(authors), maxsplit=1)[0].strip()
    return Reference(
        key=f"arxiv:{aid}" if aid else title_key(title),
        title=title,
        arxiv_id=aid,
        year=int(found[1]) if found else None,
        authors=first,
    )


def _bibitem_title(text: str) -> str:
    """从排版后的参考条目里取标题：优先引号内文字，否则取作者之后的一句。"""
    quoted = re.search(r"[“\"`]{1,2}([^”\"']{12,240})[”\"']", text)
    if quoted:
        return quoted[1]
    sentences = re.split(r"(?<=[a-z0-9)\]?!])\.\s+(?=[A-Z0-9]|arXiv)", text)
    return next(
        (s for s in sentences[1:3] if len(s) >= _MIN_TITLE and not _YEAR.fullmatch(s)),
        "",
    )


def read_references(src: Path | None) -> tuple[Reference, ...]:
    r"""从论文源码包解析参考文献；没有 ``.bib`` 时退回 ``\bibitem`` 排版文字。"""
    index = load_src_index(src)
    out: dict[str, Reference] = {}

    def keep(cite_key: str, ref: Reference | None) -> None:
        # 同一篇文献可能以两个键名各列一次。
        if ref:
            first = out.setdefault(ref.key, ref)
            out[ref.key] = replace(first, cite_keys=(*first.cite_keys, cite_key))

    # 模板自带的示例 .bib 会混入无关条目；有 .bbl 时只认真正被引用的键。
    used = {k.lower() for k in index.bibitems}
    for key, (_, raw) in index.bib.items():
        if used and key.lower() not in used:
            continue
        ref = _reference(
            _bib_field(raw, "title"),
            raw,
            _bib_field(raw, "year") or _bib_field(raw, "date"),
            _bib_field(raw, "author"),
        )
        keep(key, ref)
    known = {k.lower() for k in index.bib}
    for key, text in index.bibitems.items():
        if key.lower() in known:
            continue
        keep(key, _reference(_bibitem_title(text), text, text, text[:80]))
    return tuple(out.values())


def _plain_title(text: str) -> str:
    """去掉标题里的换行、转义与 TeX 引号。"""
    text = re.sub(r"\\\\(\[[^\]]*\])?", " ", text)
    text = re.sub(r"\\([&%#$_])", r"\1", text)
    text = re.sub(r"``(.+?)''", r"“\1”", text)
    return " ".join(clean_bib_text(text).split())


def _title_zh(dual: Path | None, title: str) -> str:
    """译本里与原标题一致的译块即中文标题。"""
    if dual is None or not dual.is_file():
        return ""
    wanted = title_key(title)
    try:
        chunks = json.loads(dual.read_text(encoding="utf-8")).get("chunks", [])
    except (OSError, ValueError, AttributeError):
        return ""
    for chunk in chunks[:40]:
        if title_key(clean_bib_text(chunk.get("en") or "")) == wanted:
            return _plain_title(chunk.get("zh") or "")
    return ""


class CorpusLoader:
    """按 ``(任务, 修订)`` 复用解析结果的语料读取器，只能在事件循环线程使用。"""

    def __init__(self, deps: AppDeps) -> None:
        """记录装配依赖；首次 ``load`` 时才读取数据。"""
        self._deps = deps
        self._cache: dict[str, tuple[int, LibraryPaper]] = {}
        self._lock = asyncio.Lock()

    async def load(self, tenant: str) -> Corpus:
        """返回当前论文库；同一篇论文的多个译本只取最新一份。"""
        async with self._lock:
            library = self._deps.store.library
            groups, choices = library.groups(tenant), library.choices(tenant)
            papers: dict[str, LibraryPaper] = {}
            seen: set[str] = set()
            for row in library.editions(tenant):
                rev, identity = int(row["published_rev"] or 0), paper_key(row)
                if not rev or identity in seen:
                    continue
                seen.add(identity)
                cached = self._cache.get(row["id"])
                if cached is None or cached[0] != rev:
                    paper = await self._read(row)
                    self._cache[row["id"]] = (rev, paper)
                else:
                    paper = cached[1]
                folder = self._deps.task_dir(row["id"])
                papers[paper.key] = replace(
                    paper,
                    group_id=choices.get(identity),
                    insight=_load_insight(folder, rev),
                    read=(folder / "reading.json").is_file(),
                )
            return Corpus(papers, groups)

    async def _read(self, row: dict[str, Any]) -> LibraryPaper:
        deps, tid = self._deps, row["id"]
        folder = deps.task_dir(tid)
        chunks = deps.store.library.headings(tid)
        dual = confine_task_path(folder, row["path"]) if row.get("path") else None
        source = src_tar_path(deps, tid)

        def parse() -> LibraryPaper:
            entry = build_paper(folder, row, chunks)
            title = " ".join(str(row["title"] or row["source_name"] or tid).split())
            aid = normalize_arxiv_id(row["arxiv_id"])[0] if row["arxiv_id"] else ""
            words = [*json.loads(row["keywords"] or "[]"), *entry.keywords]
            return LibraryPaper(
                key=f"task:{tid}",
                row=dict(row),
                card=PaperCard(
                    key=f"task:{tid}",
                    arxiv_id=aid,
                    task_id=tid,
                    title=title,
                    title_zh=_title_zh(dual, title),
                    published=published_of(aid),
                    summary=row["summary"] or "",
                    abstract=entry.abstract or entry.abstract_original,
                    topics=list(dict.fromkeys(words))[:8],
                    image=f"/api/task/{tid}/cover?rev={row['published_rev']}",
                ),
                keywords=list(dict.fromkeys(words)),
                abstract_original=entry.abstract_original,
                references=read_references(source),
            )

        return await asyncio.to_thread(parse)


def _load_insight(folder: Path, rev: int) -> Insight | None:
    """读取与当前修订对应的精读；缺失或过期返回 ``None``。"""
    try:
        saved = json.loads((folder / "insight.json").read_bytes())
        return Insight.model_validate(saved["result"]) if saved["rev"] == rev else None
    except (OSError, ValueError, KeyError, TypeError):
        return None
