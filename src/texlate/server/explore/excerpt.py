"""论文的称呼与显示宽度，供画像、理由与今日刊使用。"""

from __future__ import annotations

import re
from functools import lru_cache
from itertools import product
from typing import TYPE_CHECKING, Final, Literal

from texlate.server.explore.known import known_name

if TYPE_CHECKING:
    from collections.abc import Iterator, Sequence

    from texlate.server.schemas.explore import PaperCard

_CJK = re.compile(r"[⺀-鿿豈-﫿︰-﹏＀-￯]")
_HAN = re.compile(r"[一-鿿]")
_EAST = "一-鿿，。、；：？！（）【】《》〈〉「」『』"
_WEST = "A-Za-zΑ-Ωα-ω0-9“”"
#: 中文与中文、中文与西文之间手打的空格
_TYPED = re.compile(
    rf"(?<=[{_EAST}]) +(?=[{_EAST}{_WEST}\[])|(?<=[{_WEST}\]]) +(?=[{_EAST}])"
)
#: 中文引号全应用只用弯的，助手有时写成直角的
_CORNERS = str.maketrans("「」『』", "“”‘’")
#: 截断后不该留在末尾的虚词
_DANGLING = re.compile(
    r"(?:\s(?:an?|the|in|of|for|to|and|or|with|on|by|from|as|is|are|at|via|not|its)"
    r"|[的与和及对在是把被让从为])+$",
    re.IGNORECASE,
)
#: 中文没有词界，截断处往前一两个字就是连接词时，退到连接词为止
_JOINT = re.compile(r"[与和及并、，]\S{0,2}$")

#: 连着点名几篇论文
_NAMING: Final = {
    "zh": {"pair": "和", "joint": "、", "many": "{}等{n}篇"},
    "en": {"pair": " and ", "joint": ", ", "many": "{} and others ({n} in all)"},
}

#: 名片每次输出都要取名字，记住这么多个题目；论文库与候选加起来不会比这更多
_TITLES: Final = 16384

# ---- 论文自己起的名字 ----
#: 名字后面的标点；冒号前可以有两个词，问号和横线前只有一个词才是名字，如「LookWhen?」
_AFTER_NAME = re.compile(r"([:：?？])\s|\s(--?|[–—])\s")
_NAME_WORDS: Final = {":": 2, "：": 2}
#: 带版本号的产品名可以再长些：Step 3.5 Flash、Nemotron 3 Nano Omni
_VERSIONED = re.compile(
    r"(?=.*(?<!\S)\d+(?:\.\d+)?(?!\S))(?:[A-Z][\w-]*|\d+(?:\.\d+)?)"
    r"(?: (?:[A-Z][\w-]*|\d+(?:\.\d+)?)){1,3}"
)
#: 一篇论文提出两个名字时用第一个：GTPO and GRPO-S；大写字母不止一个的才是起的名字
_COINED = r"(?=\S*[A-Z]\S*[A-Z\d])\S+"
_TWO_NAMES = re.compile(rf"({_COINED}) (?:and|&) {_COINED}")
#: 以这些词开头的是话题或问句，不是名字：Beyond Consensus、Position
_TOPIC = re.compile(
    r"(?:position|perspective|survey|beyond|towards?|rethinking|revisiting|understanding"
    r"|exploring|improving|scaling|learning|thinking|on|from|to|is|are|can|do|does"
    r"|when|why|how|what|where)\b",
    re.IGNORECASE,
)
_REPORT = re.compile(r"\s+technical report$", re.IGNORECASE)
#: 句子里不加书名号的英文名最多几个词，再长就是题目了；带版本号的产品名不限
_BARE: Final = 2

