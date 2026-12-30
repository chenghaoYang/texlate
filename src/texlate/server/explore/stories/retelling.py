"""把论文自己的话改成转述。

论文说「我们提出了甲，这是一种乙」，写进今日刊是「甲是一种乙」。只换主语和这一类套话，
说了什么一字不动。
"""

from __future__ import annotations

import re
from typing import Final

from texlate.server.explore.excerpt import tight, width
from texlate.server.explore.stories.sentences import lang_of

#: 说自己做出了什么的动词
MADE: Final = r"(?:首次)?(?:提出|开发|推出|介绍|设计|构建|发布|引入)了?"
#: 「（为了什么，）我们提出了甲（……），这是一种乙」：名字、括号里的补充、后面的话
_COINED: Final = {
    "zh": re.compile(
        r"^(?:[^，。]{2,40}，)?(?:[^，。]{2,80}?的)?"
        rf"(?:我们|本文|本研究|作者|研究(?:人员|者|团队))?{MADE}\s?"
        r"(?:一[种个][^，。—]{1,20}——)?"
        r"(?P<name>[^一这，。：；（—][^，。：；（—]{0,40}?)\s?(?P<aside>（[^）]*）)?"
        r"(?:，|——)(?P<rest>.+)$"
    ),
    "en": re.compile(
        r"^(?:(?:[Ii]n this|[Tt]o|[Ff]or|[Hh]ere|[Bb]ased on|[Bb]uilding on"
        r"|[Mm]otivated by)\b[^,]{0,140}, )?(?:[Ww]e|[Tt]his (?:paper|work)) "
        r"(?:therefore |thus |then )?(?:address(?:es|ed)? [^,]{2,60} by )?"
        r"(?:propos|present|introduc|develop|releas|describ|build)(?:e?[sd]?|ing) "
        r"(?P<name>[A-Z][^,]{0,50}?)(?P<aside> \([^)]*\))?, (?P<rest>.+)$"
    ),
}
#: 「甲引入了一种乙」：甲是论文起的名字，不是哪家机构
_BROUGHT: Final = re.compile(
    rf"^(?P<name>[A-Za-z][\w.+-]*(?: \d[\w.]*)?)\s?{MADE}(?=一[种个款项套类])"
)
#: 后面的话怎样接在名字后面：先是「是一种乙」，再是「该方法能够……」
_IS: Final = {
    "zh": re.compile(r"^(?:这?是)?(?=一[种个款项类套组份]|首[个款种])"),
    "en": re.compile(
        r"^(?=(?:an?|the) )(?!.*,? and (?:show|demonstrate|find|prove|evaluate|use|apply"
        r"|train|develop|introduce|release|report|propose|present|derive|study)\b)"
    ),
}
_DOES: Final = {
    "zh": re.compile(
        r"^(?:该[^，]{0,8}?(?:系统|方法|框架|模型|架构|算法|智能体|工作|数据集|基准|工具)"
        r"|它|其)(?=在|使|能|可|将|通过|利用)"
    ),
    "en": re.compile(r"^(?:which|that) (?!we\b)"),
}
_LINK: Final = {"zh": "是", "en": "is "}
#: 名字后面的括号超过这个宽度就不带，以汉字计
_ASIDE_WIDTH: Final = 12
#: 把插入语两边的短横线写成破折号；「8×」在句子里念作「8 倍」
_TIDY: Final = (
    (re.compile(r"\s?–\s+(\S[^–]{1,40}?)\s+–\s?"), r"——\1——"),
    (re.compile(r"(?<=\d)\s?×(?!\s?\d)"), "倍"),
)
_THEY: Final = {
    "zh": (
        (r"^(?:为此|基于此|因此)，(?=我们|本文)", ""),
        (r"我们|(?:^|(?<=。))本(?:文|研究)(?!的)", "作者"),
        (r"本文|本研究", "这篇论文"),
    ),
    "en": (
        (r"\bWe (?:therefore|thus|then) (?=[a-z])", "We "),
        (r"\bOur\b", "Their"),
        (r"\bour\b", "their"),
        (r"^We\b|(?<=[.!?] )We\b", "The authors"),
        (r"\b[Ww]e\b", "the authors"),
    ),
}


def retold(text: str) -> str:
    """改成转述的口气：不说「我们」，「我们提出了甲，这是一种乙」说成「甲是一种乙」。"""
    lang = lang_of(text)
    if lang == "zh":
        for pattern, better in _TIDY:
            text = pattern.sub(better, text)
        text = _BROUGHT.sub(r"\g<name>是", text)
    if match := _COINED[lang].match(text):
        text = _introduced(match, lang) or text
    for wording, stand_in in _THEY[lang]:
        text = re.sub(wording, stand_in, text)
    return tight(text) if lang == "zh" else text


def _introduced(match: re.Match[str], lang: str) -> str:
    aside, rest = match["aside"] or "", match["rest"]
    aside = aside if width(aside.strip(" （()）")) <= _ASIDE_WIDTH else ""
    name = f"{match['name'].strip()}{aside}{' ' if lang == 'en' else ''}"
    if found := _IS[lang].match(rest):
        return f"{name}{_LINK[lang]}{rest[found.end() :]}"
    if found := _DOES[lang].match(rest):
        return f"{name}{rest[found.end() :]}"
    return ""


__all__ = ["MADE", "retold"]
