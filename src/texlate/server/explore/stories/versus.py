"""两种做法：放在一起看才看得出差别的两篇。

一种是库里谈同一个主题的两篇，要解决的、做法、测到的和短处逐项并排；另一种是一篇
在正文里明说自己和别人不同，那就引它的原话，并注明这是一方的说法。
"""

from __future__ import annotations

import re
from itertools import combinations
from typing import TYPE_CHECKING, Final

from texlate.server.explore.citing import everything_about
from texlate.server.explore.excerpt import short_title, spaced
from texlate.server.explore.lexicon import TOPICS
from texlate.server.explore.notes import conclusion, method_of, relations_of
from texlate.server.explore.questions import doubts_of
from texlate.server.explore.reasons import central
from texlate.server.explore.stories.desk import (
    Draft,
    cite_finding,
    cite_said,
    in_turn,
    prose,
    split,
)
from texlate.server.schemas.blocks import (
    QuoteBlock,
    TableBlock,
    TableCell,
    TableColumn,
    TableRow,
)

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.explore.citing import Said
    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.explore.facts import Candidate
    from texlate.server.explore.notes import Note
    from texlate.server.explore.stories.desk import Desk
    from texlate.server.schemas.blocks import Block

#: 库里的两篇至少接近到这个程度，见 ``Corpus.affinity``；至少有这么多篇相同的参考文献
_CLOSE: Final = 0.17
_SHARED: Final = 3
#: 表格一格里大约写到这么多字，只取完整的分句；少于这么几个字的说不清楚
_CELL: Final = 84
_FEW: Final = 24
_ROOTS: Final = 3
_TITLE: Final = 12
#: 精读写两篇关系时开头的词，和指代另一篇的说法
_OPPOSED: Final = "对立"
_IT = re.compile(r"对方|^它")

#: 正文里拿自己和别人比的说法
_AGAINST: Final = {
    "zh": re.compile(
        r"而(?:我们|本文|本方法)|(?:但|相反，|相比之下，)我们|不同于|与[^，。]{1,24}不同"
        r"|优于|超过(?:了)?|胜过|相比"
    ),
    "en": re.compile(
        r"\bunlike\b|in contrast|whereas|outperform|\binstead\b|compared (?:to|with)"
        r"|surpass|exceed|differs? from|(?:fewer|better|faster|lower|higher|smaller) than"
        r"|\b(?:while|but) (?:we|our)\b",
        re.IGNORECASE,
    ),
}
_OURS: Final = {
    "zh": re.compile(r"我们|本文|本方法|本研究|这一得分|这一结果"),
    "en": re.compile(r"\b(?:we|our|ours)\b", re.IGNORECASE),
}

_TEXT: Final = {
    "zh": {
        "both": "{topic}，两种做法",
        "one": "{topic}，两篇放在一起看",
        "study": "你库里的两篇都研究它",
        "mention": "你库里的两篇都谈到它",
        "own": "两篇都在你库里",
        "apart": "，有 {n} 篇相同的参考文献，却谁也没有引用谁。",
        "unlinked": "，谁也没有引用谁。",
        "opposed": "**精读怎么看它们的分歧** {text}（这句是模型归纳的，细节以原文为准。）",
        "linked": "，{later}引用了{earlier}。",
        "table": "逐项放在一起",
        "problem": "要解决的",
        "method": "做法",
        "claim": "结论",
        "found": "测到的",
        "doubt": "短处",
        "roots": "两篇都引用了{names}等 {n} 篇。",
        "contrast": "{one} 和 {other}，差在哪",
        "said": "{one}里有一句直接的比较，全文 {n} 次提到对方。",
        "said_once": "{one}里有一句直接的比较。",
        "side": "这是{one}一方的说法。{other}还不在你库里，它自己怎么说，要看原文。",
        "brief": "**{name}** {brief}",
        "teaser": "把{one}和{other}放在一起比一比",
    },
    "en": {
        "contrast": "{one} and {other}: what differs",
        "said": "{one} compares itself with {other}, and cites it {n} times.",
        "said_once": "{one} compares itself with {other}.",
        "side": "This is how {one} sees it. {other} is not in your library yet, so read"
        " it before you take sides.",
        "brief": "**{name}** {brief}",
        "teaser": "compare {one} with {other}",
    },
}