# ---- 从题目里取称呼 ----
#: 立场文章在题目前面注明的体裁
_GENRE = re.compile(r"^(?:position|perspective|survey)\s*[:：]\s*", re.IGNORECASE)
#: 称呼最宽这么多，以汉字计；取不出这么短的一截时才放宽，英文题目多半如此
_SHORT, _LONG = 14, 20
#: 题目的一整段至少这么宽才说得清是哪篇；从一段里再取一截，或取英文题目冒号后的，要更宽
_WHOLE: Final = 4
_PIECE: Final = {"zh": 5, "en": 9}
#: 题目在冒号、问号和两边有空格的横线处分段
_PARTS = re.compile(r"\s*[:：]\s*|(?<=[?？])\s*|\s(?:--?|[–—|·])\s")
_ASKS = ("?", "？")
#: 「在甲上训练乙」
_WITHIN = re.compile(r"在\s*([^，]+?)\s*[上中下]")
#: 英文题目在这些词前面断开，前半截能单独成立
_BEFORE = re.compile(
    r"\s(?=(?:for|of|in|on|at|with|without|via|through|from|to|into|by|as|using|under"
    r"|towards?|against|across|beyond|and|or|is|are|can|do|does|that|when|while|where)\s)",
    re.IGNORECASE,
)
#: 「Efficient, Property-Aligned Retrieval」开头的形容词
_ADJECTIVE = re.compile(r"^[A-Za-z-]+, ")
#: 不完整的一截：列举到一半，或「在甲与乙之间」只剩甲
_BROKEN = re.compile(r", |\bbetween \S+$", re.IGNORECASE)
#: 英文的两三个词常常太泛，带有这样的词才认得出是哪篇：GPT-4、Self-Play、LiveCode
_DISTINCT = re.compile(r"[A-Za-z]-[A-Za-z]|[A-Z]{2}|\d|[a-z][A-Z]")
#: 全由这些词组成的一截说的是领域或体裁，不是这篇论文
_VAGUE = re.compile(
    r"(?:(?:an?|the|your|our|of|on|and|for|survey|comprehensive|rigorous|empirical"
    r"|evaluation|study|review|analysis|training|reinforcement|learning|deep|machine"
    r"|in-context|reasoning|knowledge|distillation|large|larger|small|smaller|language"
    r"|video|visual|image|generation|neural|embedding|models?|networks?|llms?|agents?)"
    r"(?:\s+|$))+",
    re.IGNORECASE,
)


def width(text: str) -> float:
    """显示宽度，以一个汉字为 1。"""
    return (len(text) + len(_CJK.findall(text))) / 2


def tight(text: str) -> str:
    """去掉中文旁边手打的空格。中西文之间的空隙由界面给，留着空格反而宽窄不一。"""
    return _TYPED.sub("", text)


def curled(text: str) -> str:
    """把直角引号换成弯引号；照抄的原文不要换，换了就对不上了。"""
    return text.translate(_CORNERS)


def clip(text: str, limit: float) -> str:
    """截到 ``limit`` 个汉字宽，截断处用省略号，英文不从词中间断开。"""
    if width(text) <= limit:
        return text
    room, end = limit - 1, 0
    for ch in text:
        room -= width(ch)
        if room < 0:
            break
        end += 1
    cut = text[:end]
    if text[end : end + 1].isascii() and text[end : end + 1].isalnum():
        cut = re.sub(r"[A-Za-z0-9-]+$", "", cut) or cut
    cut = _JOINT.sub("", cut) if width(cut) > limit / 2 else cut
    return _DANGLING.sub("", cut.rstrip(" ，、,:：-—")) + "…"


def own_name(title: str) -> str:
    """题目里写明的名字：冒号前的方法名，或技术报告讲的那个模型；没有时为空。"""
    end = _AFTER_NAME.search(title + " ")
    head = _REPORT.sub("", title[: end.start()] if end else title).strip()
    if head == title or _TOPIC.match(head):
        return ""
    if both := _TWO_NAMES.fullmatch(head):
        return both[1]
    words = _NAME_WORDS.get(end[1], 1) if end else _NAME_WORDS[":"]
    return head if head.count(" ") < words or _VERSIONED.fullmatch(head) else ""


