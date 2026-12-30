"""从已发布的译稿构建双语目录，按共同主题和人工归组给出可解释的建议。"""

from __future__ import annotations

import json
import logging
import re
from collections import Counter, defaultdict
from html import unescape
from itertools import pairwise
from operator import itemgetter
from typing import TYPE_CHECKING, Any

from texlate.arxiv.fetch import normalize_arxiv_id
from texlate.core.fs import UnreadableError, read_saved
from texlate.core.sandbox import find_tool, run_process
from texlate.server.common import confine_task_path, published_input_root
from texlate.server.reader.bibexport import clean_bib_text
from texlate.server.reading.abstract import read_abstract, read_heading
from texlate.server.reading.paper import open_paper, read_translations, spans_of
from texlate.server.schemas.library import (
    LibraryPaper,
    LibrarySection,
    LibrarySuggestion,
)

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping
    from pathlib import Path

    from texlate.server.reading.naming import Lang
    from texlate.server.reading.paper import Paper

log = logging.getLogger(__name__)

_HEADING = re.compile(
    rb"\\(chapter|section|subsection|subsubsection|paragraph|subparagraph)\*?\s*(?:\[[^\]]*\])?\s*\{\s*$"
)
_LEVEL = {
    b"chapter": 1,
    b"section": 1,
    b"subsection": 2,
    b"subsubsection": 3,
    b"paragraph": 4,
    b"subparagraph": 5,
}
# 中英文术语可共用一个主题。其余主题直接取自标题、原文的重复短语及用户按需生成的关键词。
_TOPICS = {
    "强化学习": r"reinforcement learning|\bRL\b|强化学习",
    "智能体": r"\bagent(?:s|ic)?\b|智能体",
    "后训练": r"post[- ]training|后训练",
    "混合专家": r"mixture[- ]of[- ]experts|\bMoE\b|混合专家",
    "推测解码": r"speculative decoding|推测解码|投机解码",
    "视觉语言模型": r"vision[- ]language|\bVLMs?\b|视觉语言模型",
    "多模态": r"multi[- ]?modal|多模态",
    "扩散模型": r"diffusion models?|扩散模型",
    "检索增强生成": r"retrieval[- ]augmented generation|\bRAG\b|检索增强生成",
    "模型量化": r"quantization|量化训练|模型量化",
    "图神经网络": r"graph neural networks?|图神经网络",
}
_STOP_WORDS = """a an and are as at be by can do for from how in into is it its of on or our that the their
    this to use used uses using we what when where which with without new learning deep training based via
    model models results analysis method methods report technical paper approach study studies towards data
    efficient large language evaluation system systems task tasks performance introduction discussion
    conclusions related work design overview show present more state art experiments arxiv pdf zip tex tar
    gz propose proposed novel across through than both outperforms under has have had these also such
    improves framework frameworks challenges advances achieving improved references
    reinforcement agent agents agentic rl moe vlm vlms rag multimodal diffusion quantization"""
_STOP = frozenset(_STOP_WORDS.split())
_WORDS = re.compile(r"(?<![A-Za-z0-9_-])[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*")
# 题名译块里的占位符与自定义命令，例如 [[CMD_1]] 和 \modelname
_HOLE = re.compile(r"\[\[[A-Z_0-9]+\]\]|\\[A-Za-z@]+\*?(?:\{\})?")
_FIXED_SHARE = 0.4
_PDF_LINE = re.compile(
    r'<line [^>]*yMin="([\d.]+)"[^>]*yMax="([\d.]+)">(.*?)</line>', re.DOTALL
)


def paper_key(row: dict[str, Any]) -> str:
    """同一 arXiv 论文的各译本共享用户的决定，上传文件按任务区分。"""
    aid = row.get("arxiv_id")
    return normalize_arxiv_id(aid)[0].lower() if aid else row["id"]


def _tidy(text: str) -> str:
    """TeX 的 ``…'' 换成成对的引号，去掉换行在中文之间留下的空格。"""
    text = re.sub(r"``(.+?)''", r"“\1”", " ".join(text.split()))
    return re.sub(r"(?<=[一-鿿：，。；、！？）]) (?=[一-鿿（])", "", text)


def _plain(text: str) -> str:
    """优先采用作者给的 PDF 书签文字，去除公式占位、格式与链接命令。"""
    text = re.sub(r"\\texorpdfstring\{(?:[^{}]|\{[^{}]*\})*\}\{([^{}]+)\}", r"\1", text)
    text = re.sub(
        r"\[\[[A-Z_0-9]+\]\]|\\(?:cite\w*|label|ref|href)\{[^{}]*\}", " ", text
    )
    text = re.sub(r"\\[a-zA-Z@]+\*?|[{}$~\\]", "", text)
    text = re.sub(r"\(\s*\)|（\s*）", "", text)
    return _tidy(text)


