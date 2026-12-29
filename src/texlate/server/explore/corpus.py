"""论文库语料：每篇的文本、精读、参考文献与内容向量，以及用户对方向和论文的设置。

``CorpusLoader`` 按任务修订缓存解析结果，首次读取每篇约需几十毫秒，之后只处理
新增或重新发布的论文。所有解析都在工作线程内完成，存储读取留在事件循环线程。
"""

from __future__ import annotations

import asyncio
import json
import math
import re
import time
from collections import Counter, defaultdict
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal

from texlate.arxiv.fetch import normalize_arxiv_id
from texlate.server._common import (
    confine_task_path,
    published_input_root,
    src_tar_path,
)
from texlate.server.bibexport import clean_bib_text, extract_ids, load_src_index
from texlate.server.explore.grouping import weigh
from texlate.server.explore.memory import ProfileState, Taste
from texlate.server.explore.passages import Translation
from texlate.server.explore.profile import settle_hues
from texlate.server.explore.storage import ExploreStore
from texlate.server.explore.text import Space, Vector, cosine
from texlate.server.library_index import build_paper, paper_key, title_key
from texlate.server.paper_insight import Insight, load_insight, points
from texlate.server.schemas.explore import PaperCard

if TYPE_CHECKING:
    from collections.abc import Mapping

    from texlate.server.routers.deps import AppDeps
    from texlate.server.schemas.insight import InsightReading
    from texlate.server.store._library import ReadMark

    type _Insight = tuple[InsightReading | None, Insight | None]

_FIELD = r"(?im)^\s*,?\s*{name}\s*=\s*"
_YEAR = re.compile(r"\b(19[89]\d|20[0-4]\d)\b")
_NEW_ID = re.compile(r"^(\d{2})(\d{2})\.\d{4,5}$")
_MIN_TITLE = 12
#: 提到这么多次才说得上反复；每条都只提一两次的论文，并没有特别看重哪一条
_OFTEN = 6
#: 两篇的接近程度里，共同引用占的分量，其余看内容
REFERENCES = 0.4
#: 期刊、会议名常被写进 title 字段，或被当作条目标题解析出来
_NOT_TITLE = re.compile(
    r"^(advances in neural|proceedings|international conference|conference on"
    r"|transactions|journal of|arxiv|https?:|doi\b|url\b)",
    re.IGNORECASE,
)
#: 排版条目常把网址、卷号接在标题后面
_TAIL = re.compile(r"[\s.,]*(?:https?://|volume abs/|arxiv:\s?\d).*$", re.IGNORECASE)
#: 排版条目里一句的结尾；人名缩写只有一个大写字母，不算句末
_SENTENCE_END = re.compile(
    r"(?:(?<=[a-z0-9)\]?!])|(?<=[A-Z]{2}))\.\s+(?=[A-Z0-9]|arXiv)"
)
#: 正文里的引用命令；``\\nocite`` 只为列出条目，不算引用
_CITE = re.compile(
    r"\\(?!nocite)[a-z]*cite[a-z]*\*?\s*(?:\[[^\]]*\]\s*)*\{([^}]*)\}", re.IGNORECASE
)


@dataclass(frozen=True, slots=True)
class Reference:
    r"""一条参考文献。

    ``key`` 优先用 arXiv 编号，否则用规范化标题；``cite_keys`` 是源码里 ``\cite`` 用的
    键名，凭它找到正文在哪一句引用了这篇。``mentions`` 是正文提到它的次数，读不出为 0。
    """

    key: str
    title: str
    arxiv_id: str = ""
    year: int | None = None
    authors: str = ""
    cite_keys: tuple[str, ...] = ()
    mentions: int = 0


@dataclass(slots=True)
class LibraryPaper:
    """库内一篇论文及其可用于理解兴趣的全部本机材料。"""

    key: str
    row: dict[str, Any]
    card: PaperCard
    keywords: list[str]
    abstract_original: str
    group_id: str | None = None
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
    def translation(self) -> Translation | None:
        """已发布的译本；没有时为空。"""
        if self.dual is None:
            return None
        rev, main = int(self.row["published_rev"]), self.row.get("main_tex")
        return Translation(self.dual, rev, self.base, str(main or ""))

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
    title = _TAIL.sub("", " ".join(clean_bib_text(title).split())).strip(" .,\"'“”")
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
    return next(
        (
            part
            for part in _SENTENCE_END.split(text)[1:3]
            if len(part) >= _MIN_TITLE and not _NOT_TITLE.match(part)
        ),
        "",
    )


def count_mentions(dual: Path | None) -> Counter[str]:
    r"""译本正文里各 ``\cite`` 键出现的次数，键名一律小写；没有译本时为空。"""
    count: Counter[str] = Counter()
    try:
        chunks = json.loads(dual.read_bytes())["chunks"] if dual else []
    except (OSError, ValueError, KeyError, TypeError):
        return count
    for chunk in chunks:
        for command in (chunk.get("ph") or {}).values():
            count.update(cited_keys(command))
    return count


