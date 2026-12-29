"""论文库语料：每篇的文本、精读、参考文献与内容向量，以及用户对方向和论文的设置。

``CorpusLoader`` 从 ``library_entry`` 取解析好的条目，条目或论文信息变了才重建。
耗时的计算都在工作线程内完成，存储读取留在事件循环线程。
"""

from __future__ import annotations

import asyncio
import math
import re
import time
from collections import defaultdict
from contextlib import suppress
from dataclasses import dataclass, field, replace
from datetime import datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal

from texlate.arxiv.fetch import normalize_arxiv_id
from texlate.server._common import confine_task_path, published_input_root
from texlate.server.explore.grouping import weigh
from texlate.server.explore.memory import ProfileState, Taste
from texlate.server.explore.passages import Translation
from texlate.server.explore.profile import settle_hues
from texlate.server.explore.storage import ExploreStore
from texlate.server.explore.text import Space, Vector, cosine
from texlate.server.library_advice import advice
from texlate.server.library_index import paper_key, title_key
from texlate.server.paper_insight import (
    Edition,
    Insight,
    load_insight,
    model_index,
    points,
)
from texlate.server.schemas.explore import PaperCard

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping
    from datetime import date

    from texlate.server.explore.references import Reference
    from texlate.server.library_entry import Entry
    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.insight import InsightReading
    from texlate.server.store._library import ReadMark

    type _Insight = tuple[InsightReading | None, Insight | None]

_NEW_ID = re.compile(r"^(\d{2})(\d{2})\.\d{4,5}$")
#: 提到这么多次才说得上反复；每条都只提一两次的论文，并没有特别看重哪一条
_OFTEN = 6
#: 两篇的接近程度里，共同引用占的分量，其余看内容
REFERENCES = 0.4


@dataclass(slots=True)
class LibraryPaper:
    """库内一篇论文及其可用于理解兴趣的全部本机材料。"""

    key: str
    row: dict[str, Any]
    card: PaperCard
    keywords: list[str]
    abstract_original: str
    #: 原文的指纹：译文怎么重做都不变，换了原文才变；没有原文可认时是修订号
    original: str = ""
    group_id: str | None = None
    #: 还没归类时论文库建议的分组；用户说过不归入任何分组的，``apart`` 为真
    advised: str | None = None
    apart: bool = False
    #: 写完的精读，以及从中提炼的要点
    reading: InsightReading | None = None
    insight: Insight | None = None
    references: tuple[Reference, ...] = ()
    read: bool = False
    #: 入库与上次打开阅读的时间；没打开过为 0
    added: float = 0
    opened: float = 0
    #: 已发布的译本，原文与译文逐段对照；和它的 LaTeX 源码所在的目录
    dual: Path | None = None
    base: Path = Path()
    #: 词表主题的分量，构造时由题目、关键词与摘要算出
    topics: dict[str, float] = field(default_factory=dict)

    def __post_init__(self) -> None:
        """匹配词表较慢，只在解析论文时做一次，之后随 ``replace`` 带过去。"""
        if not self.topics:
            abstract = self.abstract_original or self.card.abstract
            words = "; ".join(self.keywords)
            self.topics = weigh(((self.card.title, 3.0), (words, 2.0), (abstract, 1.0)))

    @property
    def rev(self) -> int:
        """已发布的是第几版译本，每次重新翻译或排版都加一。"""
        return int(self.row["published_rev"])

    @property
    def translation(self) -> Translation | None:
        """已发布的译本；没有时为空。"""
        if self.dual is None:
            return None
        main = self.row.get("main_tex")
        return Translation(self.dual, self.rev, self.base, str(main or ""))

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


class Index:
    """只随论文内容变化的部分：词权空间与引用关系。内容没变时各次读取共用一份。"""

    def __init__(self, papers: Mapping[str, LibraryPaper]) -> None:
        """几百篇约需几百毫秒，读取器放在工作线程里建。"""
        self.space = Space({key: p.parts() for key, p in papers.items()})
        #: 算过的两两接近程度
        self.near: dict[tuple[str, str], float] = {}
        self.refs, self.known = _citations(papers)
        self.cited: dict[str, set[str]] = defaultdict(set)
        for key, refs in self.refs.items():
            for ref in refs:
                self.cited[ref].add(key)