def title_key(title: str) -> str:
    """忽略大小写、标点与 LaTeX 花括号的标题键。"""
    return "title:" + re.sub(r"[^a-z0-9一-鿿]+", "", title.lower())


def _plain_title(text: str) -> str:
    """去掉标题里的换行命令与转义。"""
    text = re.sub(r"\\\\(\[[^\]]*\])?", " ", text)
    return _tidy(clean_bib_text(re.sub(r"\\([&%#$_])", r"\1", text)))


def _letters(text: str) -> str:
    """只留字母与数字，用来比较排版不同的同一句话。"""
    return re.sub(r"[\W_]+", "", text).lower()


def _filled_title(en: str, zh: str, title: str) -> str:
    """原文与题名一致时取它的译文。自定义命令和公式留下的空位用题名里对应的文字填上。

    每个空位取能对上的最短一段，取定了不再回头试：几条命令挨在一起时，来回试的次数
    成倍增加，一篇就能让整个论文库打不开。
    """
    fixed = [_letters(part) for part in _HOLE.split(en)]
    wanted = _letters(title)
    # 空位能对上任何文字，固定的部分太少时不足以认定是题名
    if max(fixed, key=len) not in wanted or not (
        _FIXED_SHARE * len(wanted) <= len("".join(fixed)) <= len(wanted)
    ):
        return ""
    between = r"[\W_]*"
    first, *rest = (between.join(part) for part in fixed)
    gaps = [f"{between}(.*?){between}{part}" for part in rest]
    gaps[:-1] = [f"(?>{gap})" for gap in gaps[:-1]]
    pattern = "".join([between, first, *gaps, between])
    match = re.fullmatch(pattern, title, re.IGNORECASE)
    if not match:
        return ""
    words = dict(zip(_HOLE.findall(en), match.groups(), strict=True))
    return _plain_title(_HOLE.sub(lambda hole: words.get(hole[0], ""), zh))


def _title_zh(rows: Iterable[Mapping[str, Any]], title: str) -> str:
    """译本里与原标题一致的译块即中文标题。它常在正文之后才被切到，因此逐块查找。"""
    found = (_filled_title(r.get("en") or "", r.get("zh") or "", title) for r in rows)
    return next(filter(None, found), "")


def _headings(
    base: Path,
    chunks: list[dict[str, Any]],
    paper: Paper | None,
    rows: Mapping[int, Mapping[str, Any]],
) -> list[LibrarySection]:
    def said(chunk: dict[str, Any], lang: Lang) -> str:
        tex = chunk["src_text"] if lang == "en" else chunk["translation"] or ""
        if paper is None:
            return _plain(tex)
        return read_heading(paper, rows.get(chunk["seq"], {}), lang, tex)

    sources: dict[str, bytes] = {}
    headings = []
    for c in chunks:
        if c["kind"] != "section_title":
            continue
        name = c["src_file"]
        if name not in sources:
            # 源文件仅用于辨认层级，没有时仍可用数据库中的标题。
            path = confine_task_path(base, name)
            sources[name] = (read_saved(path, "论文源文件") if path else None) or b""
        start = c["byte_start"]
        match = _HEADING.search(sources[name][max(0, start - 256) : start])
        original = said(c, "en")
        title = said(c, "zh") or original
        if title:
            headings.append(
                LibrarySection(
                    title=title,
                    original=original,
                    level=_LEVEL[match[1]] if match else 1,
                    seq=c["seq"],
                )
            )
    return headings


def _positions(dual: Path) -> dict[str, tuple[int, float]]:
    """定位是可再生成的阅读器缓存，缺失或损坏时仅停用本篇的目录跳转。"""
    text = read_saved(dual.with_name("seqpos.json"), "章节位置") or b""
    try:
        cached = json.loads(text)
        return {
            seq: (int(point["page"]), float(point.get("fraction", 0)))
            for seq, entry in cached["seqpos"].items()
            if (point := entry.get("o") or entry.get("t"))
        }
    except (ValueError, KeyError, TypeError, AttributeError):
        return {}


