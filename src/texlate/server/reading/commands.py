r"""行内 LaTeX 命令的含义：样式、符号、重音，以及没有可见内容的命令。

表里只收论文正文与题注里真正会出现的写法；没有收录的命令由解析器显示其参数。
"""

from __future__ import annotations

from typing import Final

#: 带一个参数的字体与装饰命令 → 片段类型。
STYLES: Final = {
    "textbf": "strong",
    "emph": "em",
    "textit": "em",
    "textsl": "em",
    "texttt": "code",
    "textsc": "caps",
    "underline": "underline",
    "uline": "underline",
    "sout": "strike",
    "st": "strike",
    "textsuperscript": "sup",
    "textsubscript": "sub",
}
#: 作用到所在组末尾的字体切换 → 片段类型。
SWITCHES: Final = {
    "bf": "strong",
    "bfseries": "strong",
    "it": "em",
    "itshape": "em",
    "em": "em",
    "sl": "em",
    "slshape": "em",
    "tt": "code",
    "ttfamily": "code",
    "sc": "caps",
    "scshape": "caps",
}
#: 不产生可见内容的命令 → 随之略去的花括号参数个数。
SILENT: Final = {
    "addcontentsline": 3,
    **dict.fromkeys(("fontsize", "setlength", "addtolength", "rule", "pdfbookmark"), 2),
    **dict.fromkeys(
        """
        label index vspace hspace captionsetup phantom hphantom vphantom color
        pagestyle thispagestyle bibliographystyle setcounter fontseries fontshape
        fontfamily fontencoding vskip hskip kern graphicspath input include
        bibliography cellcolor rowcolor columncolor hypersetup needspace Needspace
        """.split(),  # noqa: SIM905 -- 词表字面量
        1,
    ),
    **dict.fromkeys(
        """
        centering noindent indent tiny scriptsize footnotesize small normalsize
        large Large LARGE huge Huge smallskip medskip bigskip hfill hfil vfill
        vfil nolinebreak allowbreak relax protect null strut sloppy fussy
        raggedright raggedleft xspace normalfont upshape mdseries rmfamily
        sffamily selectfont leavevmode ignorespaces unskip nobreak clearpage
        newpage pagebreak cleardoublepage boldmath unboldmath displaystyle
        textstyle maketitle FloatBarrier begingroup endgroup bgroup egroup
        toprule midrule bottomrule hline rm sf makeatletter makeatother
        noalign nopagebreak looseness frenchspacing onecolumn twocolumn
        tableofcontents appendix qed qedhere balance footnotemark / - @ !
        """.split(),  # noqa: SIM905 -- 词表字面量
        0,
    ),
}
#: 显示为一个空格的命令。
SPACES: Final = frozenset(
    [
        *("quad", "qquad", "enspace", "thinspace", "space", "par", "nobreakspace"),
        *(",", ":", ";", ">", " ", "\n", "\t"),
    ]
)
#: 只显示最后一个参数的命令 → 花括号参数总数。
LAST_ARGUMENT: Final = {
    "textcolor": 2,
    "colorbox": 2,
    "fcolorbox": 3,
    "scalebox": 2,
    "resizebox": 3,
    "raisebox": 2,
    "rotatebox": 2,
    "parbox": 2,
    "hypertarget": 2,
    "hyperlink": 2,
    "multicolumn": 3,
    "multirow": 3,
    "foreignlanguage": 2,
}
SYMBOLS: Final = {
    "%": "%",
    "&": "&",
    "#": "#",
    "$": "$",
    "_": "_",
    "{": "{",
    "}": "}",
    "ldots": "…",
    "dots": "…",
    "textellipsis": "…",
    "textendash": "–",
    "textemdash": "—",
    "textbar": "|",
    "textless": "<",
    "textgreater": ">",
    "textbackslash": "\\",
    "textasteriskcentered": "∗",
    "textasciitilde": "~",
    "textasciicircum": "^",
    "textunderscore": "_",
    "textquotedblleft": "“",
    "textquotedblright": "”",
    "textquoteleft": "‘",
    "textquoteright": "’",
    "textquotesingle": "'",
    "textregistered": "®",
    "texttrademark": "™",
    "textcopyright": "©",
    "copyright": "©",
    "textdegree": "°",
    "degree": "°",
    "textmu": "µ",
    "textperiodcentered": "·",
    "textbullet": "•",
    "textrightarrow": "→",
    "textleftarrow": "←",
    "textuparrow": "↑",
    "textdownarrow": "↓",
    "texttimes": "×",
    "textpm": "±",
    "S": "§",
    "P": "¶",
    "dag": "†",
    "dagger": "†",
    "textdagger": "†",
    "ddag": "‡",
    "pounds": "£",
    "euro": "€",
    "checkmark": "✓",
    "slash": "/",
    "percent": "%",
    "LaTeX": "LaTeX",
    "TeX": "TeX",
    "BibTeX": "BibTeX",
    "ss": "ß",
    "o": "ø",
    "O": "Ø",
    "l": "ł",
    "L": "Ł",
    "aa": "å",
    "AA": "Å",
    "ae": "æ",
    "AE": "Æ",
    "oe": "œ",
    "OE": "Œ",
    "i": "ı",
    "j": "ȷ",
    "textvisiblespace": "␣",
    "lbrack": "[",
    "rbrack": "]",
    "textlangle": "⟨",
    "textrangle": "⟩",
    # 会议模板普遍提供的缩写；论文自己有定义时先按定义展开
    "eg": "e.g.",
    "ie": "i.e.",
    "etal": "et al.",
    "etc": "etc.",
    "cf": "cf.",
    "wrt": "w.r.t.",
    "vs": "vs.",
}
#: pifont 图形字的常用编号。
DINGS: Final = {
    51: "✓",
    52: "✔",
    53: "✕",
    54: "✖",
    55: "✗",
    56: "✘",
    72: "★",
    73: "☆",
    108: "●",
    110: "■",
    168: "♣",
    170: "♥",
    **{172 + i: chr(0x2460 + i) for i in range(10)},
    **{182 + i: chr(0x2776 + i) for i in range(10)},
    **{192 + i: chr(0x2780 + i) for i in range(10)},
    **{202 + i: chr(0x278A + i) for i in range(10)},
    212: "→",
    217: "➙",
    220: "➜",
    221: "➝",
    228: "➤",
}
#: 重音命令 → 组合字符。
ACCENTS: Final = {
    "'": "\u0301",
    "`": "\u0300",
    "^": "\u0302",
    '"': "\u0308",
    "~": "\u0303",
    "=": "\u0304",
    ".": "\u0307",
    "u": "\u0306",
    "v": "\u030c",
    "H": "\u030b",
    "c": "\u0327",
    "k": "\u0328",
    "r": "\u030a",
    "d": "\u0323",
    "b": "\u0331",
}
#: 交叉引用命令；引文命令按名称规则识别，不在此列。
REFERENCES: Final = frozenset(
    """
    ref eqref autoref cref Cref vref Vref nameref pageref subref labelcref cpageref
    Autoref fullref secref figref tabref Ref
    """.split()  # noqa: SIM905 -- 词表字面量
)
DRAWING_ENVS: Final = frozenset(
    """
    tikzpicture axis forest circuitikz pspicture picture tikzcd overpic
    """.split()  # noqa: SIM905 -- 词表字面量
)
#: 绘图命令一直写到分号；它们只在图里有意义，混进题注时整句略去。
DRAWS: Final = frozenset(
    "draw fill filldraw path node shade shadedraw clip coordinate addplot tikz".split()  # noqa: SIM905 -- 词表字面量
)
