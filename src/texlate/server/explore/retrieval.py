"""从论文库里找与问题有关的论文，再从每篇里挑该读的几页。

全部在本机完成。中文问题靠三座桥接到英文论文：词表里主题的中英说法、中文关键词与
精读，以及译本正文——每段译文都和原文存在一起。
"""

from __future__ import annotations

import math
import re
from collections import Counter, defaultdict
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import width
from texlate.server.explore.lexicon import topics_in
from texlate.server.explore.sections import outline
from texlate.server.explore.text import counts, tokens

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Mapping, Sequence

    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.sections import Kind, Outline
    from texlate.server.schemas.explore import PaperCard

    #: 论文键 → 译本原文；没有译本时为空
    type Body = Callable[[str], bytes]

#: 几份名次合成一份时的平滑量：越小，排在最前面的几篇优势越大
_SMOOTH: Final = 10
#: 正文里出现这么多次就算说得够多
_ENOUGH: Final = 3
#: 名字太短会撞上普通单词
_NAME: Final = 3
_NAME_WORDS: Final = 4
#: 读者把整个题目贴进来时，不拿它当称呼
_LONGEST_NAME: Final = 14
_SPACES: Final = re.compile(r" {3,}")
_BLANKS: Final = re.compile(r"\n\s*\n+")
#: 各部分的页在挑选时的分量；参考文献从不读
_WEIGHT: Final[dict[Kind, float]] = {
    "references": 0,
    "appendix": 0.6,
    "related": 0.7,
}


def widen(question: str) -> str:
    """补上问题里各主题的中英文说法。"""
    names = [
        name
        for topic in topics_in(question)
        for name in (topic.zh, topic.en, *topic.queries)
    ]
    return "; ".join((question, *dict.fromkeys(names)))


# ---------- 找论文 ----------


def find_papers(question: str, corpus: Corpus, body: Body) -> list[str]:
    """全库论文按与问题的关系排序；问题里点了名的在最前。"""
    wide = widen(question)
    order: dict[str, float] = defaultdict(float)
    for ranking in (
        corpus.space.nearest(corpus.space.embed([(wide, 1.0)]), len(corpus.papers)),
        _by_body(wide, corpus.papers, body),
    ):
        for place, key in enumerate(ranking):
            order[key] += 1 / (_SMOOTH + place)
    cards = {key: paper.card for key, paper in corpus.papers.items()}
    named = set(named_papers(question, cards))
    return sorted(corpus.papers, key=lambda k: (k not in named, -order[k], k))


def named_papers(question: str, cards: Mapping[str, PaperCard]) -> list[str]:
    """问题里点了名的论文：方法名、题目或 arXiv 编号。"""
    return [
        key
        for key, card in cards.items()
        if any(_mentions(question, name) for name in names_of(card))
    ]


def names_of(card: PaperCard) -> list[str]:
    """读者可能用来称呼一篇论文的几种写法。"""
    names = [card.title, card.title_zh, card.arxiv_id]
    for title in (card.title, card.title_zh):
        head, colon, _ = re.sub(r"\s*[:：]\s*", ":", title).partition(":")
        if colon and head.count(" ") < _NAME_WORDS:
            names.append(head)
    return [name for name in dict.fromkeys(names) if len(name) >= _NAME]


def called(question: str, card: PaperCard, proposed: str = "") -> str:
    """读者在问题里怎么叫这篇论文，写法以题目里的为准；没有点名时为空。

    ``proposed`` 是助手认为的叫法，确实出自这篇的题目、又在问题里出现才算数。
    """
    names = [name for name in names_of(card) if name != card.arxiv_id]
    for name in sorted({*names, proposed}, key=len):
        if name and width(name) <= _LONGEST_NAME and _mentions(question, name):
            for title in (card.title, card.title_zh):
                if found := _find(title, name):
                    return found
            if name.isupper() and name == _initials(card.title):
                return name
    return ""


def _initials(title: str) -> str:
    """题目冒号前各词的首字母，如 Elastic Threshold Attention 简称 ETA。"""
    head = title.partition(":")[0]
    return "".join(word[0].upper() for word in re.findall(r"[A-Za-z]+", head))


def _mentions(question: str, name: str) -> bool:
    return bool(_find(question, name))