@lru_cache(maxsize=_TITLES)
def nickname(title: str) -> str:
    """论文的名字，不分语言：名篇用大家的叫法，其余用题目里写明的；没有名字时为空。"""
    return known_name(title) or own_name(title)


def short_title(card: PaperCard, lang: Literal["zh", "en"]) -> str:
    """怎样称呼一篇论文，各处都用这一个：有名字用名字，没有就取题目里的一截。"""
    title = card.title_zh if lang == "zh" and card.title_zh else card.title
    return nickname(card.title) or _telling_part(title)


def titled(name: str, lang: Literal["zh", "en"]) -> str:
    """句子里提到一个称呼时的写法：方法名直接写，题目加书名号。"""
    known = name.count(" ") < _BARE or _VERSIONED.fullmatch(name)
    if known and not _HAN.search(name):
        return name
    return f"《{name}》" if lang == "zh" else f"“{name}”"


def mention(card: PaperCard, lang: Literal["zh", "en"]) -> str:
    """句子里提到一篇论文时的写法。"""
    return titled(short_title(card, lang), lang)


def naming(cards: Sequence[PaperCard], lang: Literal["zh", "en"], most: int = 2) -> str:
    """点名几篇论文；多于 ``most`` 篇时只点头几篇，再说一共几篇。"""
    words, names = _NAMING[lang], [mention(card, lang) for card in cards[:most]]
    if cards[most:]:
        text = words["many"].format(words["joint"].join(names), n=len(cards))
    else:
        *before, last = names
        text = words["pair"].join(filter(None, (words["joint"].join(before), last)))
    # 挨着的书名号已经把两个名字隔开了。
    return text.replace("》、《", "》《")


@lru_cache(maxsize=_TITLES)
def _telling_part(title: str) -> str:
    """题目里单独看也成立的一截，不是截断，所以不带省略号；取不出来就用冒号前的一整段。"""
    parts = [part for part in _PARTS.split(_GENRE.sub("", title)) if part]
    if not parts:
        return title
    pieces = _from_chinese(parts) if _HAN.search(parts[0]) else _from_english(parts)
    return tight(next(pieces, parts[0] if width(parts[0]) >= _WHOLE else title))


def _from_chinese(parts: Sequence[str]) -> Iterator[str]:
    """放得下就用整段，放不下取一截：「甲用于乙」取甲，「面向甲的乙」取乙，「甲与乙」取甲。"""
    for widest, part in product((_SHORT, _LONG), parts):
        if _WHOLE <= width(part) <= widest:
            yield part
        # 问句拆开就不知道在问什么了。
        if part.endswith(_ASKS):
            continue
        within = _WITHIN.search(part)
        pieces = (
            within[1] if within else "",
            re.split(r"用于|，", part)[0],
            part.rpartition("的")[2],
            re.split(r"[与和及、]", part)[0],
        )
        for piece in pieces:
            if _PIECE["zh"] <= width(piece) <= widest:
                yield piece.strip()


def _from_english(parts: Sequence[str]) -> Iterator[str]:
    """冒号前的一段优先，放不下就在介词前断开，越长越好认。"""
    for (index, part), widest in product(enumerate(parts), (_SHORT, _LONG)):
        whole = _PIECE["en"] if index else _WHOLE
        if whole <= width(part) <= widest and not (index and _VAGUE.fullmatch(part)):
            yield part
        if part.endswith(_ASKS):
            continue
        words = _BEFORE.split(_ADJECTIVE.sub("", part))
        for end in range(len(words), 0, -1):
            cut = _DANGLING.sub("", " ".join(words[:end]))
            if (
                _PIECE["en"] <= width(cut) <= widest
                and (widest == _LONG or _DISTINCT.search(cut))
                and not _BROKEN.search(cut)
                and not _VAGUE.fullmatch(cut)
            ):
                yield cut


__all__ = [
    "clip",
    "curled",
    "mention",
    "naming",
    "nickname",
    "own_name",
    "short_title",
    "tight",
    "titled",
    "width",
]
