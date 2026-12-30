r"""论文元数据层：Atom API 主源，OAI-PMH ``arXivRaw`` 兜底（提供版本史与 license）。

``fetch_metadata_batch`` 按一批 id 取，``search_metadata`` 按检索式取，都只走 Atom，
供探索功能找新论文、按标题认领文献和统计月投稿量。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC
from email.utils import parsedate_to_datetime
from http import HTTPStatus
from typing import TYPE_CHECKING, Final
from urllib.parse import urlencode

import httpx
from defusedxml import ElementTree
from defusedxml.common import DefusedXmlException

from texlate.arxiv.fetch import Fetcher, normalize_arxiv_id, req_base_ver, valid_id
from texlate.arxiv.ratelimit import BudgetExhaustedError, ParkedError

if TYPE_CHECKING:
    from collections.abc import Iterable
    from xml.etree.ElementTree import Element

ATOM_API: Final = "https://export.arxiv.org/api/query"
OAI_BASE: Final = "https://oaipmh.arxiv.org/oai"
OAI_PREFIX: Final = "arXivRaw"

_ATOM_NS: Final = "http://www.w3.org/2005/Atom"
_ARXIV_NS: Final = "http://arxiv.org/schemas/atom"
_SEARCH_NS: Final = "http://a9.com/-/spec/opensearch/1.1/"
_OAI_NS: Final = "http://www.openarchives.org/OAI/2.0/"
_RAW_NS: Final = "http://arxiv.org/OAI/arXivRaw/"


def _vsuf(ver: int | None) -> str:
    """``vN`` 钉版后缀；无钉版（``None``/0）→ 空串，``{id}{_vsuf(ver)}`` 直拼。"""
    return f"v{ver}" if ver else ""


def _text(parent: Element, tag: str) -> str:
    """取子元素文本并折叠空白（Atom summary/title 常带换行缩进）。"""
    el = parent.find(tag)
    if el is None or el.text is None:
        return ""
    return " ".join(el.text.split())


def _rfc822_to_iso(s: str) -> str:
    """OAI arXivRaw 版本日期（RFC822 GMT）→ ISO Z；解析不动原样返回。"""
    if not s:
        return ""
    try:
        dt = parsedate_to_datetime(s)
    except (TypeError, ValueError):
        return s
    if dt.tzinfo is None:
        return s
    return dt.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


@dataclass(frozen=True, slots=True)
class VersionInfo:
    """单版本记录（OAI arXivRaw ``<version>``；date 已转 ISO Z）。"""

    version: int
    date: str = ""
    size: str = ""


@dataclass(slots=True)
class PaperMeta:
    """论文元数据（Atom 钉版查询时 ``resolved_version`` 为钉版号而非论文真 latest）。"""

    arxiv_id: str
    resolved_version: int | None
    title: str = ""
    authors: tuple[str, ...] = ()
    abstract: str = ""
    primary_category: str = ""
    categories: tuple[str, ...] = ()
    published: str = ""
    updated: str = ""
    doi: str = ""
    journal_ref: str = ""
    comment: str = ""
    license: str = ""
    submitter: str = ""
    links: dict[str, str] = field(default_factory=dict)
    versions: tuple[VersionInfo, ...] = ()
    source: str = "atom"

    @property
    def latest_version(self) -> int | None:
        """已知最新版本号（OAI 版本史取 max；否则 = resolved_version）。"""
        if self.versions:
            return max(v.version for v in self.versions)
        return self.resolved_version

    def has_version(self, want: int) -> bool:
        """``want`` 版存在性：有真版本史查表，否则按连续 ``1..latest`` 判。"""
        if self.versions:
            return any(v.version == want for v in self.versions)
        latest = self.resolved_version
        return latest is not None and 1 <= want <= latest


def _get(fetcher: Fetcher, url: str) -> httpx.Response | None:
    """GET + 失败归一：park/预算/请求错误（含解码/重定向）/非 200 → None。"""
    try:
        resp = fetcher.get_url(url)
    except (ParkedError, BudgetExhaustedError, httpx.RequestError, OSError):
        return None
    return resp if resp.status_code == HTTPStatus.OK else None


def _atom_entry(entry: Element) -> PaperMeta | None:
    """将 Atom ``<entry>`` 解析为 ``PaperMeta``；错误或无效 entry 返回 ``None``。"""
    eid, ver = normalize_arxiv_id(_text(entry, f"{{{_ATOM_NS}}}id"))
    if not valid_id(eid):
        return None
    if _text(entry, f"{{{_ATOM_NS}}}title").lower() == "error":
        return None
    links: dict[str, str] = {}
    for link in entry.findall(f"{{{_ATOM_NS}}}link"):
        href = link.get("href", "")
        if not href:
            continue
        if link.get("rel") == "alternate":
            links.setdefault("abs", href)
        elif link.get("title"):
            links.setdefault(link.get("title", ""), href)
    cats = tuple(
        t for c in entry.findall(f"{{{_ATOM_NS}}}category") if (t := c.get("term", ""))
    )
    pri = entry.find(f"{{{_ARXIV_NS}}}primary_category")
    return PaperMeta(
        arxiv_id=eid,
        resolved_version=ver,
        title=_text(entry, f"{{{_ATOM_NS}}}title"),
        authors=tuple(
            t
            for a in entry.findall(f"{{{_ATOM_NS}}}author")
            if (t := _text(a, f"{{{_ATOM_NS}}}name"))
        ),
        abstract=_text(entry, f"{{{_ATOM_NS}}}summary"),
        primary_category="" if pri is None else pri.get("term", ""),
        categories=cats,
        published=_text(entry, f"{{{_ATOM_NS}}}published"),
        updated=_text(entry, f"{{{_ATOM_NS}}}updated"),
        doi=_text(entry, f"{{{_ARXIV_NS}}}doi"),
        journal_ref=_text(entry, f"{{{_ARXIV_NS}}}journal_ref"),
        comment=_text(entry, f"{{{_ARXIV_NS}}}comment"),
        links=links,
        source="atom",
    )


def _parse_atom_feed(body: bytes) -> list[PaperMeta]:
    """Atom feed → 全部有效 entry 的 PaperMeta 列表（文档序）。"""
    root = ElementTree.fromstring(body)
    return [
        m
        for entry in root.findall(f"{{{_ATOM_NS}}}entry")
        if (m := _atom_entry(entry)) is not None
    ]


def _parse_atom(body: bytes) -> PaperMeta | None:
    """Atom feed → PaperMeta；错误 entry / 无有效 entry → None（首个有效件）。"""
    metas = _parse_atom_feed(body)
    return metas[0] if metas else None


def _parse_oai(body: bytes, pin: int | None) -> PaperMeta | None:
    """将 OAI-PMH ``arXivRaw`` 响应解析为 ``PaperMeta``（错误或墓碑返回 ``None``）。"""
    root = ElementTree.fromstring(body)
    if root.find(f"{{{_OAI_NS}}}error") is not None:
        return None
    rec = root.find(
        f"{{{_OAI_NS}}}GetRecord/{{{_OAI_NS}}}record/"
        f"{{{_OAI_NS}}}metadata/{{{_RAW_NS}}}arXivRaw"
    )
    if rec is None:
        return None
    parsed: list[VersionInfo] = []
    for v in rec.findall(f"{{{_RAW_NS}}}version"):
        nv = v.get("version", "").removeprefix("v")
        # 忽略 v0/缺号，以免污染 has_version(0) 边界。
        if not nv.isdigit() or int(nv) < 1:
            continue
        parsed.append(
            VersionInfo(
                version=int(nv),
                date=_rfc822_to_iso(_text(v, f"{{{_RAW_NS}}}date")),
                size=_text(v, f"{{{_RAW_NS}}}size"),
            )
        )
    # 按版本号排序，避免 XML 文档序倒置 published/updated。
    versions = tuple(sorted(parsed, key=lambda v: v.version))
    cats = tuple(_text(rec, f"{{{_RAW_NS}}}categories").split())
    latest = max((v.version for v in versions), default=None)
    resolved = (
        pin if pin is not None and any(v.version == pin for v in versions) else latest
    )
    base = _text(rec, f"{{{_RAW_NS}}}id")
    suffix = _vsuf(resolved)
    return PaperMeta(
        arxiv_id=base,
        resolved_version=resolved,
        title=_text(rec, f"{{{_RAW_NS}}}title"),
        authors=tuple(
            a.strip()
            for a in _text(rec, f"{{{_RAW_NS}}}authors").split(" and ")
            if a.strip()
        ),
        abstract=_text(rec, f"{{{_RAW_NS}}}abstract"),
        primary_category=cats[0] if cats else "",
        categories=cats,
        published=versions[0].date if versions else "",
        updated=versions[-1].date if versions else "",
        doi=_text(rec, f"{{{_RAW_NS}}}doi"),
        journal_ref=_text(rec, f"{{{_RAW_NS}}}journal-ref"),
        comment=_text(rec, f"{{{_RAW_NS}}}comments"),
        license=_text(rec, f"{{{_RAW_NS}}}license"),
        submitter=_text(rec, f"{{{_RAW_NS}}}submitter"),
        links={
            "abs": f"https://arxiv.org/abs/{base}{suffix}",
            "pdf": f"https://arxiv.org/pdf/{base}{suffix}",
        },
        versions=versions,
        source="oai-raw",
    )


def _atom_meta(fetcher: Fetcher, base: str, pin: int | None) -> PaperMeta | None:
    """Atom ``id_list`` 单篇查询；钉版透传（``id_list=id vN`` → 该版 entry）。"""
    suffix = _vsuf(pin)
    resp = _get(fetcher, f"{ATOM_API}?id_list={base}{suffix}")
    if resp is None:
        return None
    try:
        return _parse_atom(resp.content)
    except (ElementTree.ParseError, DefusedXmlException):
        return None


def _oai_meta(fetcher: Fetcher, base: str, pin: int | None) -> PaperMeta | None:
    """OAI-PMH GetRecord 兜底（版本史 + license 的唯一机读源）。"""
    url = (
        f"{OAI_BASE}?verb=GetRecord&identifier=oai:arXiv.org:{base}"
        f"&metadataPrefix={OAI_PREFIX}"
    )
    resp = _get(fetcher, url)
    if resp is None:
        return None
    try:
        return _parse_oai(resp.content, pin)
    except (ElementTree.ParseError, DefusedXmlException, ValueError):
        return None


def fetch_metadata(arxiv_id: str, *, fetcher: Fetcher) -> PaperMeta | None:
    """查询元数据（Atom 主源，缺版本号或失败时续走 OAI-PMH 兜底）。"""
    base, pin = req_base_ver(arxiv_id)
    meta = _atom_meta(fetcher, base, pin)
    if meta is not None and meta.resolved_version is not None:
        return meta
    return _oai_meta(fetcher, base, pin) or meta


#: Atom ``id_list`` 的分批上界：一次至多 200 个 id，整条 URL 不过 8 KB。
ATOM_BATCH_MAX: Final = 200
ATOM_URL_MAX: Final = 8 * 1024


def _atom_id_list_url(ids: list[str]) -> str:
    """批量查询 URL——``max_results`` 须显式给批大小（默认 10 会截断）。"""
    return f"{ATOM_API}?id_list={','.join(ids)}&max_results={len(ids)}"


def fetch_metadata_batch(
    arxiv_ids: Iterable[str], *, fetcher: Fetcher
) -> dict[str, PaperMeta]:
    """Atom ``id_list`` 批量拉取 → ``{base_id: PaperMeta}``。

    钉版 ``id vN`` 透传（取该版的条目）；同一篇钉了多个版本时后写覆盖。非法 id 抛
    ``ValueError``。单批请求或解析失败时该批缺席，不抛；没有逐篇的 OAI 兜底，
    要版本史走单篇 ``fetch_metadata``。
    """
    wire: list[str] = []
    seen: set[str] = set()
    for raw in arxiv_ids:
        base, pin = req_base_ver(raw)
        w = f"{base}{_vsuf(pin)}"
        if w not in seen:
            seen.add(w)
            wire.append(w)
    batches: list[list[str]] = []
    batch: list[str] = []
    for w in wire:
        trial = [*batch, w]
        if batch and (
            len(trial) > ATOM_BATCH_MAX or len(_atom_id_list_url(trial)) > ATOM_URL_MAX
        ):
            batches.append(batch)
            batch = [w]
        else:
            batch = trial
    if batch:
        batches.append(batch)
    out: dict[str, PaperMeta] = {}
    for ids in batches:
        resp = _get(fetcher, _atom_id_list_url(ids))
        if resp is None:
            continue
        try:
            for meta in _parse_atom_feed(resp.content):
                out[meta.arxiv_id] = meta
        except (ElementTree.ParseError, DefusedXmlException):
            continue
    return out


def search_metadata(
    query: str, *, fetcher: Fetcher, limit: int = 50, newest: bool = True
) -> tuple[list[PaperMeta], int] | None:
    """Atom ``search_query`` 检索 → ``(命中条目, 命中总数)``；请求或解析失败返回 ``None``。

    ``newest`` 为真时按首次提交时间倒序，否则按相关度。只要总数时传
    ``limit=1``——``max_results=0`` 时 arXiv 固定回 500。
    """
    params = {"search_query": query, "max_results": str(max(1, limit))}
    if newest:
        params |= {"sortBy": "submittedDate", "sortOrder": "descending"}
    resp = _get(fetcher, f"{ATOM_API}?{urlencode(params)}")
    if resp is None:
        return None
    try:
        total = _text(
            ElementTree.fromstring(resp.content), f"{{{_SEARCH_NS}}}totalResults"
        )
        return _parse_atom_feed(resp.content), int(total)
    except (ElementTree.ParseError, DefusedXmlException, ValueError):
        return None


def resolve_version(
    arxiv_id: str, want: int | None = None, *, fetcher: Fetcher
) -> int | None:
    """解析最新版本或校验指定 ``want`` 版本是否存在。"""
    base, pin = req_base_ver(arxiv_id)
    want = want if want is not None else pin
    meta = fetch_metadata(base, fetcher=fetcher)
    latest = meta.latest_version if meta is not None else None
    if meta is None or latest is None:
        return None
    if want is None:
        return latest
    return want if meta.has_version(want) else None
