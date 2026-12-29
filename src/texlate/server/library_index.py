"""从已发布的译稿构建双语目录，按共同主题和人工归组给出可解释的建议。"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from contextlib import suppress
from itertools import pairwise
from operator import itemgetter
from pathlib import Path
from typing import Any

from texlate.arxiv.fetch import normalize_arxiv_id
from texlate.core.texscan import mask_tex
from texlate.latex.flatten import resolve_input
from texlate.server._common import confine_task_path, published_input_root
from texlate.server.schemas.library import (
    LibraryPaper,
    LibrarySection,
    LibrarySuggestion,
)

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
    "推测解码": r"speculative decoding|推测解码",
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


def paper_key(row: dict[str, Any]) -> str:
    """同一 arXiv 论文的各译本共享用户的决定，上传文件按任务区分。"""
    aid = row.get("arxiv_id")
    return normalize_arxiv_id(aid)[0].lower() if aid else row["id"]


def _plain(text: str) -> str:
    """优先采用作者给的 PDF 书签文字，去除公式占位、格式与链接命令。"""
    text = re.sub(r"\\texorpdfstring\{(?:[^{}]|\{[^{}]*\})*\}\{([^{}]+)\}", r"\1", text)
    text = re.sub(
        r"\[\[[A-Z_0-9]+\]\]|\\(?:cite\w*|label|ref|href)\{[^{}]*\}", " ", text
    )
    text = re.sub(r"\\[a-zA-Z@]+\*?|[{}$~\\]", "", text)
    text = re.sub(r"\(\s*\)|（\s*）", "", text)
    return " ".join(text.split())


def _headings(base: Path, chunks: list[dict[str, Any]]) -> list[LibrarySection]:
    sources: dict[str, bytes] = {}
    headings = []
    for c in chunks:
        if c["kind"] != "section_title":
            continue
        name = c["src_file"]
        if name not in sources:
            path = confine_task_path(base, name)
            sources[name] = path.read_bytes() if path else b""
        start = c["byte_start"]
        match = _HEADING.search(sources[name][max(0, start - 256) : start])
        original = _plain(c["src_text"])
        title = _plain(c["translation"] or "") or original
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


def _locate(
    headings: list[LibrarySection],
    chunks: list[dict[str, Any]],
    positions: dict[str, Any],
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
        pos = positions.get(str(seq)) or {}
        if pos.get("o") or pos.get("t"):
            for h in pending:
                h.seq = seq
            pending.clear()

    # 多文件论文的切块顺序可能不同于阅读顺序。未定位的小节跟随其上一项。
    order = []
    last = (0, 0.0)
    for h in headings:
        pos = positions.get(str(h.seq)) or {}
        point = pos.get("o") or pos.get("t")
        if point:
            last = (point["page"], point.get("fraction", 0.0))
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


def _abstract_inputs(base: Path, dual: Path) -> set[str]:
    """多文件模板可能把摘要环境写在主文件中，正文全部由子文件提供。"""
    revision = json.loads(dual.with_name("revision.json").read_text(encoding="utf-8"))
    main = confine_task_path(base, revision["content"]["main"])
    if main is None:
        return set()
    text = mask_tex(main.read_text(encoding="utf-8"))
    files = set()
    for body in re.findall(
        r"\\begin\{abstract\}(.*?)\\end\{abstract\}", text, re.DOTALL
    ):
        for name in re.findall(r"\\input\s*\{([^{}]+)\}", body):
            path = resolve_input(name.strip(), str(main.parent), str(base))
            if path:
                files.add(Path(path).relative_to(base.resolve()).as_posix())
    return files


def _math_text(text: str, marks: dict[str, str]) -> str:
    """保留摘要中的倍率、误差等符号，不将复杂公式去掉命令后误读成数字。"""
    for tag, formula in marks.items():
        if tag.startswith("[[MATH_"):
            value = formula.strip("$").replace(r"\times", "×").replace(r"\pm", "±")
            if re.fullmatch(r"[\d.,+×±=% -]+", value):
                text = text.replace(tag, value)
    return text


def _abstract_text(
    base: Path, dual: Path | None, chunks: list[dict[str, Any]]
) -> tuple[str, str]:
    """仅在摘要由子文件提供或含数学符号时回读已发布的双语片段。"""
    rows = [c for c in chunks if c["kind"] == "abstract"]
    marks = {}
    if dual and (not rows or any("[[MATH_" in c["src_text"] for c in rows)):
        with suppress(OSError, ValueError, KeyError):
            inputs = set() if rows else _abstract_inputs(base, dual)
            if inputs or rows:
                dual_rows = json.loads(dual.read_text(encoding="utf-8"))["chunks"]
                marks = {c["seq"]: c["ph"] for c in dual_rows if c.get("ph")}
                if inputs:
                    rows = [
                        {
                            "src_text": c["en"],
                            "translation": c.get("zh"),
                            "seq": c.get("seq"),
                        }
                        for c in dual_rows
                        if c.get("kind") == "para" and c.get("src_file") in inputs
                    ]
    originals, translated = [], []
    for row in rows:
        ph = marks.get(row["seq"], {})
        originals.append(_math_text(row["src_text"], ph))
        translated.append(_math_text(row["translation"] or row["src_text"], ph))
    return _plain(" ".join(originals)), _plain(" ".join(translated))


def build_paper(
    root: Path, row: dict[str, Any], chunks: list[dict[str, Any]]
) -> LibraryPaper:
    """摘要和标题来自当前任务分块，定位只使用已发布的阅读器坐标。"""
    base = published_input_root(root, row) / "base"
    dual = confine_task_path(root, row["path"]) if row.get("path") else None
    original, abstract = _abstract_text(base, dual, chunks)
    headings = _headings(base, chunks)
    if row["kind"] != "arxiv_html":
        positions = {}
        if dual:
            with suppress(OSError, ValueError):
                positions = json.loads(
                    dual.with_name("seqpos.json").read_text(encoding="utf-8")
                ).get("seqpos", {})
        _locate(headings, chunks, positions)
    title = row["title"] or row["source_name"]
    keywords = []
    if row["published_rev"]:
        keywords = _keywords(title, f"{original}\n{abstract}", headings) or sorted(
            _phrases(title)
        )
    return LibraryPaper(
        group_id=None,
        abstract=abstract,
        abstract_original=original,
        sections=headings,
        keywords=keywords,
        summary="",
        enriched=False,
        suggestion=None,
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
