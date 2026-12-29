"""编一期今日刊时共用的材料，以及从中取名字、简介与原话的办法。

故事只由数得出来的事实拼成：引用次数、日期、作者的原话、精读里核对过的数字。
引文先带着大致的页码交出去，落稿前统一到原文 PDF 里核对。
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field, replace
from functools import reduce
from typing import TYPE_CHECKING, Final, Literal

from texlate.server.explore.citing import everything_about
from texlate.server.explore.excerpt import (
    mention,
    naming,
    nickname,
    short_title,
    tight,
)
from texlate.server.explore.lexicon import topics_in
from texlate.server.explore.notes import cited, conclusion, joined
from texlate.server.explore.text import tokens
from texlate.server.schemas.blocks import (
    CalloutBlock,
    Cite,
    PaperPick,
    PapersBlock,
    ProseBlock,
    iter_cites,
)
from texlate.server.schemas.explore import PaperCard

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator, Sequence

    from texlate.server.explore.candidates import Material
    from texlate.server.explore.citing import Said
    from texlate.server.explore.corpus import Corpus, LibraryPaper
    from texlate.server.explore.facts import Candidate
    from texlate.server.explore.notes import Note
    from texlate.server.explore.rank import Judge
    from texlate.server.explore.reasons import Explainer
    from texlate.server.explore.references import Reference
    from texlate.server.paper_insight import Finding
    from texlate.server.schemas.blocks import Block
    from texlate.server.schemas.explore import Theme

Format = Literal["cover", "thread", "versus", "gap", "number", "question", "primer"]

_CJK = re.compile(r"[一-鿿]")
_SENTENCES: Final = {
    "zh": re.compile(r"[^。！？]+[。！？]?"),
    "en": re.compile(r"\S.*?(?:[.!?](?=\s+[A-Z\"“])|$)", re.DOTALL),
}
#: 说自己做了什么的句子：提出了什么的优先，其次是发现了什么
_WHO: Final = {
    "zh": r"(?:我们|本文|本研究|该(?:方法|框架|研究|论文|工作)|研究(?:人员|者|团队)).{0,24}?",
    "en": r"\b(?:we|this (?:paper|work|study|report|article))\b.{0,50}?\b",
}
_DID: Final = {
    "zh": (
        re.compile(_WHO["zh"] + r"(?:提出|介绍|开发|设计|构建|推出|引入)"),
        re.compile(_WHO["zh"] + r"(?:发现|证明|展示|分析|研究了|表明)"),
    ),
    "en": (
        re.compile(
            _WHO["en"] + r"(?:propos|present|introduc|develop|design|releas|build)",
            re.IGNORECASE,
        ),
        re.compile(
            _WHO["en"] + r"(?:show|find|stud[iy]|describ|investigat|demonstrat|report"
            r"|argu|ask|analy|explor|evaluat|formali[sz]|establish|reveal|identif)",
            re.IGNORECASE,
        ),
    ),
}
#: 接着上文往下说的句子，和一开头就指着上文的句子，单独拿出来都读不懂
_CONTINUES = re.compile(
    r"^(?:此外|另外|因此|然而|不过|最后|同时|also|and|but|moreover|furthermore"
    r"|additionally|in addition|however|finally|thus|therefore|hence|then|second)",
    re.IGNORECASE,
)
_POINTS = re.compile(
    r"^(?:[这该其它此并而但也还则却]|我们[又还也]|上述|(?:this|these|those|such|it|they"
    r"|its|their)\b)",
    re.IGNORECASE,
)
#: 简介最多这么长，只取完整的句子
_BRIEF: Final = {"zh": 130, "en": 320}
#: 至少有这么多相同的词，才算在讲同一件事
_RELATED: Final = 3
#: 一句引用至少要这样能说明问题，见 ``citing.Said.weight``
_CLEAR: Final = -1.3
_CITES: Final = {
    "zh": ("引用了它", "正文{n}次提到它"),
    "en": ("Cites it", "Mentions it {n} times"),
}


@dataclass(slots=True)
class Draft:
    """一则等着入选的故事。

    ``leads`` 是它讲的论文，一期里每篇只当一次主角；``about`` 是它的身份，讲过的隔些天
    才再讲。``papers`` 是用到的全部论文，卡片上先画前面的；``teaser`` 是开篇预告它的
    半句话，动词开头。
    """

    format: Format
    title: str
    dek: str
    papers: list[str]
    blocks: list[Block]
    about: str
    teaser: str
    leads: list[str] = field(default_factory=list)
    #: 配它的一张原图；图目录要读源码，选中这则故事以后才去找
    figure_of: str = ""

    def __post_init__(self) -> None:
        """精读和译文里常有手打的空格，标题与说明里都不留。"""
        self.title, self.dek = tight(self.title), tight(self.dek)
        self.teaser = tight(self.teaser)


@dataclass(slots=True)
class Desk:
    """编辑台上摊开的材料。"""

    corpus: Corpus
    themes: Sequence[Theme]
    material: Material
    judge: Judge
    explainer: Explainer
    _called: dict[str, str] = field(default_factory=dict)

    @property
    def lang(self) -> Literal["zh", "en"]:
        """界面语言。"""
        return self.corpus.lang

    def card(self, key: str) -> PaperCard:
        """库内或库外一篇的名片。"""
        paper = self.corpus.papers.get(key)
        return paper.card if paper else self.material.cards[key.removeprefix("arxiv:")]

    def titled(self, ref: Reference) -> PaperCard:
        """一条参考文献的名片；没有收集到的只有标题。"""
        found = self.material.cards.get(ref.arxiv_id)
        return found or PaperCard(key=ref.key, title=ref.title)

    def called(self, key: str) -> str:
        """正文里怎么写它，用来在原话里找它；题目没写名字就看引用者怎么叫，没有时为空。"""
        if key not in self._called:
            self._called[key] = self._nickname(key)
        return self._called[key]

    def _nickname(self, key: str) -> str:
        name = nickname(self.card(key).title)
        if key in self.corpus.papers:
            return name
        each = self.judge.of(key.removeprefix("arxiv:"))
        used = Counter(
            said.called
            for teller in each.citing
            for said in everything_about(self.corpus, teller, each.ref)
            if said.called
        )
        # 参考文献里的题目常常丢了大小写，正文里的写法才是对的。
        same = [word for word in used if word.lower() == name.lower()]
        own = [word for word, _ in used.most_common() if not topics_in(word)]
        return next(iter((*same, *filter(None, [name]), *own)), "")

    def label(self, key: str) -> str:
        """给读者看的称呼，标题、表头与正文里都是这一个，也和界面上的出处标签一致。"""
        return short_title(self.card(key), self.lang)

    def name(self, key: str) -> str:
        """句子里提到它时的写法：方法名直接写，题目加书名号。"""
        return mention(self.card(key), self.lang)

    def entry(self, key: str, text: str) -> str:
        """列表里讲一篇论文的一行：名字在前，后面是说它的话。"""
        name, colon = self.name(key), "**：" if self.lang == "zh" else ":** "
        return f"**{name}{colon}{text}"

    def names(self, keys: Sequence[str]) -> str:
        """点名几篇，多了只点两篇，再说一共几篇。"""
        return naming([self.card(key) for key in keys], self.lang)

    def brief(self, key: str, limit: int = 0) -> str:
        """它讲了什么，一两句，用界面语言；手头没有这种语言的介绍时为空。"""
        return whole(self._about(key), self.lang, limit)

    def gist(self, key: str) -> str:
        """它做了什么，只一句；没有界面语言的介绍时用原文的。"""
        paper, card = self.corpus.papers.get(key), self.card(key)
        if self.lang == "zh" and paper and (told := conclusion(paper)):
            return whole(told[0], "zh", 1)
        return main_sentence(self._about(key) or card.summary or card.abstract)

    def _about(self, key: str) -> str:
        """手头最好的一段介绍，用界面语言；没有时为空。"""
        paper, card = self.corpus.papers.get(key), self.card(key)
        if self.lang == "zh":
            told = conclusion(paper) if paper else []
            texts = ("".join(f"{part.rstrip('。')}。" for part in told), card.summary)
        else:
            texts = (card.summary, paper.abstract_original if paper else card.abstract)
        ours = self.lang == "zh"
        return next((t for t in texts if t and bool(_CJK.search(t)) == ours), "")


def in_turn(*sources: Iterator[Draft]) -> Iterator[Draft]:
    """几种来源轮流各取一则，取完为止。"""
    while found := [draft for rows in sources if (draft := next(rows, None))]:
        yield from found


def lately(desk: Desk) -> list[LibraryPaper]:
    """有精读的库内论文，最近打开或入库的在前。"""
    read = [paper for paper in desk.corpus.papers.values() if conclusion(paper)]
    return sorted(read, key=lambda p: (-max(p.opened, p.added), p.key))


# ---------- 取哪一句 ----------


def split(text: str, stops: str) -> list[str]:
    """在这几种标点处断开，括号里的不断。"""
    parts, depth = [""], 0
    for ch in text:
        depth += (ch in "（(") - (ch in "）)")
        if ch in stops and depth <= 0:
            parts.append("")
        else:
            parts[-1] += ch
    return [part.strip() for part in parts if part.strip()]


def whole(text: str, lang: str, limit: int = 0) -> str:
    """开头几个完整的句子，合起来不超过限度；第一句就超了的只取第一句。"""
    limit = limit or _BRIEF[lang]
    out = ""
    for match in _SENTENCES[lang].finditer(" ".join(text.split())):
        if out and len(out) + len(match[0]) > limit:
            break
        out += ("" if lang == "zh" or not out else " ") + match[0].strip()
    if lang == "zh" and out and out[-1] not in "。！？":
        out += "。"
    return out


def main_sentence(text: str) -> str:
    """一段介绍里说做了什么的那一句：摘要开头常常只是背景。"""
    lang = "zh" if _CJK.search(text) else "en"
    said = [m[0].strip() for m in _SENTENCES[lang].finditer(" ".join(text.split()))]
    alone = [sentence for sentence in said if not _CONTINUES.match(sentence)]
    found = (x for pattern in _DID[lang] for x in alone if pattern.search(x))
    return next(found, next(iter(said), ""))


def closest(about: str, texts: Sequence[str]) -> str:
    """几段话里和 ``about`` 讲同一件事的一段：相同的词最多，又不能太少。"""
    words = set(tokens(about))
    shared = {text: len(words & set(tokens(text))) for text in texts}
    best = max(shared, key=lambda text: shared[text], default="")
    return best if shared.get(best, 0) >= _RELATED else ""


def telling(desk: Desk, teller: str, ref: str) -> list[Said]:
    """库内论文谈到一篇文献、说得清楚的几句，最能说明关系的在前。"""
    return [x for x in everything_about(desk.corpus, teller, ref) if x.weight >= _CLEAR]


def naming_it(desk: Desk, teller: str, each: Candidate) -> list[Said]:
    """其中点了那篇文献的名、离开上文也读得懂的几句。"""
    name = desk.called(each.card.key).lower()
    said = telling(desk, teller, each.ref) if name else []
    return [x for x in said if name in x.text.lower() and stands_alone(x.text)]


def stands_alone(sentence: str) -> bool:
    """一句话单独拿出来也读得懂。"""
    return not (_CONTINUES.match(sentence) or _POINTS.match(sentence))


# ---------- 出处 ----------


def cite_finding(paper: LibraryPaper, finding: Finding) -> Cite:
    """精读里一条论点的出处。"""
    evidence = finding.evidence
    return Cite(paper=paper.key, page=evidence.page, quote=evidence.quote)


def cite_said(key: str, said: Said | None) -> list[Cite]:
    """一句引用原话在原文里的出处，等着核对；原文里没有像样的一段时为空。"""
    if said is None or not said.trace:
        return []
    return [Cite(paper=key, page=said.page, quote=said.trace)]


def owned_by(key: str, blocks: Sequence[Block]) -> list[Block]:
    """精读里的几块照搬过来：出处省略了论文键的，补上是哪一篇。"""
    copies = [block.model_copy(deep=True) for block in blocks]
    for cite in iter_cites(copies):
        cite.paper = cite.paper or key
    return copies


# ---------- 内容块 ----------


def prose(text: str, cites: Sequence[Cite] = ()) -> ProseBlock:
    """一段正文，出处的角标接在末尾。"""
    return paragraph("", cited(text, cites))


def paragraph(lead: str, note: Note) -> ProseBlock:
    """一段正文，角标留在原来的位置；``lead`` 是单独占一行的小标题。"""
    text = f"### {lead}\n\n{note.text}" if lead else note.text
    return ProseBlock(type="prose", text=tight(text), cites=note.cites)


def listing(lead: str, rows: Iterable[Note]) -> ProseBlock:
    """小标题下每行一条，出处跟在各行里。"""
    items = [replace(row, text=f"- {row.text}") for row in rows]
    return paragraph(lead, reduce(lambda one, other: joined(one, other, "\n"), items))


def caveat(title: str, note: Note) -> Block:
    """一条保留意见：有出处的写成正文，好点开核对；没有的写成提示。"""
    if note.cites:
        return paragraph(title, note)
    return callout("warning", title, note.plain)


def callout(
    tone: Literal["insight", "warning", "question", "idea"], title: str, text: str
) -> CalloutBlock:
    """一条提示。"""
    return CalloutBlock(type="callout", tone=tone, title=tight(title), text=tight(text))


def picks(title: str, rows: Iterable[tuple[str, str]]) -> PapersBlock:
    """几篇论文，各带一句说明。"""
    items = [PaperPick(paper=key, reason=reason) for key, reason in rows]
    return PapersBlock(type="papers", title=title, items=items)


def citers(desk: Desk, title: str, each: Candidate, most: int) -> PapersBlock:
    """库里引用它的几篇，提到得多的在前。"""
    once, often = _CITES[desk.lang]
    rows = sorted(each.citing.items(), key=lambda row: (-row[1], row[0]))
    return picks(
        title,
        ((key, often.format(n=n) if n > 1 else once) for key, n in rows[:most]),
    )


__all__ = [
    "Desk",
    "Draft",
    "Format",
    "callout",
    "caveat",
    "cite_finding",
    "cite_said",
    "citers",
    "closest",
    "in_turn",
    "lately",
    "listing",
    "main_sentence",
    "naming_it",
    "owned_by",
    "paragraph",
    "picks",
    "prose",
    "split",
    "stands_alone",
    "telling",
    "whole",
]
