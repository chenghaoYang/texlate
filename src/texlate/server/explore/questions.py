"""从精读的推断里提出值得追的问题，连同怎样分辨、看到什么结果说明什么。

推断都是精读时由模型写下的，不是论文的结论；这里只把它换成问句、拆成几步，不补充内容。
句式对不上的推断不改写，宁可没有问题，也不造一个原文没有的。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import short_title, spaced, width
from texlate.server.paper_insight import plain
from texlate.server.schemas.blocks import ProseBlock

if TYPE_CHECKING:
    from collections.abc import Iterator, Sequence

    from texlate.server.explore.corpus import LibraryPaper
    from texlate.server.schemas.blocks import Cite

_INFERRED: Final = "推断"
_ADMITTED: Final = "作者承认"
_LEAD = re.compile(rf"^({_INFERRED}|{_ADMITTED})\s*[：:]?\s*")
#: 问句的宽度，以汉字计
_LONGEST: Final = 42
#: 方法名不超过这么宽，放在问句开头才不挤
_NAME: Final = 9
_CLAIM: Final = r"[^。；：]"
_ORIGIN: Final = r"(?P<verb>来自|源于|在于)"
#: 「甲可能主要来自乙，而非丙」
_EITHER = re.compile(
    rf"^(?P<what>{_CLAIM}{{2,30}}?)可能(?:主要|更多|多半|很大程度上)?{_ORIGIN}"
    rf"(?P<one>{_CLAIM}{{2,40}}?)，(?:而非|而不是|未必(?:来自|源于|在于))"
    r"(?P<other>[^。；：，（]{2,40})"
)
_UNSETTLED: Final = r"(?:仍|还|尚)(?:未知|待验证|待检验|需检验|不清楚)"
_SHORT: Final = r"[^。；：，]"
_FORMS: Final = tuple(
    (re.compile(pattern), template)
    for pattern, template in (
        # 甲有多少来自乙仍未知
        (
            rf"(?P<what>{_SHORT}{{1,20}}?)有多少来自(?P<one>{_SHORT}{{2,24}}?){_UNSETTLED}",
            "{what}有多少来自{one}？",
        ),
        # 甲是否乙仍待验证
        (
            rf"(?P<what>{_SHORT}{{1,20}}?)是否(?P<one>{_SHORT}{{1,24}}?){_UNSETTLED}",
            "{what}真的{one}吗？",
        ),
        # 「甲」还需检验
        (rf"(?P<one>“[^”]{{2,24}}”){_UNSETTLED}", "{one}站得住吗？"),
        # 尚不能证明甲来自乙
        (
            rf"尚不能证明(?P<what>{_SHORT}{{2,16}}?)来自(?P<one>{_SHORT}{{2,24}})",
            "{what}真的来自{one}吗？",
        ),
        # 增益不能直接归给甲
        (
            rf"(?P<what>增益|收益)不能(?:直接)?归(?:给|于)(?P<one>{_SHORT}{{2,24}})",
            "{what}该归给{one}吗？",
        ),
        # 关键在于不看甲就能判断乙是否丙
        (
            rf"关键(?:是|在于)(?P<what>不{_SHORT}{{2,16}}?)就能判断(?P<one>{_SHORT}{{4,30}})",
            "{what}，怎么判断{one}？",
        ),
        # 关键是甲能否乙
        (
            rf"关键(?:是|在于)(?P<what>{_SHORT}{{1,12}}?)能否(?P<one>{_SHORT}{{2,30}})",
            "{what}会不会{one}？",
        ),
        # 甲可能尚未乙
        (
            rf"^(?P<what>{_SHORT}{{2,16}}?)可能(?:尚未|还没有?)(?P<one>{_SHORT}{{2,24}})",
            "{what}{one}了吗？",
        ),
    )
)
#: 不带来历就看不懂的主语，前面补上方法名
_GENERIC = re.compile(
    r"^(?:相当一部分|现有|实际|可迁移的)?(增益|收益|价值|提升)(?:的相当部分)?$"
)
_IF_ANY = re.compile(r"^(.+?)若(?:确)?有(.+?)，?$")
#: 「若甲，则乙」；乙开头的连接词去掉
_OUTCOME = re.compile(
    r"^(?P<only>若|如果|只有)(?P<seen>.+?)，(?:则|就|才|说明|就说明)?(?P<means>.+)$"
)
_MARK = re.compile(r"\s?\[(\d{1,2})\]")
#: 去掉角标后留在中文标点后面的空格
_GAP = re.compile(r"(?<=[，。；：、！？])\s+")
_FACT = re.compile(r"\d+(?:\.\d+)?|[A-Za-z][A-Za-z0-9-]{2,}")
_SAME: Final = 2


@dataclass(frozen=True, slots=True)
class Remark:
    """精读对结论提出的一条保留意见；``inferred`` 为假的是作者自己承认的。"""

    text: str
    inferred: bool
    cites: list[Cite] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class Puzzle:
    """一个还没有答案的问题。"""

    #: 问句，单独读得懂
    question: str
    #: 为什么有这个疑问，精读的原话
    doubt: str
    #: 怎样分辨
    test: str = ""
    #: 看到什么结果，说明什么
    outcomes: tuple[tuple[str, str], ...] = ()
    cites: list[Cite] = field(default_factory=list)


def puzzles(paper: LibraryPaper) -> list[Puzzle]:
    """一篇论文留下的问题，最重要的在前；没有精读或都已有定论时为空。

    新的精读自带可以接着问的问题，配上讲同一件事的推断；早期的精读只有推断，由句式改写。
    """
    inferred = [remark for remark in remarks(paper) if remark.inferred]
    asked = paper.reading.followups if paper.reading else []
    found = [
        Puzzle(question, remark.text, cites=remark.cites)
        for question in asked
        if (remark := _about(question, inferred))
    ]
    for remark in inferred:
        claim, _, rest = remark.text.partition("。")
        if question := _asked(claim, paper):
            test, outcomes = _plan(rest)
            found.append(Puzzle(question, f"{claim}。", test, outcomes, remark.cites))
    return found


def remarks(paper: LibraryPaper) -> Iterator[Remark]:
    """精读里「哪里要打折」的每一条，按写下的次序。

    推断与作者承认的分开标在每条开头，或写成小标题。早期的精读只标出推断，其余都算局限。
    """
    sections = paper.reading.sections if paper.reading else []
    for block in (b for s in sections if s.name == "trust" for b in s.blocks):
        if not isinstance(block, ProseBlock):
            continue
        heading = ""
        for line in block.text.splitlines():
            text = _GAP.sub("", plain(line.lstrip("#- ")))
            if line.startswith("#"):
                heading = text
            if line.startswith("#") or not text:
                continue
            lead = _LEAD.match(text)
            marks = (int(found) for found in _MARK.findall(line))
            yield Remark(
                text=text[lead.end() :] if lead else text,
                inferred=(lead[1] if lead else heading) == _INFERRED,
                cites=[block.cites[n - 1] for n in marks if n <= len(block.cites)],
            )


def _about(question: str, inferred: Sequence[Remark]) -> Remark | None:
    """与问题讲同一件事的推断：至少有两个相同的数字或专名。"""
    names = set(_FACT.findall(question))
    shared = {
        len(names & set(_FACT.findall(remark.text))): remark
        for remark in reversed(inferred)
    }
    most = max(shared, default=0)
    return shared[most] if most >= _SAME else None


def _asked(claim: str, paper: LibraryPaper) -> str:
    """把一句推断换成问句；句式对不上，或太长，都返回空。"""
    if match := _EITHER.match(claim):
        what = _subject(match["what"], paper)
        other = match["other"].removesuffix("本身")
        return _fit(f"{what}{match['verb']}{match['one']}，还是{other}？")
    for form, template in _FORMS:
        if match := form.search(claim):
            parts = match.groupdict()
            if "what" in parts:
                parts["what"] = _subject(parts["what"], paper)
            return _fit(template.format(**parts))
    return ""


def _fit(question: str) -> str:
    """补上中英文之间的空格；太长的不要。"""
    question = spaced(question)
    return question if width(question) <= _LONGEST else ""


def _subject(what: str, paper: LibraryPaper) -> str:
    """问句的主语：「增益」一类说不清是谁的，前面补上方法名。"""
    if match := _IF_ANY.match(what):
        return f"{match[1]}的{match[2]}"
    what = what.rpartition("，")[2].removeprefix("但").strip()
    generic = _GENERIC.match(what)
    if generic is None:
        return what
    name = short_title(paper.card, "zh", _NAME)
    if name.endswith("…"):
        return generic[1]
    return f"{name}的{generic[1]}"


def _plan(rest: str) -> tuple[str, tuple[tuple[str, str], ...]]:
    """推断后面的话分成怎样分辨和看到什么说明什么。"""
    test: list[str] = []
    outcomes: list[tuple[str, str]] = []
    for sentence in filter(None, rest.split("。")):
        parts = [_OUTCOME.match(part.strip()) for part in sentence.split("；")]
        if all(parts):
            outcomes += [
                (
                    ("只有" if m["only"] == "只有" else "") + m["seen"].strip(),
                    m["means"],
                )
                for m in parts
                if m
            ]
        elif not outcomes:
            test.append(f"{sentence.strip()}。")
    return "".join(test), tuple(outcomes)


__all__ = ["Puzzle", "Remark", "puzzles", "remarks"]