@dataclass(slots=True)
class Corpus:
    """同一时刻的论文库快照，连同用户的分组、方向设置与反馈。"""

    papers: dict[str, LibraryPaper]
    groups: dict[str, str]
    hues: dict[str, int] = field(default_factory=dict)
    lang: Literal["zh", "en"] = "zh"
    profile: ProfileState = field(default_factory=ProfileState)
    taste: Taste = field(default_factory=Taste)
    now: float = field(default_factory=time.time)
    index: Index | None = None
    space: Space = field(init=False)
    _index: Index = field(init=False)

    def __post_init__(self) -> None:
        """没有现成的索引就当场建立。"""
        self._index = self.index or Index(self.papers)
        self.space = self._index.space

    @property
    def today(self) -> date:
        """这份快照是哪一天的，按本机时区。"""
        return datetime.fromtimestamp(self.now).astimezone().date()

    def vector(self, key: str) -> Vector:
        """某篇库内论文的内容向量。"""
        return self.space.vectors[key]

    def coupling(self, a: str, b: str) -> tuple[float, list[Reference]]:
        """两篇论文共同引用了多少：越冷门的共同文献分量越重。"""
        cited, known = self._index.cited, self._index.known
        mine, other = self._index.refs[a], self._index.refs[b]
        if not mine or not other:
            return 0.0, []
        both = mine.keys() & other.keys()
        weight = {r: 1 / math.log2(1 + len(cited[r])) for r in both}
        score = sum(weight.values()) / math.sqrt(len(mine) * len(other))
        shared = sorted(weight, key=lambda r: (-weight[r], r))
        return min(1.0, score * 4), [known[r] for r in shared]

    def affinity(self, a: str, b: str) -> float:
        """内容相似与共同引用合成的关系强度，范围 0 到 1；与两篇的先后次序无关。"""
        pair = (a, b) if a < b else (b, a)
        near = self._index.near
        if pair not in near:
            one, other = pair
            text = min(1.0, cosine(self.vector(one), self.vector(other)) * 3)
            both = REFERENCES * self.coupling(one, other)[0]
            # 求和次序不同会差在最后几位，取整后布局才逐位可复现。
            near[pair] = round((1 - REFERENCES) * text + both, 6)
        return near[pair]

    def owned(self) -> dict[str, str]:
        """可用来识别「已在库中」的编号与规范标题，值为论文键。"""
        out: dict[str, str] = {}
        for key, paper in self.papers.items():
            if paper.card.arxiv_id:
                out[f"arxiv:{paper.card.arxiv_id}"] = key
            out[title_key(paper.card.title)] = key
        return out

    def references_of(self, key: str) -> Mapping[str, Reference]:
        """一篇论文的参考文献，写法与引用键都是它自己的；字典的键跨论文一致。"""
        return self._index.refs[key]

    def emphasis(self, key: str, ref: str) -> float:
        """一篇论文有多看重某条文献，0 到 1：正文提到的次数，与提得最多的那条相比。"""
        refs = self._index.refs[key]
        if ref not in refs:
            return 0.0
        most = max(_OFTEN, *(entry.mentions for entry in refs.values()))
        return math.log2(1 + refs[ref].mentions) / math.log2(1 + most)

    def missing(self) -> list[tuple[str, dict[str, int]]]:
        """库内论文引用了、但库里没有的文献键，以及各篇正文提到它的次数。"""
        owned = self.owned()
        refs, known = self._index.refs, self._index.known
        return [
            (ref, {key: refs[key][ref].mentions for key in sorted(citing)})
            for ref, citing in self._index.cited.items()
            if ref not in owned and title_key(known[ref].title) not in owned
        ]

    def cocited(self, minimum: int = 2) -> list[tuple[Reference, list[str]]]:
        """被至少 ``minimum`` 篇库内论文引用、但自己不在库中的文献，按引用数降序。"""
        rows = [
            (self._index.known[ref], list(citing))
            for ref, citing in self.missing()
            if len(citing) >= minimum
        ]
        rows.sort(key=lambda r: (-len(r[1]), -(r[0].year or 0), r[0].title))
        return rows

    def reference(self, ref: str) -> Reference:
        """一条文献写得最好的一份。"""
        return self._index.known[ref]

    def cited_as(self, names: Iterable[str]) -> str:
        """库内论文的参考文献里，文献键是这几个之一的那条；都没引用过时为空。"""
        return next((name for name in names if name in self._index.known), "")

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