def versus(desk: Desk) -> Iterator[Draft]:
    """两种来源各自把最值得看的放在前面。"""
    yield from in_turn(_pairs(desk), _contrasts(desk))


# ---------- 库里的两篇 ----------


def _pairs(desk: Desk) -> Iterator[Draft]:
    """逐项并排要用精读，精读只有中文的。精读说过两篇相对立的，排在内容相近的前面。"""
    if desk.lang != "zh":
        return
    corpus, opposed = desk.corpus, _opposed(desk)
    read = sorted(key for key, paper in corpus.papers.items() if conclusion(paper))
    found = [
        (pair in opposed, corpus.affinity(*pair), pair)
        for pair in combinations(read, 2)
        if pair in opposed
        or (
            corpus.affinity(*pair) >= _CLOSE
            and len(corpus.coupling(*pair)[1]) >= _SHARED
        )
    ]
    for _, _, pair in sorted(found, key=lambda row: (not row[0], -row[1], row[2])):
        topic = _common(*(corpus.papers[key] for key in pair))
        if topic or pair in opposed:
            yield _side_by_side(desk, pair, topic, opposed.get(pair, ""))


def _opposed(desk: Desk) -> dict[tuple[str, str], str]:
    """精读里写着「对立」的两篇，和它说的理由；「对方」「本文」换成各自的名字。"""
    out: dict[tuple[str, str], str] = {}
    for key, paper in desk.corpus.papers.items():
        for pick in relations_of(paper):
            lead, _, reason = pick.reason.partition("：")
            if lead == _OPPOSED and reason and pick.paper in desk.corpus.papers:
                named = _IT.sub(desk.name(pick.paper), reason)
                named = named.replace("本文", desk.name(key))
                one, other = sorted((key, pick.paper))
                out.setdefault((one, other), named)
    return out


def _common(one: LibraryPaper, other: LibraryPaper) -> str:
    """两篇都谈到的主题：都着重谈的取较窄的一个，否则取其中一篇着重谈的。"""
    ours, theirs = central(one.topics), central(other.topics)

    def total(topic: str) -> tuple[float, str]:
        return one.topics[topic] + other.topics[topic], topic

    if both := ours & theirs:
        return min(both, key=total)
    either = (ours & other.topics.keys()) | (theirs & one.topics.keys())
    return max(either, key=total, default="")


def _side_by_side(desk: Desk, pair: tuple[str, str], topic: str, opposed: str) -> Draft:
    words, corpus, (one, other) = _TEXT["zh"], desk.corpus, pair
    papers = [corpus.papers[key] for key in pair]
    _, roots = corpus.coupling(one, other)
    links = corpus.citations_within()
    link = next((p for p in ((one, other), (other, one)) if p in links), None)
    if link:
        end = words["linked"].format(
            later=desk.name(link[0]), earlier=desk.name(link[1])
        )
    else:
        end = words["apart" if roots else "unlinked"].format(n=len(roots))
    alike = all(topic in central(paper.topics) for paper in papers)
    blocks: list[Block] = [_table(desk, papers)]
    if opposed:
        blocks.append(prose(words["opposed"].format(text=opposed)))
    if roots[_ROOTS:]:
        names = "".join(
            f"《{short_title(desk.titled(ref), 'zh', 22)}》" for ref in roots[:_ROOTS]
        )
        blocks.append(prose(words["roots"].format(names=names, n=len(roots))))
    if topic:
        title = words["both" if alike else "one"].format(topic=TOPICS[topic].name("zh"))
    else:
        title = words["contrast"].format(
            one=_short_name(desk, one), other=_short_name(desk, other)
        )
    return Draft(
        format="versus",
        title=title,
        dek=words["study" if alike else "mention" if topic else "own"] + end,
        papers=[one, other],
        blocks=blocks,
        about=f"versus {one} {other}",
        teaser=words["teaser"].format(one=desk.name(one), other=desk.name(other)),
        leads=[one, other],
    )


def _short_name(desk: Desk, key: str) -> str:
    """标题里的称呼：有名字用名字，没有就用短题目。"""
    return desk.called(key) or short_title(desk.card(key), desk.lang, _TITLE)