def _locate(
    headings: list[LibrarySection],
    chunks: list[dict[str, Any]],
    positions: dict[str, tuple[int, float]],
) -> None:
    """父节可指向首个子节正文，禁止跨越同级标题或源文件。"""
    pending: list[LibrarySection] = []
    by_seq = {h.seq: h for h in headings}
    source = None
    for chunk in chunks:
        seq = chunk["seq"]
        if chunk["src_file"] != source:
            pending.clear()
            source = chunk["src_file"]
        if h := by_seq.get(seq):
            while pending and pending[-1].level >= h.level:
                pending.pop()
            h.seq = None
            pending.append(h)
        if str(seq) in positions:
            for h in pending:
                h.seq = seq
            pending.clear()

    # 多文件论文的切块顺序可能不同于阅读顺序。未定位的小节跟随其上一项。
    order = []
    last = (0, 0.0)
    for h in headings:
        last = positions.get(str(h.seq), last)
        order.append((last, h))
    headings[:] = [h for _, h in sorted(order, key=itemgetter(0))]


def _keywords(title: str, abstract: str, sections: list[LibrarySection]) -> list[str]:
    """先取明确的主题，再保留题名中的术语和摘要、章节内反复出现的专名。"""
    headings = "\n".join(f"{h.original} {h.title}" for h in sections)
    terms: dict[str, str] = {}
    for text in (title, abstract, headings):
        terms.update(
            {
                name: name
                for name, pattern in _TOPICS.items()
                if re.search(pattern, text, re.IGNORECASE)
            }
        )
    for term in _WORDS.findall(title):
        if term.lower() not in _STOP:
            terms.setdefault(term.lower(), term)
    words = _WORDS.findall(f"{abstract}\n{headings}")
    for word, n in Counter(words).most_common():
        if n > 1 and word.lower() not in _STOP and ("-" in word or word.isupper()):
            terms.setdefault(word.lower(), word)
    return list(terms.values())[:8]


def _summary(
    paper: Paper | None,
    rows: Mapping[int, Mapping[str, Any]],
    chunks: list[dict[str, Any]],
) -> tuple[str, str]:
    """双语摘要。没有 LaTeX 源码可查时，取标成摘要的译块，公式与命令略去。"""
    found = read_abstract(paper, rows) if paper else ("", "")
    if found[0]:
        return found[0], found[1] or found[0]
    marked = [c for c in chunks if c["kind"] == "abstract"]
    return (
        _plain(" ".join(c["src_text"] for c in marked)),
        _plain(" ".join(c["translation"] or c["src_text"] for c in marked)),
    )


def _pdf_paragraph(text: str) -> str:
    """合并行末断词，同时保留 Cost-Accuracy 这样的连字符。"""
    text = re.sub(r"(?<=[a-z])-\n[ \t]*(?=[a-z])", "", text)
    return " ".join(re.sub(r"-\n[ \t]*", "-", text).split())


def _pdf_abstract(front: str) -> str:
    """只取首页带明确边界的摘要。ACM 单栏版式以大写署名和 CCS Concepts 界定。"""
    labeled = re.search(
        r"(?im)^[ \t]*abstract[ \t]*[.:—–-]?[ \t]*\n([\s\S]+?)"
        r"\n[ \t]*(?:\n|keywords:|ccs concepts:|1\.?[ \t]+introduction\b)",
        front,
    )
    if labeled:
        return _pdf_paragraph(labeled[1])
    before, marker, _ = front.partition("CCS Concepts:")
    if not marker:
        return ""
    lines = before.splitlines()
    start = 0
    for i, line in enumerate(lines):
        name, comma, _ = line.partition(",")
        if comma and name.isupper():
            start = i + 1
        elif start and line.strip():
            break
    return _pdf_paragraph("\n".join(lines[start:])) if start else ""


def _front_lines(pdf: Path) -> list[tuple[float, float, str]]:
    """首页每一行的上下边界与文字。"""
    tool = find_tool("pdftotext")
    if not tool or not pdf.is_file():
        return []
    rc, page, _, timeout = run_process(
        [tool, "-bbox-layout", "-enc", "UTF-8", "-l", "1", str(pdf), "-"],
        cwd=pdf.parent,
        env={},
        timeout=8.0,
        merge_stderr=False,
    )
    if timeout or rc != 0:
        return []
    return [
        (
            float(line[1]),
            float(line[2]),
            unescape(" ".join(re.findall(r"<word[^>]*>(.*?)</word>", line[3]))),
        )
        for line in _PDF_LINE.finditer(page)
    ]


