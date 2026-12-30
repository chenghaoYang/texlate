"""把助手写的字排得和全站一样：弯引号、全角标点，公式里的反斜杠也还原。

助手写中文时常混着半角标点；公式里漏写一个反斜杠，“θ”的命令读出来就成了制表符加 heta。
这里只管它自己写的话；照抄的原文除了反斜杠一个字也不动，动了就和论文对不上了。
"""

from __future__ import annotations

import re
from typing import Final

#: 整个字段就是公式的
FORMULAS: Final = frozenset({"latex", "symbol"})

#: 公式，认法和页面一样，只是开头的反斜杠可能已经成了制表或换行；“$5 和 $6”是价钱
_FORMULA: Final = (
    r"\$\$.+?\$\$|\\\[.+?\\\]|\\\(.+?\\\)|\$(?! )(?:\\.|[^$\\])+?(?<! )\$(?!\d)"
)
_FORMULAS: Final = re.compile(_FORMULA, re.DOTALL)
#: 公式和代码里的标点有自己的意思，排字时跳过
_ASIDE: Final = re.compile(rf"{_FORMULA}|`[^`\n]+`", re.DOTALL)
_HOLE: Final = "\0"

#: 这几个转义恰好与 LaTeX 命令的开头同形，正文里从来用不着它们本来的意思
_BACK: Final = str.maketrans({"\b": r"\b", "\f": r"\f"})
_MATH_BACK: Final = str.maketrans({"\b": r"\b", "\f": r"\f", "\t": r"\t", "\r": r"\r"})
#: 公式里真的换行也有，后面接得上一个命令才是 ``\\n``
_MATH_NEWLINE: Final = re.compile(
    r"\n(?=(?:u|abla|eq?|ot(?:in)?|i|parallel|mid|exists|sim|leq|geq|less|gtr"
    r"|subseteq|earrow|warrow|olimits|onumber)(?![a-z]))"
)

_HAN: Final = "一-鿿"
_CORNERS: Final = str.maketrans("「」『』", "“”‘’")
_WIDE: Final = {",": "，", ":": "：", ";": "；", "?": "？", "!": "！"}
#: 汉字后面的，中间隔着加粗的星号和角标也算
_AFTER: Final = re.compile(rf"(?<=[{_HAN}》】）])((?:\*\*|\[\d+\])*)([,:;?!])")
#: 汉字前面的；问号和叹号可能是英文名字的一部分，如“LookWhen?”
_BEFORE: Final = re.compile(rf"([,:;])(?= *(?:\*\*)?[{_HAN}《【（])")
_BRACKET: Final = re.compile(r"[()（）]")
#: 全角标点自带空隙，两边手打的空格多余；行首的列表记号后面那个要留着
_LOOSE: Final = re.compile(
    r"(?<=[，。、；：？！（）]) +(?=\S)|(?<=[\w%”’》）]) +(?=（)"
)


def typeset(text: str) -> str:
    """排好助手写的一段话；公式和代码里的标点不动。"""
    asides: list[str] = []

    def put_aside(found: re.Match[str]) -> str:
        asides.append(unescaped(found[0]))
        return _HOLE

    text = _ASIDE.sub(put_aside, text.replace(_HOLE, ""))
    text = _bracketed(text.translate(_BACK).translate(_CORNERS))
    text = _AFTER.sub(lambda m: m[1] + _WIDE[m[2]], text)
    text = _BEFORE.sub(lambda m: _WIDE[m[1]], text)
    text = _LOOSE.sub("", text)
    return re.sub(_HOLE, lambda _: asides.pop(0), text)


def unescaped(text: str) -> str:
    """还原公式里被 JSON 当成转义的反斜杠，别的不动。"""
    return _FORMULAS.sub(lambda m: formula(m[0]), text).translate(_BACK)


def formula(latex: str) -> str:
    """整段都是公式时，还原其中的反斜杠。"""
    return _MATH_NEWLINE.sub(r"\\n", latex).translate(_MATH_BACK)


def _bracketed(text: str) -> str:
    """成对的括号，里面或前面是汉字时换成全角，一边全角一边半角的也换。"""
    chars, opened = list(text), []
    for found in _BRACKET.finditer(text):
        if found[0] in "(（":
            opened.append(found.start())
        elif opened:
            start, end = opened.pop(), found.start()
            before = text[:start].rstrip(" *")
            linked = before.endswith("]") and not re.search(r"\[\d+\]$", before)
            chinese = re.search(rf"[{_HAN}]", text[start:end]) or re.search(
                rf"[{_HAN}》】]$", before
            )
            if (chinese and not linked) or text[start] + text[end] in {"（)", "(）"}:
                chars[start], chars[end] = "（）"
    return "".join(chars)


__all__ = ["FORMULAS", "formula", "typeset", "unescaped"]