def _find(text: str, name: str) -> str:
    """``name`` 在 ``text`` 里的写法；连字符与空格不同也算，英文前后须有词界。"""
    words = [re.escape(word) for word in re.split(r"[\s-]+", name) if word]
    pattern = rf"(?<![A-Za-z0-9]){r'[\s-]*'.join(words)}(?![A-Za-z0-9])"
    found = re.search(pattern, text, re.IGNORECASE)
    return found[0] if found else ""


def _by_body(wide: str, papers: Iterable[str], body: Body) -> list[str]:
    """译本正文提到这些词的论文，提到的词越少见越靠前。"""
    words = [word.encode() for word in dict.fromkeys(tokens(wide))]
    found: dict[str, dict[bytes, int]] = {}
    for key in papers:
        text = body(key).lower()
        found[key] = {word: n for word in words if (n := text.count(word))}
    spread = Counter(word for hits in found.values() for word in hits)
    rare = {word: math.log((1 + len(found)) / (1 + n)) for word, n in spread.items()}
    score = {
        key: sum(rare[word] * n / (n + _ENOUGH) for word, n in hits.items())
        for key, hits in found.items()
    }
    ranked = sorted(score, key=lambda key: (-score[key], key))
    return [key for key in ranked if score[key] > 0]


# ---------- 挑页 ----------


def compact(text: str) -> str:
    """压掉版式里的大段空白，表格各列仍隔开；核对引文不看空白，不受影响。"""
    return _BLANKS.sub("\n", _SPACES.sub("   ", text)).strip()


def choose_pages(
    pages: Mapping[int, str], wanted: Sequence[str], budget: int
) -> list[int]:
    """在 ``budget`` 字以内挑出该读的页。

    首页、方法、实验和局限各保证至少一页，其余按与 ``wanted`` 的关系补足。整篇正文
    放得下时全读；参考文献从不读。
    """
    plan = outline(pages)
    worth = _worth(pages, plan, wanted)
    size = {page: len(compact(text)) for page, text in pages.items()}
    body = [page for page in pages if worth[page] > 0]
    if sum(size[page] for page in body) <= budget:
        return body
    chosen: list[int] = []
    left = budget
    for page in dict.fromkeys(_priorities(plan, worth, pages)):
        if size[page] <= left:
            chosen.append(page)
            left -= size[page]
    return sorted(chosen or body[:1])


def _priorities(
    plan: Outline, worth: Mapping[int, float], pages: Mapping[int, str]
) -> list[int]:
    """先保证各部分都读到，再按价值排。"""

    def best(*kinds: Kind) -> list[int]:
        found = [page for page in plan.pages(*kinds) if worth[page] > 0]
        return sorted(found, key=lambda page: -worth[page])[:1]

    limits = [page for page in plan.pages("closing") if _LIMIT.search(pages[page])]
    ranked = sorted((p for p in pages if worth[p] > 0), key=lambda p: (-worth[p], p))
    return [
        min(pages),
        *best("results"),
        *best("method"),
        *(limits[:1] or best("closing")),
        *ranked,
    ]


_LIMIT: Final = re.compile(r"\blimitations?\b|\bfuture work\b", re.IGNORECASE)


def _worth(
    pages: Mapping[int, str], plan: Outline, wanted: Sequence[str]
) -> dict[int, float]:
    """每页的价值：与 ``wanted`` 的相关程度，按所在部分加权；有图表的略高。"""
    terms = counts((phrase, 1.0) for phrase in wanted)
    found = {page: Counter(tokens(text)) for page, text in pages.items()}
    spread = Counter(term for count in found.values() for term in count.keys() & terms)
    typical = sum(map(len, found.values())) / max(1, len(found))
    out: dict[int, float] = {}
    for page, count in found.items():
        long = 0.5 + 0.5 * len(count) / max(1.0, typical)
        score = sum(
            terms[term]
            * math.log(1 + len(pages) / spread[term])
            * count[term]
            / (count[term] + long)
            for term in count.keys() & terms
        )
        weight = max(_WEIGHT.get(kind, 1.0) for kind in plan.kinds[page])
        out[page] = weight * (1 + score) * (1.15 if plan.exhibits[page] else 1.0)
    return out


__all__ = [
    "called",
    "choose_pages",
    "compact",
    "find_papers",
    "named_papers",
    "names_of",
    "widen",
]