def _citations(
    papers: Mapping[str, LibraryPaper],
) -> tuple[dict[str, dict[str, Reference]], dict[str, Reference]]:
    """各篇的参考文献，以及每条写得最好的一份；有编号的与只有标题的按标题并到一起。"""
    by_title: dict[str, str] = {}
    for paper in papers.values():
        for ref in paper.references:
            if ref.arxiv_id:
                by_title.setdefault(title_key(ref.title), ref.key)
    known: dict[str, Reference] = {}
    refs: dict[str, dict[str, Reference]] = {key: {} for key in papers}
    for key, paper in papers.items():
        for ref in paper.references:
            merged = by_title.get(title_key(ref.title), ref.key)
            twin = refs[key].get(merged)
            refs[key][merged] = _joined(twin, ref) if twin else ref
            if merged not in known or _legibility(ref) > _legibility(known[merged]):
                known[merged] = ref
    return refs, known


def _joined(one: Reference, other: Reference) -> Reference:
    """同一篇文献在一份参考文献里列了两次。"""
    keys = (*one.cite_keys, *other.cite_keys)
    return replace(one, cite_keys=keys, mentions=one.mentions + other.mentions)


def _legibility(ref: Reference) -> tuple[bool, bool, int]:
    """各篇抄录的标题质量不一：先要有编号，再避开只写了编号的，最后取大小写完整的。"""
    return (
        bool(ref.arxiv_id),
        not ref.title.lower().startswith("arxiv"),
        sum(word[0].isupper() for word in ref.title.split()),
    )


def published_of(arxiv_id: str) -> str:
    """新式 arXiv 编号自带投稿年月；旧式编号与上传文件返回空串。"""
    match = _NEW_ID.match(arxiv_id)
    return f"20{match[1]}-{match[2]}" if match else ""


