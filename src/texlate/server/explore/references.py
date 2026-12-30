r"""论文的参考文献：每条的标题、编号与年份，以及正文提到它几次。"""

from __future__ import annotations

import json
import re
from collections import Counter
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING

from texlate.arxiv.fetch import normalize_arxiv_id
from texlate.core.fs import read_saved
from texlate.server.library_index import title_key
from texlate.server.reader.bibexport import clean_bib_text, extract_ids, load_src_index

if TYPE_CHECKING:
    from collections.abc import Mapping
    from pathlib import Path

_FIELD = r"(?im)^\s*,?\s*{name}\s*=\s*"
_YEAR = re.compile(r"\b(19[89]\d|20[0-4]\d)\b")
_MIN_TITLE = 12
#: 期刊、会议名常被写进 title 字段，或被当作条目标题解析出来
_NOT_TITLE = re.compile(
    r"^(advances in neural|proceedings|international conference|conference on"
    r"|transactions|journal of|arxiv|https?:|doi\b|url\b)",
    re.IGNORECASE,
)
#: 排版条目常把网址、卷号、会议名或年份接在标题后面
_TAIL = re.compile(r"[\s.,]*(?:https?://|volume abs/|arxiv:\s?\d).*$", re.IGNORECASE)
_VENUE = re.compile(r"(?:(?<=[?!])\s+In\s+[A-Z].*|,\s*(?:19|20)\d\d)$")
#: BibTeX 会把标题改成小写，这些缩写要改回来
_ACRONYMS: dict[str, str] = {
    word.lower(): word
    for word in (
        *("AI", "API", "APIs", "BERT", "ChatGPT", "CoT", "CPU", "DPO", "GPT", "GPU"),
        *("GPUs", "GRPO", "GUI", "KL", "KV", "LLM", "LLMs", "LoRA", "LSH", "MLLM"),
        *("MLLMs", "MoE", "NLP", "PPO", "QA", "RAG", "RL", "RLHF", "SFT", "SQL"),
        *("ViT", "VLA", "VLM", "VLMs", "VQA", "2D", "3D"),
    )
}
_LOWERED = re.compile(rf"\b(?:{'|'.join(_ACRONYMS)})\b", re.IGNORECASE)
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
    title = _VENUE.sub("", title)
    title = _LOWERED.sub(lambda word: _ACRONYMS[word[0].lower()], title)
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


def printed_title(text: str) -> str:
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
    r"""译本正文里各 ``\cite`` 键出现的次数，键名一律小写；没有译本时为空。

    一时读不出来照常报错：结果会长期存下，不能把它当成一次也没提到。
    """
    count: Counter[str] = Counter()
    text = read_saved(dual, "译文") if dual else None
    try:
        chunks = json.loads(text)["chunks"] if text else []
    except (ValueError, KeyError, TypeError):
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
        keep(key, _reference(printed_title(text), text, text, text[:80]))
    counted = [
        replace(ref, mentions=sum(mentions.get(k.lower(), 0) for k in ref.cite_keys))
        for ref in out.values()
        if mentions
    ]
    return tuple(ref for ref in counted if ref.mentions) or tuple(out.values())
