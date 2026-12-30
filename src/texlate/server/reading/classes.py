r"""文档类自己的编号写法与定理环境。

类文件装在 TeX 里，论文的源码看不到。这里照各个类实际排出来的样子写成等效的命令；没有
列出的类与 ``article`` 一致。
"""

from __future__ import annotations

import re
from typing import Final

_CLASS: Final = re.compile(
    r"\\documentclass\s*(?:\[(?P<options>[^\]]*)\])?\s*\{(?P<name>[^{}]*)\}"
)


def _theorems(names: str, shared: str = "", within: str = "") -> str:
    r"""几条 ``\newtheorem``；``shared`` 是共用的计数器，``within`` 是随哪一级清零。"""
    return "".join(
        rf"\newtheorem{{{name}}}{shared}{{{name.capitalize()}}}{within}"
        for name in names.split()
    )


_ARTICLE: Final = r"""
\renewcommand{\thesection}{\arabic{section}}
\renewcommand{\thesubsection}{\thesection.\arabic{subsection}}
\renewcommand{\thesubsubsection}{\thesubsection.\arabic{subsubsection}}
\renewcommand{\thetable}{\arabic{table}}
"""
_IEEE: Final = r"""
\renewcommand{\thesection}{\Roman{section}}
\renewcommand{\thesubsection}{\thesection-\Alph{subsection}}
\renewcommand{\thesubsubsection}{\thesubsection\arabic{subsubsection}}
\renewcommand{\thetable}{\Roman{table}}
"""
_APS: Final = r"""
\renewcommand{\thesection}{\Roman{section}}
\renewcommand{\thesubsection}{\thesection~\Alph{subsection}}
\renewcommand{\thesubsubsection}{\thesubsection~\arabic{subsubsection}}
\renewcommand{\thetable}{\Roman{table}}
"""
#: 带章的类：各种编号都以章开头，每章从头数起。
_BOOK: Final = r"""
\counterwithin{section}{chapter}\counterwithin{figure}{chapter}
\counterwithin{table}{chapter}\counterwithin{equation}{chapter}
\setcounter{secnumdepth}{2}
"""
_LNCS_NAMES: Final = (
    "theorem case conjecture corollary definition example exercise lemma note problem"
    " property proposition question solution remark"
)
#: 类名 → 自带的规矩，以及写了某个选项时再加上的几条；后面的盖过前面的。
_RULES: Final[dict[str, tuple[str, dict[str, str]]]] = {
    **dict.fromkeys(("ieeetran", "ieeeconf"), (_IEEE, {"compsoc": _ARTICLE})),
    **dict.fromkeys(
        ("revtex4", "revtex4-1", "revtex4-2"),
        (_APS, {"prl": r"\setcounter{secnumdepth}{0}"}),
    ),
    **dict.fromkeys(
        ("book", "report", "extbook", "extreport", "scrbook", "scrreprt"), (_BOOK, {})
    ),
    "memoir": (rf"{_BOOK}\setcounter{{secnumdepth}}{{1}}", {}),
    "amsbook": (
        (
            r"\counterwithin*{section}{chapter}\counterwithin*{figure}{chapter}"
            r"\counterwithin*{table}{chapter}"
        ),
        {},
    ),
    "acmart": (
        _theorems("theorem", within="[section]")
        + _theorems(
            "conjecture proposition lemma corollary example definition", "[theorem]"
        ),
        {},
    ),
    "llncs": (
        r"\setcounter{secnumdepth}{2}\newtheorem*{claim}{Claim}"
        + _theorems(_LNCS_NAMES),
        {
            "envcountsect": _theorems(_LNCS_NAMES, within="[section]"),
            "envcountsame": _theorems(_LNCS_NAMES.removeprefix("theorem"), "[theorem]"),
        },
    ),
    "jmlr": (
        _theorems("theorem example")
        + _theorems(
            "axiom lemma remark corollary definition conjecture proposition",
            "[theorem]",
        ),
        {},
    ),
}


def class_rules(preamble: str) -> str:
    """论文所用的类自带哪些规矩，写成 LaTeX；不认识的类为空。"""
    found = _CLASS.search(preamble)
    if found is None:
        return ""
    name = found["name"].rsplit("/", 1)[-1].strip().lower()
    chosen = {option.strip() for option in (found["options"] or "").split(",")}
    rules, changes = _RULES.get(name, ("", {}))
    return rules + "".join(more for key, more in changes.items() if key in chosen)