class CorpusLoader:
    """按论文复用语料的读取器，只能在事件循环线程使用。"""

    def __init__(self, deps: AppDeps) -> None:
        """记录装配依赖；首次 ``load`` 时才读取数据。"""
        self._deps = deps
        self._store = ExploreStore(deps.root)
        self._cache: dict[str, tuple[Entry, LibraryPaper]] = {}
        self._readings: dict[str, tuple[tuple[float, Edition], _Insight]] = {}
        self._index: tuple[object, Index] | None = None
        self._advised: tuple[object, dict[str, str | None]] | None = None
        self._lock = asyncio.Lock()

    async def load(self, tenant: str) -> Corpus:
        """返回当前论文库；同一篇论文的多个译本只取最新一份。"""
        async with self._lock:
            library = self._deps.store.library
            choices, marks = library.choices(tenant), library.read_marks(tenant)
            groups, every = library.groups(tenant), library.editions(tenant)
            editions: dict[str, list[dict[str, Any]]] = {}
            for row in every:
                if row["published_rev"]:
                    editions.setdefault(paper_key(row), []).append(row)
            newest = [rows[0] for rows in editions.values()]
            entries = await self._deps.entries.load(every)
            await asyncio.to_thread(self._refresh, newest, entries)
            advised = await self._advise(every, entries, groups, choices)
            papers: dict[str, LibraryPaper] = {}
            version: list[object] = []
            for identity, rows in editions.items():
                tid = rows[0]["id"]
                stamp, (reading, insight) = self._insight(rows[0])
                read, opened = self._reading(rows, marks.get(identity))
                paper = replace(
                    self._cache[tid][1],
                    group_id=choices.get(identity),
                    advised=advised.get(tid),
                    apart=identity in choices and choices[identity] is None,
                    reading=reading,
                    insight=insight,
                    read=read,
                    opened=opened,
                    added=min(row["created_at"] for row in rows),
                )
                papers[paper.key] = paper
                version.append((paper.key, stamp))
            if self._index is None or self._index[0] != version:
                self._index = (version, await asyncio.to_thread(Index, papers))
            return self._attach(tenant, papers, groups, self._index[1])

    async def _advise(
        self,
        rows: list[dict[str, Any]],
        entries: dict[str, Entry],
        groups: dict[str, str],
        choices: dict[str, str | None],
    ) -> dict[str, str | None]:
        """论文库建议还没归类的各篇进哪个分组，以任务为键；论文和分组都没变就不重算。"""
        version = (rows, groups, choices)
        if self._advised is None or self._advised[0] != version:
            found = await asyncio.to_thread(
                advice,
                {row["id"]: row for row in rows},
                entries,
                self._deps.task_dir,
                groups,
                choices,
            )
            homes = {tid: each.group_id for tid, each in found.items()}
            self._advised = (version, homes)
        return self._advised[1]

    def _attach(
        self,
        tenant: str,
        papers: dict[str, LibraryPaper],
        groups: dict[str, str],
        index: Index,
    ) -> Corpus:
        """带上分组、语言与用户在探索里的设置。"""
        lang = str(self._deps.settings_store.load()["target_lang"])
        corpus = Corpus(
            papers,
            groups,
            hues=self._deps.store.library.group_hues(tenant),
            lang="en" if lang == "en" else "zh",
            profile=self._store.read(ProfileState, "profile") or ProfileState(),
            taste=self._store.read(Taste, "taste") or Taste(),
            index=index,
        )
        corpus.taste.settle(corpus)
        if settle_hues(corpus):
            # 只差颜色没记住，不该让整个探索打不开；下次读库时再存。
            with suppress(OSError):
                self._store.write("profile", corpus.profile)
        return corpus

    def _reading(
        self, rows: list[dict[str, Any]], mark: ReadMark | None
    ) -> tuple[bool, float]:
        """读过没有与上次打开的时间，各译本合计；标为未读后没再打开的算没读。"""
        folders = (self._deps.task_dir(row["id"]) for row in rows)
        opened = max(_modified(folder / "reading.json") for folder in folders)
        if mark is not None and not mark.finished and opened <= mark.at:
            return False, 0.0
        return bool(opened) or mark is not None, opened

    def _insight(self, row: dict[str, Any]) -> tuple[tuple[float, Edition], _Insight]:
        """精读文件的版本、正文与要点；文件没变就不重读，读不出来的这次先当没有。"""
        edition = Edition.of(self._deps.task_dir(row["id"]), row)
        stamp = (_modified(edition.folder / "insight.json"), edition)
        cached = self._readings.get(row["id"])
        if cached is None or cached[0] != stamp:
            try:
                file = load_insight(edition)
            except OSError:
                return (0.0, edition), (None, None)
            reading = file.reading if file else None
            found = (reading, points(reading) if reading else None)
            cached = self._readings[row["id"]] = (stamp, found)
        return cached

    def _refresh(self, rows: list[dict[str, Any]], entries: dict[str, Entry]) -> None:
        """重建条目换过、或题名与关键词改过的论文。"""
        for row in rows:
            entry, held = entries[row["id"]], self._cache.get(row["id"])
            if held is None or held[0] is not entry or held[1].row != row:
                self._cache[row["id"]] = (entry, self._paper(row, entry))

    def _paper(self, row: dict[str, Any], entry: Entry) -> LibraryPaper:
        tid, indexed = row["id"], entry.paper
        folder = self._deps.task_dir(tid)
        title = " ".join(str(row["title"] or row["source_name"] or tid).split())
        aid = normalize_arxiv_id(row["arxiv_id"])[0] if row["arxiv_id"] else ""
        edition = Edition.of(folder, row)
        summary, words = model_index(row, edition)
        words = list(dict.fromkeys([*words, *indexed.keywords]))
        return LibraryPaper(
            key=f"task:{tid}",
            row=dict(row),
            card=PaperCard(
                key=f"task:{tid}",
                arxiv_id=aid,
                task_id=tid,
                title=title,
                title_zh=indexed.title_zh,
                published=published_of(aid),
                summary=summary,
                abstract=indexed.abstract or indexed.abstract_original,
                topics=words[:8],
                image=f"/api/task/{tid}/cover?rev={row['published_rev']}",
            ),
            keywords=words,
            abstract_original=indexed.abstract_original,
            original=edition.original or str(row["published_rev"]),
            references=entry.references,
            dual=confine_task_path(folder, row["path"]) if row["path"] else None,
            base=published_input_root(folder, row) / "base",
        )


def _modified(path: Path) -> float:
    """文件修改时间；不存在为 0。"""
    try:
        return path.stat().st_mtime
    except OSError:
        return 0.0