def _pdf_title_zh(folder: Path, title: str) -> str:
    """上传的 PDF 译后版式不变：题名在原文首页的什么位置，译文就在同一位置。"""
    lines = _front_lines(folder / "en.pdf")
    wanted = _letters(title)
    spans = (
        lines[i:j]
        for i in range(len(lines))
        for j in range(i + 1, min(i + 5, len(lines) + 1))
    )
    run = next(
        (s for s in spans if _letters("".join(t for *_, t in s)) == wanted), None
    )
    if not run or not wanted:
        return ""
    top, bottom = run[0][0], run[-1][1]
    text = " ".join(
        line
        for y0, y1, line in _front_lines(folder / "zh.pdf")
        if top <= (y0 + y1) / 2 <= bottom
    )
    return _plain_title(text) if re.search(r"[一-鿿]", text) else ""


def _pdf_index(pdf: Path) -> tuple[str, list[LibrarySection], list[str]]:
    """BabelDOC 的双语块为空。每个已发布修订只扫描原文前 32 页，不推测译块位置。"""
    tool = find_tool("pdftotext")
    if not tool or not pdf.is_file():
        return "", [], []
    rc, text, _, timeout = run_process(
        [tool, "-layout", "-enc", "UTF-8", "-l", "32", str(pdf), "-"],
        cwd=pdf.parent,
        env={},
        timeout=8.0,
        merge_stderr=False,
    )
    if timeout or rc != 0:
        return "", [], []
    front = text.partition("\f")[0]
    keywords = []
    if tags := re.search(
        r"Additional Key Words and Phrases:\s*(.+?)\nACM Reference Format:",
        front,
        re.DOTALL,
    ):
        raw = _pdf_paragraph(tags[1]).rstrip(".")
        keywords = [word.strip() for word in raw.split(";") if word.strip()]
    headings = []
    for number, name in re.findall(
        r"(?m)^[ \t]{0,6}([1-9]\d?(?:\.\d+){0,2})\.?[ \t]{2,}([A-Z][A-Za-z][^\n]{0,105})$",
        text.replace("\f", "\n"),
    ):
        title = f"{number} {name.strip()}"
        headings.append(
            LibrarySection(
                title=title, original=title, level=number.count(".") + 1, seq=None
            )
        )
    return _pdf_abstract(front), headings, keywords


def _contents(
    root: Path,
    row: dict[str, Any],
    chunks: list[dict[str, Any]],
    rows: Mapping[int, Mapping[str, Any]],
) -> tuple[tuple[str, str], list[LibrarySection]]:
    """双语摘要与目录。源码读不懂时只看译块，一篇出错不影响别的论文。"""
    base = published_input_root(root, row) / "base"
    try:
        if paper := open_paper(root, row, spans_of(chunks)):
            with paper.limit():
                summary = _summary(paper, rows, chunks)
                return summary, _headings(base, chunks, paper, rows)
    except UnreadableError:
        raise
    except Exception:
        log.warning("library: cannot read the source of %s", row["id"], exc_info=True)
    return _summary(None, rows, chunks), _headings(base, chunks, None, rows)


def build_paper(
    root: Path, row: dict[str, Any], chunks: list[dict[str, Any]]
) -> LibraryPaper:
    """索引当前修订的分块或上传的原文 PDF，定位只使用已发布的阅读器坐标。

    译文或源文件一时读不出来抛 ``UnreadableError``，不拿缺了一半的内容顶替。
    """
    dual = confine_task_path(root, row["path"]) if row.get("path") else None
    keywords = []
    title = row["title"] or row["source_name"]
    if row["kind"] == "upload_pdf" and dual:
        original, headings, keywords = _pdf_index(dual.with_name("en.pdf"))
        abstract = original
        title_zh = _pdf_title_zh(dual.parent, title)
    else:
        rows = read_translations(dual)
        (original, abstract), headings = _contents(root, row, chunks, rows)
        title_zh = _title_zh(rows.values(), title)
    if row["kind"] not in {"arxiv_html", "upload_pdf"}:
        _locate(headings, chunks, _positions(dual) if dual else {})
    if row["published_rev"] and not keywords:
        keywords = _keywords(title, f"{original}\n{abstract}", headings) or sorted(
            _phrases(title)
        )
    return LibraryPaper(
        title_zh=title_zh,
        abstract=abstract,
        abstract_original=original,
        sections=headings,
        keywords=keywords,
    )


# 共同短语从用户自己的论文中提取，不要求提前知道研究方向。
_CN_SPLIT = re.compile(
    r"[^\u4e00-\u9fff]+|基于|用于|针对|提出|通过|本文|一种|研究|方法|分析|采用|实现|[的与及和在对将了是中]"
)
_MIN_CN = 4
_MAX_CN = 12