def _table(desk: Desk, papers: list[LibraryPaper]) -> TableBlock:
    """一行一项，两篇各一格；哪一项有一边说不出就不列。"""
    words = _TEXT["zh"]
    rows = []
    methods = [method_of(paper) for paper in papers]
    for label, cells in (
        (
            "problem",
            [_cell(p, m.problem) for p, m in zip(papers, methods, strict=True)],
        ),
        ("method", [_cell(p, m.how) for p, m in zip(papers, methods, strict=True)]),
        ("claim", [TableCell(text=_short(desk.brief(p.key))) for p in papers]),
        ("found", [_finding(p) for p in papers]),
        ("doubt", [_cell(p, next(iter(doubts_of(p)), None)) for p in papers]),
    ):
        if all(cell.text for cell in cells):
            rows.append(TableRow(label=words[label], cells=cells))
    return TableBlock(
        type="table",
        title=words["table"],
        columns=[
            TableColumn(label=short_title(p.card, "zh", _TITLE), paper=p.key)
            for p in papers
        ],
        rows=rows,
    )


def _finding(paper: LibraryPaper) -> TableCell:
    """精读的第一条论点里带数的那句。"""
    findings = paper.insight.findings if paper.insight else []
    if not findings:
        return TableCell()
    lead = findings[0]
    said = split(lead.claim, "。")
    measured = next((x for x in said if any(map(str.isdigit, x))), said[0])
    return TableCell(text=_short(measured), cite=cite_finding(paper, lead))


def _cell(paper: LibraryPaper, note: Note | None) -> TableCell:
    """精读里的一段放进一格；一格只放得下一处出处。"""
    if note is None:
        return TableCell()
    cite = note.cites[0].model_copy(deep=True) if note.cites else None
    if cite:
        cite.paper = cite.paper or paper.key
    return TableCell(text=_short(note.plain), cite=cite)


def _short(text: str) -> str:
    """开头几个完整的分句；只有寥寥几个字的，再长也带上下一句。"""
    end = 0
    for part in split(text, "；。"):
        stop = text.index(part, end) + len(part)
        if end > _FEW and stop > _CELL:
            break
        end = stop
    return spaced(f"{text[:end]}。") if text else ""


# ---------- 正文里的比较 ----------


def _contrasts(desk: Desk) -> Iterator[Draft]:
    found = [
        (said, teller, each)
        for aid, ref in desk.material.cited.items()
        for each in (desk.judge.of(aid),)
        for teller in each.citing
        if (said := _compares(desk, teller, each.card.key, ref))
    ]
    found.sort(key=lambda row: (-row[0].weight, row[1], row[2].card.key))
    for said, teller, each in found:
        yield _in_their_words(desk, teller, each, said)


def _compares(desk: Desk, teller: str, key: str, ref: str) -> Said | None:
    """拿自己和这篇文献直接比较的一句，两边都点了名。"""
    own, name = desk.called(teller), desk.called(key)
    if not name:
        return None
    for said in everything_about(desk.corpus, teller, ref):
        ours = _OURS[desk.lang].search(said.text) or (own and own in said.text)
        named = name.lower() in said.text.lower()
        if ours and named and said.trace and _AGAINST[desk.lang].search(said.text):
            return said
    return None


def _in_their_words(desk: Desk, teller: str, each: Candidate, said: Said) -> Draft:
    words, key = _TEXT[desk.lang], each.card.key
    one, other = desk.name(teller), desk.name(key)
    often = each.citing[teller]
    whole = said.original != said.trace
    quote = QuoteBlock(
        type="quote",
        text=said.original if whole else f"… {said.trace} …",
        translation=said.text if desk.lang == "zh" else "",
        cite=cite_said(teller, said)[0],
    )
    blocks: list[Block] = [quote]
    blocks += [
        prose(words["brief"].format(name=name, brief=brief))
        for name, brief in ((one, desk.brief(teller)), (other, desk.brief(key)))
        if brief
    ]
    blocks.append(prose(words["side"].format(one=one, other=other)))
    return Draft(
        format="versus",
        title=words["contrast"].format(
            one=_short_name(desk, teller), other=_short_name(desk, key)
        ),
        dek=words["said" if often > 1 else "said_once"].format(
            one=one, other=other, n=often
        ),
        papers=[teller, key],
        blocks=blocks,
        about=f"versus {teller} {key}",
        teaser=words["teaser"].format(one=one, other=other),
        leads=[teller, key],
    )


__all__ = ["versus"]