def cited_keys(command: str) -> list[str]:
    r"""一条 TeX 命令里 ``\cite`` 的键名，一律小写；不是引用命令时为空。"""
    return [
        key.strip().lower()
        for match in _CITE.finditer(command)
        for key in match[1].split(",")
    ]


def read_references(
    src: Path | None, mentions: Mapping[str, int] | None = None
) -> tuple[Reference, ...]:
    r"""从论文源码包解析参考文献；没有 ``.bib`` 时退回 ``\bibitem`` 排版文字。

    作者常把整个文献库随源码上传，``mentions`` 给出时只留正文真正引用过的条目；
    一条都对不上说明键名没读出来，此时全部保留，``mentions`` 记 0。
    """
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
    counted = [
        replace(ref, mentions=sum(mentions.get(k.lower(), 0) for k in ref.cite_keys))
        for ref in out.values()
        if mentions
    ]
    return tuple(ref for ref in counted if ref.mentions) or tuple(out.values())


class CorpusLoader:
    """按 ``(任务, 修订)`` 复用解析结果的语料读取器，只能在事件循环线程使用。"""

    def __init__(self, deps: AppDeps) -> None:
        """记录装配依赖；首次 ``load`` 时才读取数据。"""
        self._deps = deps
        self._store = ExploreStore(deps.root)
        self._cache: dict[str, tuple[int, LibraryPaper]] = {}
        self._readings: dict[str, tuple[tuple[float, int], _Insight]] = {}
        self._index: tuple[object, Index] | None = None
        self._lock = asyncio.Lock()

    async def load(self, tenant: str) -> Corpus:
        """返回当前论文库；同一篇论文的多个译本只取最新一份。"""
        async with self._lock:
            library = self._deps.store.library
            choices, marks = library.choices(tenant), library.read_marks(tenant)
            editions: dict[str, list[dict[str, Any]]] = {}
            for row in library.editions(tenant):
                if row["published_rev"]:
                    editions.setdefault(paper_key(row), []).append(row)
            papers: dict[str, LibraryPaper] = {}
            version: list[object] = []
            for identity, rows in editions.items():
                row, rev = rows[0], int(rows[0]["published_rev"])
                cached = self._cache.get(row["id"])
                if cached is None or cached[0] != rev:
                    cached = self._cache[row["id"]] = (rev, await self._read(row))
                stamp, (reading, insight) = self._insight(
                    self._deps.task_dir(row["id"]), rev
                )
                read, opened = self._reading(rows, marks.get(identity))
                paper = replace(
                    cached[1],
                    group_id=choices.get(identity),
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
            return self._attach(tenant, papers, self._index[1])

    def _attach(
        self, tenant: str, papers: dict[str, LibraryPaper], index: Index
    ) -> Corpus:
        """带上分组、语言与用户在探索里的设置。"""
        library = self._deps.store.library
        lang = str(self._deps.settings_store.load()["target_lang"])
        corpus = Corpus(
            papers,
            library.groups(tenant),
            hues=library.group_hues(tenant),
            lang="en" if lang == "en" else "zh",
            profile=self._store.read(ProfileState, "profile") or ProfileState(),
            taste=self._store.read(Taste, "taste") or Taste(),
            index=index,
        )
        corpus.taste.settle(corpus)
        if settle_hues(corpus):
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

    def _insight(self, folder: Path, rev: int) -> tuple[tuple[float, int], _Insight]:
        """精读文件的版本、正文与要点；文件没变就不重读。"""
        stamp = (_modified(folder / "insight.json"), rev)
        cached = self._readings.get(folder.name)
        if cached is None or cached[0] != stamp:
            file = load_insight(folder, rev)
            reading = file.reading if file else None
            found = (reading, points(reading) if reading else None)
            cached = self._readings[folder.name] = (stamp, found)
        return cached

    async def _read(self, row: dict[str, Any]) -> LibraryPaper:
        deps, tid = self._deps, row["id"]
        folder = deps.task_dir(tid)
        chunks = deps.store.library.headings(tid)
        source = src_tar_path(deps, tid)

        def parse() -> LibraryPaper:
            entry = build_paper(folder, row, chunks)
            dual = confine_task_path(folder, row["path"]) if row["path"] else None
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
                    title_zh=entry.title_zh,
                    published=published_of(aid),
                    summary=row["summary"] or "",
                    abstract=entry.abstract or entry.abstract_original,
                    topics=list(dict.fromkeys(words))[:8],
                    image=f"/api/task/{tid}/cover?rev={row['published_rev']}",
                ),
                keywords=list(dict.fromkeys(words)),
                abstract_original=entry.abstract_original,
                references=read_references(source, count_mentions(dual)),
                dual=dual,
                base=published_input_root(folder, row) / "base",
            )

        return await asyncio.to_thread(parse)


def _modified(path: Path) -> float:
    """文件修改时间；不存在为 0。"""
    try:
        return path.stat().st_mtime
    except OSError:
        return 0.0