def _phrases(text: str) -> set[str]:
    cn = {term for term in _CN_SPLIT.split(text) if _MIN_CN <= len(term) <= _MAX_CN}
    en = set()
    for line in re.split(r"[^a-zA-Z0-9 -]", text.lower()):
        tokens = line.split()
        for left, right in pairwise(tokens):
            if (
                left not in _STOP
                and right not in _STOP
                and left.isalpha()
                and right.isalpha()
            ):
                en.add(f"{left} {right}")
    return cn | en


def _shared_phrases(
    papers: dict[str, LibraryPaper], keys: dict[str, str], titles: dict[str, str]
) -> None:
    """只取不同论文重复出现的短语，题名同时出现者优先。"""
    seen: dict[str, set[str]] = defaultdict(set)
    phrases = {}
    salient = set()
    for tid, p in papers.items():
        if not p.keywords and not p.abstract_original and not p.sections:
            continue
        title_terms = _phrases(titles[tid])
        salient.update(title_terms)
        salient.update(w.casefold() for w in p.keywords)
        found = title_terms | _phrases(p.abstract_original + "\n" + p.abstract)
        phrases[tid] = (title_terms, found)
        for term in found:
            seen[term].add(keys[tid])
    for tid, (title_terms, found) in phrases.items():
        matches = sorted(
            (
                t
                for t in found
                if len(seen[t]) > 1 and t in salient and t not in _TOPICS
            ),
            key=lambda t: (t not in title_terms, len(seen[t]), -len(t), t),
        )
        paper = papers[tid]
        paper.keywords = list(dict.fromkeys([*matches[:3], *paper.keywords]))


_BROAD = {
    "强化学习",
    "智能体",
    "后训练",
    "多模态",
    "模型量化",
    "LLM",
    "LLMs",
    "AI",
}


def _specific(common: list[str]) -> bool:
    """同一篇论文应有多个主题重叠，或共同使用了明确的专业短语。"""
    word = common[0]
    return len(common) > 1 or (
        word not in _BROAD
        and not (word.isascii() and word.isalpha() and not word.isupper())
    )


def _recommend(
    key: str,
    terms: list[str],
    by_term: dict[str, set[str]],
    choices: dict[str, str | None],
    groups: dict[str, str],
) -> LibrarySuggestion | None:
    matches: dict[str, list[str]] = defaultdict(list)
    for word in terms:
        for other in by_term[word.casefold()] - {key}:
            matches[other].append(word)
    related: dict[str, Counter[str]] = defaultdict(Counter)
    shared: Counter[str] = Counter()
    for other, common in matches.items():
        if not _specific(common):
            continue
        shared.update(common)
        if gid := choices.get(other):
            related[gid].update(common)
    if related:
        gid = max(
            related, key=lambda g: (len(related[g]), related[g].total(), groups[g])
        )
        words = "、".join(w for w, _ in related[gid].most_common(3))
        return LibrarySuggestion(
            name=groups[gid],
            group_id=gid,
            reason=f"与已归入该组的论文共有主题「{words}」",
        )
    if not shared:
        return None
    name = next(
        (term for term in terms if term in shared and _specific([term])),
        next(term for term in terms if term in shared),
    )
    gid = next((g for g, n in groups.items() if n.casefold() == name.casefold()), None)
    return LibrarySuggestion(
        name=name,
        group_id=gid,
        reason=f"{len(by_term[name.casefold()])} 篇论文涉及「{name}」",
    )


def suggest(
    papers: dict[str, LibraryPaper],
    keys: dict[str, str],
    groups: dict[str, str],
    choices: dict[str, str | None],
    titles: dict[str, str],
) -> None:
    """按论文合并各译本的证据，优先沿用人工归类。"""
    if len(set(keys.values())) > 1:
        _shared_phrases(papers, keys, titles)
    by_term: dict[str, set[str]] = defaultdict(set)
    for tid, paper in papers.items():
        if keys[tid] in choices and choices[keys[tid]] is None:
            continue
        for word in paper.keywords:
            by_term[word.casefold()].add(keys[tid])
    for tid, paper in papers.items():
        key = keys[tid]
        paper.group_id = choices.get(key)
        if key not in choices:
            # 章节里的旁支话题可用于检索，但不应单独决定整篇论文的归属。
            evidence = "\n".join(
                (titles[tid], paper.abstract_original, paper.abstract, paper.summary)
            )
            terms = [
                w
                for w in paper.keywords
                if w not in _TOPICS or re.search(_TOPICS[w], evidence, re.IGNORECASE)
            ]
            paper.suggestion = _recommend(key, terms, by_term, choices, groups)
