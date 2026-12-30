r"""行内 LaTeX 命令的含义：样式、符号、重音，以及没有可见内容的命令。

表里只收论文正文与题注里真正会出现的写法；没有收录的命令由解析器显示其参数。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from collections.abc import Mapping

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
#: 不产生可见内容的命令 → 随之略去的参数：``m`` 是花括号参数，``o`` 是方括号参数。
SILENT: Final[Mapping[str, str]] = {
    **dict.fromkeys(
        "addcontentsline definecolor providecolor crefname Crefname".split(),  # noqa: SIM905 -- 词表字面量
        "mmm",
    ),
    **dict.fromkeys(
        """
        fontsize setlength addtolength rule pdfbookmark setcounter addtocounter
        settowidth settoheight colorlet crefalias markboth counterwithin inputminted
        counterwithout numberwithin addtocontents @addtoreset @removefromreset plottwo
        """.split(),  # noqa: SIM905 -- 词表字面量
        "mm",
    ),
    **dict.fromkeys(
        """
        label index vspace captionsetup phantom hphantom vphantom color
        pagestyle thispagestyle bibliographystyle fontseries fontshape
        fontfamily fontencoding graphicspath input include bibliography nocite
        lstinputlisting verbatiminput VerbatimInput
        cellcolor rowcolor columncolor hypersetup needspace Needspace
        includegraphics includesvg includepdf epsfig psfig epsfbox epsffile plotone
        addvspace arraystretch setstretch linespread
        raisetag stepcounter refstepcounter suppressfloats markright pagenumbering
        tikzset pgfplotsset usetikzlibrary tcbset lstset sisetup setlist
        IEEEtriggeratref IEEEtriggercmd bstctlcite hyphenation
        """.split(),  # noqa: SIM905 -- 词表字面量
        "m",
    ),
    "newcounter": "mo",
    **dict.fromkeys(
        """
        allowdisplaybreaks pagebreak nopagebreak nolinebreak footnotemark toprule
        midrule bottomrule addlinespace
        """.split(),  # noqa: SIM905 -- 词表字面量
        "o",
    ),
    **dict.fromkeys(
        """
        centering noindent indent tiny scriptsize footnotesize small normalsize
        large Large LARGE huge Huge smallskip medskip bigskip hfil vfill
        vfil allowbreak relax protect null strut sloppy fussy
        raggedright raggedleft xspace normalfont upshape mdseries rmfamily
        sffamily selectfont leavevmode ignorespaces unskip nobreak clearpage
        newpage cleardoublepage boldmath unboldmath displaystyle
        textstyle maketitle FloatBarrier begingroup endgroup bgroup egroup
        hline rm sf makeatletter makeatother noalign frenchspacing onecolumn
        twocolumn tableofcontents listoffigures listoftables appendix qed qedhere
        balance phantomsection phantomsubcaption phantomcaption hrule vrule
        opensans nointerlineskip IEEEpeerreviewmaketitle maketitlesupplementary
        acknowledgments acknowledgements
        / - @ !
        expandafter noexpand global long let string fi else endcsname
        """.split(),  # noqa: SIM905 -- 词表字面量
        "",
    ),
}
#: 后面直接写着长度或数值的 TeX 设置，例如 ``\vskip 2ex``、``\parskip=3pt plus 1pt``。
AMOUNTS: Final = frozenset(
    """
    vskip hskip kern mskip vglue hglue penalty clubpenalty widowpenalty
    displaywidowpenalty brokenpenalty interlinepenalty hyphenpenalty
    exhyphenpenalty tolerance pretolerance emergencystretch hbadness vbadness
    hfuzz vfuzz looseness parindent parskip baselineskip lineskip lineskiplimit
    leftskip rightskip tabcolsep columnsep itemsep topsep parsep partopsep
    abovecaptionskip belowcaptionskip abovedisplayskip belowdisplayskip
    abovedisplayshortskip belowdisplayshortskip textfloatsep floatsep intextsep
    dbltextfloatsep dblfloatsep arrayrulewidth fboxsep fboxrule extrarowheight
    epsfxsize epsfysize
    """.split()  # noqa: SIM905 -- 词表字面量
)
#: 间隔命令 → 显示的空白；明显宽于词距的用全身或半身空格，汉字旁边也保留。
SPACES: Final = {
    **dict.fromkeys(("thinspace", "space", "par", "nobreakspace"), " "),
    **dict.fromkeys((",", ":", ";", ">", " ", "\n", "\t"), " "),
    "enspace": "\u2002",
    "quad": "\u2003",
    "qquad": "\u2003\u2003",
    "hfill": "\u2003",
}
#: 只显示最后一个参数的命令 → 花括号参数总数。
LAST_ARGUMENT: Final = {
    "textcolor": 2,
    "colorbox": 2,
    "fcolorbox": 3,
    "scalebox": 2,
    "resizebox": 3,
    "raisebox": 2,
    "rotatebox": 2,
    "adjustbox": 2,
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
