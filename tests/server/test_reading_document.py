r"""重排文档：源码与译块拼成的内容块，顺序、层次与文字都不能丢。"""

from __future__ import annotations

import re
import shutil
from functools import partial
from http import HTTPStatus
from itertools import pairwise
from time import thread_time
from typing import TYPE_CHECKING, Any

import pytest
from conftest import mk_task_row, store_call
from reading_kit import (
    publish_paper,
    read_paper,
    said,
    scan_paper,
    sketch,
    write_paper,
)

from texlate.server.explore.figures import build_catalog
from texlate.server.reading import limits
from texlate.server.reading.document import build_document, walk
from texlate.server.reading.limits import TooComplexError
from texlate.server.reading.paper import open_paper

if TYPE_CHECKING:
    from pathlib import Path

    from fastapi.testclient import TestClient

LONG = "Every sentence in this test is long enough to be sent for translation."


def _lines(folder: Path, body: str, preamble: str = "", **files: str) -> list[str]:
    return sketch(read_paper(folder, body, preamble, **files)["blocks"])


# -------------------------------------------------------------- 段落与标题


def test_floats_follow_the_paragraph_they_interrupt(tmp_path: Path) -> None:
    lines = _lines(
        tmp_path,
        "\\section{Setup}\\label{s}\n"
        f"{LONG} It goes on\n"
        "\\begin{figure}\\includegraphics{a}\\caption{The first picture.}\\label{f}"
        "\\end{figure}\n"
        "after the figure, see Figure~\\ref{f} and Section~\\ref{s}.\n",
    )
    assert lines[0] == "# 1 译Setup"
    assert lines[1] == (
        f"译{LONG} It goes on译after the figure, see <Figure 1> and <Section 1>."
    )
    assert lines[2:] == ["figure 1: 译The first picture."]


def test_paragraphs_using_the_papers_own_commands_stay_apart(
    tmp_path: Path,
) -> None:
    lines = _lines(
        tmp_path,
        f"\\point{{Small models}} {LONG}\n\n\\point{{Large models}} {LONG}\n\n{LONG}",
        "\\newcommand{\\point}[1]{\\textbf{Finding: #1.}}",
    )
    assert lines == [
        f"Finding: Small models. {LONG}",
        f"Finding: Large models. {LONG}",
        f"译{LONG}",
    ]


def test_table_notes_keep_their_marks(tmp_path: Path) -> None:
    lines = _lines(
        tmp_path,
        "\\begin{table}\\begin{threeparttable}\\caption{A caption with words.}\n"
        "\\begin{tabular}{ll}a & b\\tnote{1}\\\\ c & d\\end{tabular}\n"
        "\\begin{tablenotes}\\small\\item[1] A note about the table.\\end{tablenotes}"
        "\\end{threeparttable}\\end{table}",
    )
    assert lines == [
        "table 1: 译A caption with words.",
        "  a | b1",
        "  c | d",
        "  EN 1",
        "    EN A note about the table.",
    ]


def test_low_level_headings_open_the_paragraph(tmp_path: Path) -> None:
    lines = _lines(tmp_path, f"\\section{{A}}\n\\paragraph{{Roots}} {LONG}")
    assert lines[1].startswith("译Roots: 译Every sentence")


@pytest.mark.parametrize(
    ("following", "shown"),
    [
        (
            f"\\begin{{itemize}}\\item {LONG}\\end{{itemize}}",
            ["译Setup.: ", "-", f"  译{LONG}", f"译After. {LONG}"],
        ),
        (
            f"\\begin{{quote}}{LONG}\\end{{quote}}",
            ["译Setup.: ", "quote", f"  译{LONG}", f"译After. {LONG}"],
        ),
        (
            "\\begin{figure}\\includegraphics{a}\\caption{A picture.}\\end{figure}",
            ["figure 1: 译A picture.", f"译Setup.: 译After. {LONG}"],
        ),
        ("\\section{Next}", ["译Setup.: ", "# 1 译Next", f"译After. {LONG}"]),
    ],
    ids=["list", "quote", "figure", "heading"],
)
def test_low_level_headings_come_before_what_follows_them(
    tmp_path: Path, following: str, shown: list[str]
) -> None:
    body = f"\\paragraph{{Setup.}}\\label{{s}}\n{following}\nAfter. {LONG}"
    assert _lines(tmp_path, body) == shown


def test_a_low_level_heading_without_text_is_kept(tmp_path: Path) -> None:
    lines = _lines(tmp_path, f"{LONG}\n\n\\paragraph{{To be continued.}}")
    assert lines == [f"译{LONG}", "译To be continued.: "]


def test_sections_move_down_a_level_only_inside_a_part(tmp_path: Path) -> None:
    lines = _lines(tmp_path / "book", r"\part{First}\section{Why}\subsection{Goal}")
    assert lines == ["# I 译First", "## 1 译Why", "### 1.1 译Goal"]
    lines = _lines(
        tmp_path / "paper",
        r"\section{Why}\subsection{Goal}\appendix\part{Appendix}\section{Proofs}",
    )
    assert lines == ["# 1 译Why", "## 1.1 译Goal", "# I 译Appendix", "# A 译Proofs"]


def test_footnotes_stay_inside_their_paragraph(tmp_path: Path) -> None:
    (line,) = _lines(
        tmp_path, f"{LONG}\\footnote{{A note that says something more.}} And then on."
    )
    assert "(注: 译A note that says something more.)" in line
    assert line.endswith("And then on.")


def test_equation_numbers_follow_formulas_moved_by_the_translation(
    tmp_path: Path,
) -> None:
    body = (
        "We begin with the first relation\n"
        "\\begin{equation}\\label{a} x = 1 \\end{equation}\n"
        "and then we continue with the second relation\n"
        "\\begin{equation}\\label{b} y = 2 \\end{equation}\n"
        "which completes the argument, by Eq.~\\eqref{b}."
    )

    def swapped(english: str) -> str:
        first, second = re.findall(r"\[\[DMATH_\d+\]\]", english)
        return f"先看{second}，再由{first}得到结论。"

    (block,) = read_paper(tmp_path, body, translate=swapped)["blocks"]
    assert "relation [x = 1#1] and" in said(block["text"], "en")
    assert said(block["text"]) == "先看[y = 2#2]，再由[x = 1#1]得到结论。"


_PAIR = "\\begin{align}a&=b\\label{b}\\\\%s c&=d\\label{c}\\end{align}"
_GROUP = "\\begin{subequations}\\label{a}%s\\end{subequations}"


@pytest.mark.parametrize(
    ("formulas", "shown", "last", "told"),
    [
        pytest.param(
            _GROUP % (_PAIR % ""),
            *("[a&=b#2a | c&=d#2b]", 3, "<(2)>, <(2a)>, <(2b)>"),
            id="one formula in a group",
        ),
        pytest.param(
            _GROUP % "\\begin{equation}a=b\\label{b}\\end{equation} where we have "
            "\\begin{equation}c=d\\label{c}\\end{equation}",
            *("[a=b#2a] where we have [c=d#2b]", 3, "<(2)>, <(2a)>, <(2b)>"),
            id="two formulas in a group",
        ),
        pytest.param(
            _PAIR % "\n% z&=w\\\\\n",
            *("[a&=b#2 | c&=d#3]", 4, "<?>, <(2)>, <(3)>"),
            id="row commented out",
        ),
    ],
)
def test_equation_numbers_stay_in_step_inside_a_paragraph(
    tmp_path: Path, formulas: str, shown: str, last: int, told: str
) -> None:
    (line,) = _lines(
        tmp_path,
        "We begin with the first quantity \\begin{equation}x=y\\end{equation} "
        f"and add the others {formulas} until we reach the last "
        "\\begin{equation}p=q\\end{equation} as told by \\eqref{a}, \\eqref{b}, "
        "\\eqref{c}.",
        "\\usepackage{amsmath}",
    )
    assert line == (
        f"译We begin with the first quantity [x=y#1] and add the others {shown} "
        f"until we reach the last [p=q#{last}] as told by {told}."
    )


@pytest.mark.parametrize(
    "shorthand",
    [
        r"\newcommand{\be}{\begin{equation}}\newcommand{\ee}{\end{equation}}",
        r"\def\be#1\ee{\begin{equation}#1\end{equation}}",
    ],
)
def test_formulas_written_in_shorthand_keep_their_numbers(
    tmp_path: Path, shorthand: str
) -> None:
    (line,) = _lines(
        tmp_path,
        f"{LONG}\n\\be a\\label{{a}}\\ee and \\be b\\label{{b}}\\ee\n"
        f"as told by \\eqref{{b}}. {LONG}",
        shorthand,
    )
    assert line == f"译{LONG} [a#1] and [b#2] as told by <(2)>. {LONG}"


def test_formulas_show_numbers_for_references_and_no_row_spacing(
    tmp_path: Path,
) -> None:
    body = (
        "The bound in $r_{\\text{Eq. \\ref{b}}}$ comes from these two relations\n"
        "\\begin{align}\n"
        "x &= [1, 2] \\label{a} \\\\[3pt]\n"
        "y &= 2 \\label{b} \\\\ [z] &= 3 \\nonumber\n"
        "\\end{align}\n"
        "which hold for every input."
    )
    (block,) = read_paper(tmp_path, body)["blocks"]
    english = said(block["text"], "en")
    assert "$r_{\\text{Eq. 2}}$" in english
    assert "[x &= [1, 2]#1 | y &= 2#2 | [z] &= 3#]" in english


def test_nothing_translated_is_ever_dropped(tmp_path: Path) -> None:
    """读法不认识的结构里也有译块时，按原文位置补成普通段落。"""
    body = (
        f"{LONG}\n\n"
        "\\begin{tikzpicture}\\node {A sentence hidden inside a drawing, still "
        "translated for the reader.};\\end{tikzpicture}\n\n"
        "The closing paragraph of the paper comes after the drawing."
    )
    write_paper(tmp_path, body)
    paper, rows = scan_paper(tmp_path)
    text = "\n".join(sketch(build_document(paper, rows, {})["blocks"]))
    for row in rows.values():
        words = row["en"].partition("[[")[0].strip(" .")
        assert words in text


@pytest.mark.parametrize(
    ("body", "shown"),
    [
        pytest.param(
            f"{LONG} We write [[EQ_5]] and [[URL_1]].",
            f"译{LONG} We write [[EQ_5]] and [[URL_1]].",
            id="in a paragraph",
        ),
        pytest.param("[[CHUNK_0]].", "EN [[CHUNK_0]].", id="outside the translation"),
        pytest.param(
            r"\begin{tabular}{ll}[[EQ_5]] & [[HEAD_1]]\\\verb|[[CHUNK_9]]| & "
            r"[[TEXLATE_CHUNK_9]]\end{tabular}",
            "[[EQ_5]] | [[HEAD_1]] ; [[CHUNK_9]] | [[TEXLATE_CHUNK_9]]",
            id="in a table",
        ),
        pytest.param(
            r"\begin{figure}\includegraphics{a}\caption{[[CHUNK_0]]}\end{figure}",
            "figure 1: EN [[CHUNK_0]]",
            id="in a caption",
        ),
        pytest.param(r"\section{[[EQ_0]]}", "# 1 EN [[EQ_0]]", id="in a heading"),
    ],
)
def test_text_that_looks_like_a_placeholder_is_shown_as_written(
    tmp_path: Path, body: str, shown: str
) -> None:
    lines = _lines(tmp_path, f"{LONG}\n\n{body}")
    assert " ; ".join(lines[1:]) == shown


def test_layout_commands_leave_no_trace(tmp_path: Path) -> None:
    lines = _lines(
        tmp_path,
        "\\definecolor{ink}{rgb}{0,0,1}\\vskip 0.1in\\parskip=3pt plus 1pt "
        "\\crefalias{section}{appendix}\\setlength{\\tabcolsep}{4pt}\n\n"
        f"{LONG}\\hspace{{2em}}\\allowdisplaybreaks[2]\\acknowledgments\n\n"
        "\\addcontentsline{toc}{section}{Hidden}\\hspace{-3pt}"
        "The next paragraph follows with nothing in between them.",
    )
    assert lines == [
        f"译{LONG}",
        "译The next paragraph follows with nothing in between them.",
    ]


@pytest.mark.parametrize(
    "definition",
    [
        "\\newenvironment{hint}[1][Hint]{\\begin{quote}\n\n #1}{\\end{quote}}",
        r"\NewDocumentEnvironment{hint}{m}{\begin{quote}#1}{\end{quote}}",
        r"\newtheorem*{note}{Note}\newtheorem{claim}{Claim}[section]",
        r"\newtcolorbox{prompt}[2][]{colback=gray, title=#2, #1}",
        r"\lstdefinestyle{mine}{frame=tb}\lstdefinelanguage{mine}{keywords={a}}",
        r"\newcolumntype{L}[1]{>{\raggedright}p{#1}}",
        r"\newlength\gap\setlength\gap{2pt}\newif\ifdraft",
        r"\newfloat{prompt}{t}{lop}\floatname{prompt}{Prompt}",
        r"\titleformat{\section}{\bfseries}{Part \thesection}{1em}{}",
        r"\titlespacing*{\section}{0pt}{1ex}{1ex}\pagenumbering{arabic}",
        r"\pagestyle{fancy}\fancyhead[L]{Draft}\lhead{Preprint}\cfoot{\thepage}",
        r"\newcommand{\plot}{\section{One}\includegraphics{a}}",
        r"\newcommand{\more}{\renewcommand{\thefigure}{S\arabic{figure}}}\more",
    ],
)
def test_definitions_in_the_text_print_nothing(tmp_path: Path, definition: str) -> None:
    document = read_paper(
        tmp_path,
        f"{LONG}\n\n{definition}\n{LONG}",
        translate=lambda english: english.replace("Every", "译Every"),
        a_png="",
    )
    assert sketch(document["blocks"]) == [f"译{LONG}"] * 2


def test_text_spanning_both_columns_is_read_like_any_other(tmp_path: Path) -> None:
    lines = _lines(tmp_path, f"\\twocolumn[\\section{{Top}}\n{LONG}]\n\n{LONG}")
    assert lines == ["# 1 EN Top", f"EN {LONG}", f"译{LONG}"]


# -------------------------------------------------------------- 首页


def test_the_front_page_becomes_title_authors_and_abstract(tmp_path: Path) -> None:
    document = read_paper(
        tmp_path,
        f"\\maketitle\n\\section{{Start}}\n{LONG}",
        "\\title{A Study of \\textbf{Trees}}\n"
        "\\author{Paper by Ada Lovelace$^1$\\thanks{Equal work} \\and Alan Turing$^2$\\\\"
        "$^1$University of Trees}\n"
        "\\abstract{We study how trees grow and what they need to do it.}",
    )
    assert said(document["title"], "en") == "A Study of *Trees*"
    assert document["authors"] == ["Ada Lovelace", "Alan Turing"]
    assert sketch(document["blocks"]) == [
        "abstract",
        "  译We study how trees grow and what they need to do it.",
        "# 1 译Start",
        f"译{LONG}",
    ]


# -------------------------------------------------------------- 列表、定理与方框


def test_lists_keep_their_levels_marks_and_labels(tmp_path: Path) -> None:
    lines = _lines(
        tmp_path,
        "\\begin{enumerate}[label=(\\alph*)]\n"
        "\\item The first item of the outer list is here.\n"
        "\\item The second item has a list of its own.\n"
        "\\begin{itemize}\\item The inner item is also long enough.\\end{itemize}\n"
        "\\end{enumerate}\n"
        "\\begin{description}\\item[Speed] How fast the whole thing really is."
        "\\end{description}",
        "\\usepackage{enumitem}",
    )
    assert lines == [
        "(a)",
        "  译The first item of the outer list is here.",
        "(b)",
        "  译The second item has a list of its own.",
        "  -",
        "    译The inner item is also long enough.",
        "译Speed",
        "  How fast the whole thing really is.",
    ]


@pytest.mark.parametrize(
    ("body", "shown"),
    [
        pytest.param(
            f"\\begin{{enumerate}}\\begin{{multicols}}{{2}}\\item {LONG}\\item {LONG}"
            "\\begin{quote}A quote that belongs to the second item.\\end{quote}"
            f"\\end{{multicols}}\\item {LONG}\\end{{enumerate}}",
            [
                *("1.", f"  译{LONG}", "2.", f"  译{LONG}", "  quote"),
                "    译A quote that belongs to the second item.",
                *("3.", f"  译{LONG}"),
            ],
            id="items set in columns",
        ),
        pytest.param(
            f"\\begin{{takeaway}}{LONG}\\end{{takeaway}}",
            [f"译{LONG}"],
            id="item written by the environment",
        ),
        pytest.param(
            f"\\begin{{itemize}}\\begin{{itemize}}\\item {LONG}"
            "\\end{itemize}\\end{itemize}",
            ["-", f"  译{LONG}"],
            id="only a list inside",
        ),
        pytest.param(
            "\\begin{itemize}\n% \\item gone\n\\end{itemize}",
            [],
            id="items commented out",
        ),
        pytest.param(
            f"\\begin{{sloppypar}}{LONG}\\begin{{stuff}}\\item {LONG}"
            f"\\item[Two] {LONG}\\end{{stuff}}{LONG}\\end{{sloppypar}}",
            [f"译{LONG}", "-", f"  译{LONG}", "译Two", f"  {LONG}", f"译{LONG}"],
            id="environment nobody defined",
        ),
    ],
)
def test_lists_without_items_of_their_own_keep_their_content(
    tmp_path: Path, body: str, shown: list[str]
) -> None:
    preamble = "\\newenvironment{takeaway}{\\begin{itemize}\\item[]}{\\end{itemize}}"
    assert _lines(tmp_path, f"{LONG}\n\n{body}", preamble) == [f"译{LONG}", *shown]


def test_theorems_and_proofs_carry_names_numbers_and_titles(tmp_path: Path) -> None:
    lines = _lines(
        tmp_path,
        "\\begin{lemma}[Tall trees]\\label{l} Every tall tree has very deep roots."
        "\\end{lemma}\n"
        "\\begin{proof} We look at all of the trees and see their roots.\\end{proof}\n"
        "By Lemma~\\ref{l} every tree that we have seen is a stable one.",
        "\\usepackage{amsthm}\\newtheorem{lemma}{Lemma}",
    )
    assert lines == [
        "引理 1 译Tall trees",
        "  Every tall tree has very deep roots.",
        "proof",
        "  译We look at all of the trees and see their roots.",
        "译By <Lemma 1> every tree that we have seen is a stable one.",
    ]


@pytest.mark.parametrize(
    ("signature", "arguments", "title"),
    [
        ("[1]{colback=#1}", "{red}", ""),
        ("[2]{title=#1,colback=#2}", "{Hint}{red}", "Hint"),
        ("[2]{title=#2,colback=#1}", "{red}{Hint}", "Hint"),
        ("[2][blue]{title=#2,colback=#1}", "[red]{Hint}\n", "Hint"),
    ],
)
def test_arguments_of_boxes_do_not_leak_into_the_text(
    tmp_path: Path, signature: str, arguments: str, title: str
) -> None:
    doc = read_paper(
        tmp_path,
        f"\\begin{{hint}}{arguments}{LONG}\\end{{hint}}\n\n"
        f"\\begin{{spacing}}{{1.2}}{LONG}\\end{{spacing}}",
        rf"\usepackage{{tcolorbox}}\newtcolorbox{{hint}}{signature}",
        translate=str,
    )
    assert sketch(doc["blocks"]) == [
        f"box EN {title}" if title else "box",
        f"  EN {LONG}",
        f"EN {LONG}",
    ]


@pytest.mark.parametrize(
    ("definition", "argument", "opening"),
    [
        (
            r"\newenvironment{hint}[1]{\begin{quote}\small\textbf{#1.} }{\end{quote}}",
            "{Small models win}",
            ["quote", f"  EN *Small models win.*: EN {LONG}"],
        ),
        (
            (
                r"\newcounter{hint}\newenvironment{hint}[1][Note]{\stepcounter{hint}"
                r"\begin{mdframed}\textbf{#1 \thehint.} \itshape}{\end{mdframed}}"
            ),
            "",
            ["box", f"  EN *Note 1.*: EN {LONG}"],
        ),
        (
            r"\newenvironment{hint}[1]{\begin{proof}[Proof of #1]}{\end{proof}}",
            "{the claim}",
            ["proof EN Proof of the claim", f"  EN {LONG}"],
        ),
        (
            r"\newtcolorbox{hint}[1][Note]{title=\faIcon{pen} #1}",
            "",
            ["box EN pen Note", f"  EN {LONG}"],
        ),
        (
            r"\newenvironment{hint}{\begin{quote}\unknown{4pt}Hint. }{\end{quote}}",
            "",
            ["quote", f"  EN {LONG}"],
        ),
    ],
    ids=["argument", "number and default", "proof", "box title", "unknown command"],
)
def test_words_written_by_an_environment_come_before_its_content(
    tmp_path: Path, definition: str, argument: str, opening: list[str]
) -> None:
    doc = read_paper(
        tmp_path,
        f"\\begin{{hint}}{argument}{LONG}\\end{{hint}}",
        rf"\usepackage{{tcolorbox}}{definition}",
        translate=str,
    )
    assert sketch(doc["blocks"]) == opening


def test_boxed_theorems_carry_names_numbers_titles_and_labels(tmp_path: Path) -> None:
    lines = _lines(
        tmp_path,
        "\\section{Results}"
        f"\\begin{{finding}}{{A title}}{{one}}{LONG}\\end{{finding}}\n\n"
        f"\\begin{{finding}}{{}}{{}}\\label{{two}}{LONG}\\end{{finding}}\n\n"
        f"\\begin{{advice}}{{Another title}}{{one}}{LONG}\\end{{advice}}\n\n"
        f"See \\cref{{fi:one}}, \\ref{{two}} and \\ref{{ad:one}}. {LONG}",
        r"\usepackage{tcolorbox}"
        r"\newtcbtheorem[number within=section]{finding}{Finding}"
        r"{colback=white,fonttitle={\bfseries}}{fi}"
        r"\newtcbtheorem[use counter from=finding]{advice}{Advice}{}{ad}",
    )
    assert lines[1:] == [
        "发现 1.1 译A title",
        f"  {LONG}",
        "发现 1.2",
        f"  译{LONG}",
        "Advice 1.3 译Another title",
        f"  {LONG}",
        f"译See <发现1.1>, <1.2> and <1.3>. {LONG}",
    ]


def test_boxes_made_by_the_author_keep_their_running_numbers(tmp_path: Path) -> None:
    finding = (
        "\\newcounter{finding}\\newcommand{\\finding}[1]{\\refstepcounter{finding}"
        "\\begin{tcolorbox}\\textbf{Finding \\thefinding.} #1\\end{tcolorbox}}"
    )
    lines = _lines(
        tmp_path,
        "\\finding{Trees grow much faster when it rains a lot.}\n\n"
        "\\finding{They stop growing when the winter comes again.}",
        f"\\usepackage{{tcolorbox}}{finding}",
    )
    text = " ".join(lines)
    assert [line for line in lines if line == "box"] == ["box", "box"]
    assert text.index("Finding 1.") < text.index("rains") < text.index("Finding 2.")


@pytest.mark.parametrize(
    ("definition", "numbers"),
    [
        (r"\refstepcounter{rq}\label{#1}\textbf{Question \therq.}", ("1", "2", "1")),
        (
            r"\addtocounter{rq}{1}\label{#1}\textbf{Question \Roman{rq}.}",
            ("I", "II", "I"),
        ),
        (
            r"\refstepcounter{rq}\label{#1}\textbf{Question \thesection.\arabic{rq}.}",
            ("1.1", "1.2", "2.1"),
        ),
    ],
)
def test_counters_added_by_the_paper_show_their_numbers(
    tmp_path: Path, definition: str, numbers: tuple[str, ...]
) -> None:
    lines = _lines(
        tmp_path,
        f"\\section{{One}}\\rq{{a}} {LONG}\n\n\\rq{{b}} {LONG}\n\n"
        f"\\section{{Two}}\\rq{{c}} {LONG}",
        rf"\newcounter{{rq}}[section]\newcommand{{\rq}}[1]{{{definition}}}",
    )
    shown = [line for line in lines if not line.startswith("#")]
    assert shown == [f"Question {number}. {LONG}" for number in numbers]


def test_references_to_counters_added_by_the_paper_show_their_numbers(
    tmp_path: Path,
) -> None:
    lines = _lines(
        tmp_path,
        f"\\finding{{a}} {LONG}\n\n\\finding{{b}} See \\ref{{a}} and \\cref{{b}}. {LONG}",
        r"\newcounter{finding}\newcommand{\finding}[1]{\refstepcounter{finding}"
        r"\label{#1}\textbf{Finding \thefinding.}}",
    )
    assert lines[1] == f"Finding 2. See <1> and <发现2>. {LONG}"


@pytest.mark.parametrize(
    ("counting", "settings", "numbers"),
    [
        ("[auto counter]", r"title=Prompt \thetcbcounter: #2", ("1", "2")),
        (
            "[auto counter, number within=section]",
            r"title=Prompt \thetcbcounter: #2",
            ("3.1", "3.2"),
        ),
        ("[use counter=own]", r"title=Prompt \thetcbcounter: #2", ("1", "2")),
        ("", r"title=Prompt \theown: #2, code=\refstepcounter{own}", ("1", "2")),
    ],
)
def test_numbered_boxes_show_their_numbers(
    tmp_path: Path, counting: str, settings: str, numbers: tuple[str, ...]
) -> None:
    lines = _lines(
        tmp_path,
        "\\setcounter{section}{2}\\section{Prompts}"
        f"\\begin{{prompt}}{{A title}}\\label{{a}}{LONG}\\end{{prompt}}\n\n"
        f"\\begin{{prompt}}[label=b]{{Another title}}{LONG}\\end{{prompt}}\n\n"
        f"See \\ref{{a}} and \\ref{{b}}. {LONG}",
        r"\usepackage{tcolorbox}\newcounter{own}"
        rf"\newtcolorbox{counting}{{prompt}}[2][]{{#1,{settings}}}",
    )
    first, second = numbers
    assert lines[1:] == [
        f"box Prompt {first}:译A title",
        f"  {LONG}",
        f"box Prompt {second}:译Another title",
        f"  {LONG}",
        f"译See <{first}> and <{second}>. {LONG}",
    ]


@pytest.mark.parametrize(
    ("definition", "opening", "title"),
    [
        (
            r"\newtcblisting[auto counter]{prompt}[2][]{title=P\thetcbcounter: #2,#1}",
            r"\begin{prompt}[label=x]{For sorting}",
            "box P1:译For sorting",
        ),
        (
            r"\lstnewenvironment{prompt}[1][]{\lstset{language=python,#1}}{}",
            r"\begin{prompt}[caption=For sorting,label=x]",
            "listing 1: EN For sorting",
        ),
        (
            "",
            r"\begin{tcblisting}{listing only,title={For sorting}}",
            "box EN For sorting",
        ),
        (r"\newtcblisting{prompt}{listing only}", r"\begin{prompt}", ""),
    ],
)
def test_code_set_by_the_authors_own_environments_shows_once(
    tmp_path: Path, definition: str, opening: str, title: str
) -> None:
    code = "You are a helpful assistant.\n  Sort {items} and explain every step."
    env = opening.partition("{")[2].partition("}")[0]
    lines = _lines(
        tmp_path,
        f"{opening}\n{code}\n\\end{{{env}}}\n\n{LONG} See \\ref{{x}}.",
        rf"\usepackage[listings]{{tcolorbox}}{definition}",
    )
    ref = "1" if "label=x" in opening else "?"
    shown = [title, f"  code: {code}"] if title else [f"code: {code}"]
    assert lines == [*shown, f"译{LONG} See <{ref}>."]


_CODE = "def f(x):\n    return 5 % x\n\n\\end{document}\n"


@pytest.mark.parametrize(
    ("command", "shown"),
    [
        (
            r"\lstinputlisting[language=Python,caption={Rest [of x]},label=x]{f.py}",
            ("listing 1: EN Rest [of x]", "  code: "),
        ),
        (r"\inputminted[fontsize=\small]{python}{f.py}", ("code: ",)),
        (r"\verbatiminput{f.py}", ("code: ",)),
        (r"\VerbatimInput{./f.py}", ("code: ",)),
    ],
)
def test_code_kept_in_a_file_is_read_in(
    tmp_path: Path, command: str, shown: tuple[str, ...]
) -> None:
    document = read_paper(
        tmp_path,
        f"{LONG}\n\n{command}\n\nSee \\ref{{x}}. {LONG}\n\n"
        f"{command.replace(',label=x', '')} This is how it looks. {LONG}",
        r"\usepackage{listings,minted,verbatim,fancyvrb}",
        f_py=_CODE,
    )
    code = [line + _CODE.rstrip() if "code" in line else line for line in shown]
    ref = "1" if "label" in command else "?"
    again = [line.replace("1", "2") if "Rest" in line else line for line in code]
    assert sketch(document["blocks"]) == [
        *(f"译{LONG}", *code, f"译See <{ref}>. {LONG}"),
        *(f"译This is how it looks. {LONG}", *again),
    ]


def test_only_the_lines_asked_for_are_read_in(tmp_path: Path) -> None:
    lines = _lines(
        tmp_path,
        "\\lstinputlisting[firstline=2, lastline=3]{steps.txt}\n\n"
        f"\\lstinputlisting{{gone.txt}}\n\n{LONG}",
        steps_txt="one\ntwo\nthree\nfour\n",
    )
    assert lines == ["code: two\nthree", f"译{LONG}"]


@pytest.mark.parametrize("options", ["", "[linenos, frame=single]"])
def test_the_language_of_a_code_block_is_not_part_of_the_code(
    tmp_path: Path, options: str
) -> None:
    body = f"\\begin{{minted}}{options}{{Python}}\nx = {{1}}\n\\end{{minted}}"
    [code] = read_paper(tmp_path, body, r"\usepackage{minted}")["blocks"]
    assert (code["code"], code["language"]) == ("x = {1}", "python")


# -------------------------------------------------------------- 图、表与算法


@pytest.mark.parametrize("options", ["{0},{1}", "{1},{0}"])
def test_options_are_found_wherever_they_are_written(
    tmp_path: Path, options: str
) -> None:
    title = options.format("title={Hint for you}", "colback=white")
    language = options.format("language=C", "numbers=left")
    document = read_paper(
        tmp_path,
        f"\\begin{{tcolorbox}}[{title}]{LONG}\\end{{tcolorbox}}\n\n"
        f"\\begin{{lstlisting}}[{language}]\nreturn 0;\n\\end{{lstlisting}}",
        "\\usepackage{tcolorbox,listings}",
    )
    box, code = document["blocks"]
    assert sketch([box])[0].endswith("Hint for you")
    assert code["language"] == "c"


def test_pictures_are_laid_out_in_rows_with_their_own_captions(tmp_path: Path) -> None:
    panel = (
        "\\begin{{subfigure}}{{0.48\\linewidth}}\\includegraphics{{{0}}}"
        "\\caption{{Panel {0} of the picture.}}\\end{{subfigure}}"
    )
    body = (
        "\\begin{figure}"
        + "".join(map(panel.format, "ab"))
        + "\n\n"
        + panel.format("c")
        + "\\caption{Three panels in two rows.}\\end{figure}"
    )
    write_paper(tmp_path, "")
    for name in "abc":
        (tmp_path / "base" / f"{name}.png").write_bytes(b"\x89PNG")
    lines = _lines(tmp_path, body, "\\usepackage{graphicx,subcaption}")
    assert lines == [
        "figure 1: 译Three panels in two rows.",
        "  a.png (a) 译Panel a of the picture. + b.png (b) 译Panel b of the picture.",
        "  c.png (c) 译Panel c of the picture.",
    ]


@pytest.mark.parametrize(
    "pictures",
    [
        r"\plotone{a}",
        r"\plottwo{a}{b.png}",
        r"\centerline{\epsfxsize=3in\epsfbox{a.png}}",
        r"\psfig{figure=a.png,width=3in}",
    ],
)
def test_old_picture_commands_leave_no_text(tmp_path: Path, pictures: str) -> None:
    lines = _lines(
        tmp_path,
        rf"\begin{{figure}}{pictures}\caption{{A picture with words.}}\end{{figure}}",
        a_png="-",
        b_png="-",
    )
    count = 2 if "b.png" in pictures else 1
    assert (
        lines
        == ["figure 1: 译A picture with words.", "  a.png", "  b.png"][: count + 1]
    )


def test_tables_keep_merged_cells_and_header_rows(tmp_path: Path) -> None:
    document = read_paper(
        tmp_path,
        "\\begin{table}\\caption{Scores of all the models that we tried.}\n"
        "\\begin{tabular}{l|cc}\\toprule\n"
        "\\multirow{2}{*}{Model} & \\multicolumn{2}{c}{Score}\\\\\\cmidrule(lr){2-3}\n"
        " & A & B\\\\\\midrule\n"
        "\\rowcolor{gray!10} Ours & \\textbf{1} & 2\\\\\\bottomrule\n"
        "\\end{tabular}\\end{table}",
        "\\usepackage{booktabs,multirow}",
    )
    (float_,) = document["blocks"]
    (table,) = float_["blocks"]
    assert (float_["kind"], float_["number"], table["head"]) == ("table", "1", 2)
    assert table["align"] == ["l", "c", "c"]
    assert table["rows"][0]["under"] == [[1, 2]]
    assert table["rows"][2]["tint"] is True
    assert sketch([table]) == [
        "<1x2>译Model | <2x1>译Score",
        "A | B",
        "Ours | *1* | 2",
    ]


def test_a_blank_row_under_merged_cells_does_not_shift_the_next_one(
    tmp_path: Path,
) -> None:
    def twice(*cells: str) -> str:
        merged = " & ".join(f"\\multirow{{2}}{{*}}{{{cell}}}" for cell in cells)
        return f"{merged}\\\\\n & \\\\"

    document = read_paper(
        tmp_path,
        "\\begin{tabular}{lc}\\Xcline{1-2}{0.08em}\n"
        f"{twice('Model', 'Score')}\\midrule\n"
        f"{twice('Ours', '1')}\\cmidrule{{1-2}}\n"
        "Theirs & 2\\\\\\Xcline{1-2}{0.08em}\\end{tabular}",
        "\\usepackage{booktabs,makecell,multirow}",
    )
    (table,) = document["blocks"]
    assert sketch([table]) == ["Model | Score", "Ours | 1", "Theirs | 2"]
    assert table["head"] == 1
    assert [row.get("under") for row in table["rows"]] == [None, [[0, 1]], [[0, 1]]]


_TITLE = "\\multicolumn{3}{l}{Panel A: all the tasks}\\\\\\midrule\n"
_NAMES = "Model & A & B\\\\"


@pytest.mark.parametrize(
    ("rows", "head"),
    [
        pytest.param(
            f"\\toprule {_TITLE}{_NAMES}\\midrule Ours & 1 & 2\\\\", 2, id="panel title"
        ),
        pytest.param(
            f"\\toprule {_TITLE}Ours & 1 & 2\\\\\\midrule Theirs & 3 & 4\\\\",
            1,
            id="title above data",
        ),
        pytest.param(
            f"\\thickline {_NAMES}\\spot{{a}}\\thickline\\spot{{b}} Ours & 1 & 2\\\\"
            "\\thickline",
            1,
            id="rules of the paper itself",
        ),
        pytest.param(
            f"\\cmidrule{{1-3}} {_NAMES}\\cmidrule{{1-3}} Ours & 1 & 2\\\\",
            1,
            id="partial rule across all columns",
        ),
    ],
)
def test_column_names_are_found_however_the_line_below_them_is_drawn(
    tmp_path: Path, rows: str, head: int
) -> None:
    document = read_paper(
        tmp_path,
        f"\\begin{{tabular}}{{lcc}}{rows}\\end{{tabular}}",
        "\\usepackage{booktabs,tikz}\n"
        "\\newcommand{\\thickline}{\\noalign{\\hrule height 1pt}}\n"
        "\\newcommand{\\spot}[1]{\\noalign{\\vskip-\\dimexpr\\ht\\strutbox\\relax"
        "\\tikz[overlay]\\coordinate (#1);}}",
    )
    (table,) = document["blocks"]
    assert table["head"] == head
    lines = sketch([table])
    assert lines[-1] in {"Ours | 1 | 2", "Theirs | 3 | 4"}
    assert head == 1 or lines[head - 1] == "Model | A | B"


_HEAD = "\\toprule Name & Value\\\\\\midrule\\end"
_FIRST_PAGE = f"\\caption{{The settings.}}\\label{{tab:a}}\\\\{_HEAD}firsthead\n"
_LATER_PAGES = f"\\caption[]{{The settings (continued).}}\\\\{_HEAD}head\n"
_FEET = (
    "\\midrule\\multicolumn{2}{r}{Continued on the next page}\\\\\\endfoot\n"
    "\\bottomrule\\multicolumn{2}{l}{Chosen by hand}\\\\\\endlastfoot\n"
)
_ROWS = "Rate & 0.1\\\\\nDecay & 0.2\\\\\n"
_ROW_LINES = ["Rate | 0.1", "Decay | 0.2"]


@pytest.mark.parametrize(
    ("table", "shown"),
    [
        pytest.param(
            f"\\begin{{longtable}}{{ll}}{_FIRST_PAGE}{_LATER_PAGES}{_FEET}{_ROWS}"
            "\\end{longtable}",
            [
                "table 1: 译The settings.",
                *(f"  {x}" for x in ("Name | Value", *_ROW_LINES)),
                "  <2x1>译Chosen by hand",
            ],
            id="head and foot on every page",
        ),
        pytest.param(
            f"\\begin{{center}}\\begin{{xltabular}}{{\\linewidth}}{{lX}}{_LATER_PAGES}"
            f"{_FIRST_PAGE}{_ROWS}\\end{{xltabular}}\\end{{center}}",
            [
                "table 1: 译The settings.",
                *(f"  {x}" for x in ("Name | Value", *_ROW_LINES)),
            ],
            id="head of later pages first",
        ),
        pytest.param(
            "\\begin{longtblr}[caption={The settings.},label={tab:a}]{ll}"
            f"{_ROWS}\\end{{longtblr}}",
            ["table 1: EN The settings.", *(f"  {x}" for x in _ROW_LINES)],
            id="caption among the options",
        ),
        pytest.param(
            "\\begin{table}\\caption{The settings.}\\label{tab:a}"
            f"\\begin{{supertabular}}{{ll}}{_ROWS}\\end{{supertabular}}\\end{{table}}",
            ["table 1: 译The settings.", *(f"  {x}" for x in _ROW_LINES)],
            id="inside a float",
        ),
    ],
)
def test_tables_that_break_across_pages_read_as_one_table(
    tmp_path: Path, table: str, shown: list[str]
) -> None:
    lines = _lines(tmp_path, f"{LONG}\n\n{table}\n\nSee Table~\\ref{{tab:a}}.")
    assert lines[1:] == [*shown, "EN See <Table 1>."]


def test_long_tables_without_a_caption_still_take_a_number(tmp_path: Path) -> None:
    def table(rows: str, name: str = "longtable") -> str:
        return f"\\begin{{{name}}}{{ll}}{rows}\\end{{{name}}}\n\n"

    body = (
        table(_ROWS)
        + table(_ROWS, name="longtable*")
        + f"{{\\def\\LTcaptype{{none}} % not counted\n{table(_ROWS)}}}"
        + table(f"\\caption{{The settings.}}\\\\{_ROWS}")
    )
    assert _lines(tmp_path, body) == [
        *(_ROW_LINES * 3),
        "table 2: 译The settings.",
        *(f"  {x}" for x in _ROW_LINES),
    ]


def test_captions_sharing_a_float_keep_their_own_content(tmp_path: Path) -> None:
    def table(cell: str) -> str:
        return f"\\begin{{tabular}}{{l}}{cell}\\\\\\end{{tabular}}"

    above, below = "\\caption{Caption above it.}", "\\caption{Caption below it.}"
    write_paper(tmp_path, "")
    (tmp_path / "base" / "a.png").write_bytes(b"\x89PNG")
    body = (
        f"\\begin{{table}}{above}{table('one')}{above}{table('two')}\\end{{table}}\n"
        f"\\begin{{table}}{table('one')}{below}{table('two')}{below}\\end{{table}}\n"
        f"\\begin{{figure}}\\includegraphics{{a.png}}{below}"
        f"\\captionof{{table}}{{Caption above it.}}{table('three')}\\end{{figure}}"
    )
    assert _lines(tmp_path, body, "\\usepackage{caption,graphicx}") == [
        "table 1: 译Caption above it.",
        "  one",
        "table 2: 译Caption above it.",
        "  two",
        "table 3: 译Caption below it.",
        "  one",
        "table 4: 译Caption below it.",
        "  two",
        "figure 1: 译Caption below it.",
        "  a.png",
        "table 5: 译Caption above it.",
        "  three",
    ]


def test_float_types_added_by_the_paper_do_not_count_as_figures(
    tmp_path: Path,
) -> None:
    lines = _lines(
        tmp_path,
        f"{LONG} See \\cref{{p:a}}.\n\n"
        "\\begin{prompt}[t]\\caption{The words we sent.}\\label{p:a}"
        f"\\begin{{quote}}{LONG}\\end{{quote}}\\end{{prompt}}\n\n"
        "\\begin{minipage}{5cm}\\captionsetup{type=scheme}\\includegraphics{a}"
        "\\caption{The steps of the method.}\\end{minipage}\n\n"
        "\\begin{figure}\\includegraphics{a}\\caption{A picture of it.}\\end{figure}",
        "\\usepackage{caption,cleveref}\\newfloat{prompt}{t}{lop}",
        a_png="PNG",
    )
    assert lines == [
        f"译{LONG} See <Prompt 1>.",
        *("Prompt 1: 译The words we sent.", "  quote", f"    译{LONG}"),
        *("Scheme 1: 译The steps of the method.", "  a.png"),
        *("figure 1: 译A picture of it.", "  a.png"),
    ]


def _named(folder: Path, naming: str, env: str) -> tuple[str, dict[str, Any]]:
    r"""（正文里 ``\cref`` 显示的，被引用的那块）；``naming`` 写在导言区。"""
    body = rf"\caption{{What we sent.}}\label{{x}}{LONG}"
    if env == "lstlisting":
        body = "[caption={What we sent.},label=x]\nPlease sort.\n"
    document = read_paper(
        folder,
        rf"{LONG} See \cref{{x}}." + "\n\n" + rf"\begin{{{env}}}{body}\end{{{env}}}",
        rf"\usepackage{{caption,cleveref,listings,newfloat}}{naming}",
    )
    text, block = document["blocks"]
    return said(text["text"]).partition("See ")[2], block


@pytest.mark.parametrize(
    ("naming", "env", "name"),
    [
        (r"\renewcommand{\lstlistingname}{Prompt}", "lstlisting", "Prompt"),
        (r"\floatname{algorithm}{Procedure}", "algorithm", "Procedure"),
        (r"\SetAlgorithmName{Protocol}{protocol}{}", "algorithm", "Protocol"),
        (r"\captionsetup[table]{font={small},name={Data Card}}", "table", "Data Card"),
        (r"\newfloat{prompt}{t}{lop}\floatname{prompt}{Input}", "prompt", "Input"),
        (r"\DeclareCaptionType[within=none]{prompt}[Input]", "prompt", "Input"),
        (r"\DeclareFloatingEnvironment[name=Input]{prompt}", "prompt", "Input"),
    ],
)
def test_captions_and_references_use_the_name_given_by_the_paper(
    tmp_path: Path, naming: str, env: str, name: str
) -> None:
    ref, block = _named(tmp_path, naming, env)
    assert ref == f"<{name} 1>."
    assert (block["name"], block["number"]) == ({"en": name, "zh": name}, "1")


@pytest.mark.parametrize(
    ("naming", "env", "ref"),
    [
        (r"\renewcommand{\figurename}{Fig.}", "figure", "<图1>."),
        (r"\def\tablename{TABLE}\captionsetup{name=Fig.}", "table", "<表1>."),
        (r"\renewcommand{\figurename}{\small Figure}", "figure", "<图1>."),
    ],
)
def test_other_spellings_of_figure_and_table_are_no_new_names(
    tmp_path: Path, naming: str, env: str, ref: str
) -> None:
    shown, block = _named(tmp_path, naming, env)
    assert shown == ref
    assert "name" not in block


def test_a_new_name_for_captions_holds_from_there_on(tmp_path: Path) -> None:
    figure = r"\begin{figure}%s\caption{A picture.}\end{figure}" + "\n"
    lines = _lines(
        tmp_path,
        figure % r"\captionsetup{name=Box}"
        + figure % ""
        + r"\extended "
        + figure % ""
        + r"\renewcommand\figurename{Figure}"
        + figure % "",
        r"\usepackage{caption}\newcommand{\extended}{\setcounter{figure}{0}"
        r"\renewcommand{\figurename}{Extended Data Figure}}",
    )
    names = [line.partition(":")[0] for line in lines]
    assert names == ["Box 1", "figure 2", "扩展数据图 1", "figure 2"]


_OPENING = "\\includegraphics{a}\\captionof{figure}{What it does.}\\label{fig:a}"


@pytest.mark.parametrize(
    ("preamble", "opening"),
    [
        pytest.param(
            f"\\makeatletter\\renewcommand{{\\@maketitle}}{{\\@title {_OPENING}}}",
            "\\maketitle",
            id="in the title block",
        ),
        pytest.param(
            f"\\teaser{{{_OPENING.replace('captionof{figure}', 'caption')}}}",
            "\\maketitle",
            id="in a command of the template",
        ),
        pytest.param(
            "",
            f"\\twocolumn[{{\\maketitle\\begin{{center}}{_OPENING}\\end{{center}}}}]",
            id="above both columns",
        ),
    ],
)
def test_a_figure_set_with_the_title_opens_the_page(
    tmp_path: Path, preamble: str, opening: str
) -> None:
    lines = _lines(
        tmp_path,
        f"{opening}\\begin{{abstract}}{LONG}\\end{{abstract}}\\section{{Method}}\n"
        f"{LONG} See Figure~\\ref{{fig:a}}.\n\n"
        "\\begin{figure}\\includegraphics{a}\\caption{A later picture.}\\end{figure}",
        f"\\usepackage{{caption}}\\title{{A Title}}{preamble}",
        a_png="PNG",
    )
    assert lines == [
        *("figure 1: EN What it does.", "  a.png"),
        *("abstract", f"  译{LONG}"),
        *("# 1 译Method", f"译{LONG} See <Figure 1>."),
        *("figure 2: 译A later picture.", "  a.png"),
    ]


def test_restyled_floats_still_hide_their_placement(tmp_path: Path) -> None:
    lines = _lines(
        tmp_path,
        "\\begin{table}[!ht]\\caption{A table with a placement.}"
        "\\begin{tabular}{l}one\\\\\\end{tabular}\\end{table}",
        "\\makeatletter\\renewenvironment{table}{\\@float{table}}{\\end@float}",
    )
    assert lines == ["table 1: 译A table with a placement.", "  one"]


def test_table_captions_outside_floats_still_show(tmp_path: Path) -> None:
    lines = _lines(
        tmp_path,
        f"{LONG}\n\n\\begin{{center}}\\captionof{{table}}{{A table set by hand.}}\n"
        "\\begin{tabular}{ll}a & b\\\\\\end{tabular}\\end{center}",
        "\\usepackage{caption}",
    )
    assert lines[1:] == ["table 1: 译A table set by hand.", "  a | b"]


_HAND_PICTURE = "\\includegraphics{a}\\captionof{figure}{A picture set by hand.}"
_HAND_TABLE = (
    "\\captionof{table}{A table set by hand.}"
    "\\begin{tabular}{ll}a & b\\\\\\end{tabular}"
)
_PICTURE_LINES = ["figure 1: 译A picture set by hand.", "  a.png"]
_TABLE_LINES = ["table 1: 译A table set by hand.", "  a | b"]


def _box(content: str) -> str:
    return f"\\begin{{minipage}}{{.5\\textwidth}}{content}\\end{{minipage}}"


@pytest.mark.parametrize(
    ("body", "shown"),
    [
        pytest.param(
            f"\\begin{{center}}{_box(_HAND_PICTURE)}{_box(_HAND_TABLE)}\\end{{center}}",
            [*_PICTURE_LINES, *_TABLE_LINES],
            id="two boxes side by side",
        ),
        pytest.param(
            f"\\begin{{center}}{_HAND_PICTURE}\n\n{_HAND_TABLE}\\end{{center}}",
            [*_PICTURE_LINES, *_TABLE_LINES],
            id="two captions in one box",
        ),
        pytest.param(
            f"\\begin{{center}}\\begin{{tabular}}{{cc}}{_box(_HAND_PICTURE)}"
            f"&{_box(_HAND_TABLE)}\\end{{tabular}}\\end{{center}}",
            [*_PICTURE_LINES, *_TABLE_LINES],
            id="cells of a layout table",
        ),
        pytest.param(
            f"\\begin{{itemize}}\\item {LONG}\\begin{{center}}{_HAND_TABLE}"
            f"\\end{{center}}\\item {LONG}\\end{{itemize}}",
            ["-", f"  译{LONG}", *(f"  {x}" for x in _TABLE_LINES), "-", f"  译{LONG}"],
            id="item of a list",
        ),
    ],
)
def test_floats_set_by_hand_show_once_at_any_depth(
    tmp_path: Path, body: str, shown: list[str]
) -> None:
    assert _lines(tmp_path, body, "\\usepackage{caption}", a_png="PNG") == shown


@pytest.mark.parametrize(
    ("body", "shown"),
    [
        pytest.param(
            f"\\begin{{multicols}}{{2}}{LONG}\n\n{_HAND_PICTURE}\n\n{LONG}\n\n"
            f"{_HAND_TABLE}\n\n{LONG}\\end{{multicols}}",
            [
                *(f"译{LONG}", *_PICTURE_LINES, f"译{LONG}"),
                *("table 1: 译A table set by hand.", "a | b", f"译{LONG}"),
            ],
            id="columns",
        ),
        pytest.param(
            f"\\begin{{itemize}}\\item {LONG}\n{_HAND_PICTURE}\n"
            f"\\item {LONG}\\end{{itemize}}",
            [
                "-",
                f"  译{LONG}",
                *(f"  {x}" for x in _PICTURE_LINES),
                "-",
                f"  译{LONG}",
            ],
            id="items of a list",
        ),
        pytest.param(
            f"{LONG}\n{_HAND_PICTURE}\n{LONG}",
            [f"译{LONG} 译{LONG}", *_PICTURE_LINES],
            id="middle of a paragraph",
        ),
        pytest.param(
            f"\\begin{{tcolorbox}}{LONG}\n\n{_HAND_PICTURE}\\end{{tcolorbox}}",
            ["box", f"  译{LONG}", *(f"  {x}" for x in _PICTURE_LINES)],
            id="framed box",
        ),
    ],
)
def test_floats_set_by_hand_leave_the_text_around_them_alone(
    tmp_path: Path, body: str, shown: list[str]
) -> None:
    preamble = "\\usepackage{caption,multicol,tcolorbox}"
    assert _lines(tmp_path, body, preamble, a_png="PNG") == shown


@pytest.mark.parametrize(
    "inner",
    [
        "\\begin{{algorithm}}\\caption{{{0}}}{1}\\end{{algorithm}}",
        "\\captionsetup{{type=algorithm}}\\caption{{{0}}}{1}",
    ],
)
def test_captions_inside_another_float_are_not_repeated(
    tmp_path: Path, inner: str
) -> None:
    code = "\\begin{algorithmic}\\State $x$\\end{algorithmic}"
    boxes = [_box(inner.format(f"Counting {way}", code)) for way in ("up", "down")]
    lines = _lines(
        tmp_path,
        f"\\begin{{figure}}{''.join(boxes)}\\end{{figure}}",
        "\\usepackage{caption,algorithm,algpseudocode}",
    )
    assert lines == [
        "algorithm 1: 译Counting up",
        "  $x$",
        "algorithm 2: 译Counting down",
        "  $x$",
    ]


_PSEUDOCODE = (
    "\\begin{algorithmic}[1]\\For{$i<n$}\\State $x \\gets i$\\EndFor"
    "\\State \\Return $x$\\end{algorithmic}"
)


@pytest.mark.parametrize(
    ("package", "code"),
    [
        ("algpseudocode", _PSEUDOCODE),
        ("algorithm2e", "\\For{$i<n$}{$x \\gets i$\\;}\\Return $x$\\;"),
    ],
)
def test_pseudocode_reads_line_by_line(tmp_path: Path, package: str, code: str) -> None:
    lines = _lines(
        tmp_path,
        f"\\begin{{algorithm}}\\caption{{Counting upwards}}{code}\\end{{algorithm}}",
        f"\\usepackage{{{package}}}",
    )
    assert lines[0] == "algorithm 1: 译Counting upwards"
    assert [line.strip() for line in lines[1:3]] == ["*for* $i<n$ *do*", "$x \\gets i$"]
    assert lines[2].startswith("    ")
    assert lines[-1].strip() == "*return* $x$"


# -------------------------------------------------------------- 读不完的论文


#: 六层命令，每层把下一层写七遍。
_NESTED = r"\newcommand{\mf}{x\% }" + "".join(
    rf"\newcommand{{\m{level}}}{{{rf'\m{following} ' * 7}}}"
    for level, following in pairwise("abcdef")
)
#: 三步各 0.2 秒，外加收尾。
_IN_TIME = 1.5


@pytest.mark.parametrize(
    "body",
    [
        r"\ma" "\n\n" * 300,
        r"\open{ " * 30_000,
        r"\title{ " * 30_000,
        "\\begin{itemize}"
        + r"\item \begin{center}x\end{center}" * 3000
        + "\\end{itemize}",
        r"\includegraphics{a}" "\n\n" * 2000,
        r"\input{notes}" * 5000,
    ],
    ids=["commands", "open arguments", "open titles", "list", "pictures", "files"],
)
def test_sources_without_an_end_are_given_up_in_time(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, body: str
) -> None:
    preamble = _NESTED + r"\newcommand{\open}[1]{#1}"
    notes = "% nothing but a comment\n" * 5000
    row = write_paper(tmp_path, body, preamble, a_png="", notes_tex=notes)
    monkeypatch.setattr(limits, "SECONDS", 0.2)
    start = thread_time()
    with pytest.raises(TooComplexError, match="没能排完"):  # noqa: PT012 -- 三步都算
        paper = open_paper(tmp_path, row, ())
        assert paper is not None
        build_catalog(paper, None)
        build_document(paper, {}, {})
    assert thread_time() - start < _IN_TIME


# -------------------------------------------------------------- 写错的数字


#: 位数多得 Python 不肯转换。
_HUGE = "9" * 5000


@pytest.mark.parametrize(
    "odd",
    [
        rf"\setcounter{{section}}{{{_HUGE}}}\addtocounter{{section}}{{-{_HUGE}}}",
        rf"\begin{{enumerate}}[start={_HUGE}]\item One.\end{{enumerate}}",
        (
            rf"\begin{{tabular}}{{*{{{_HUGE}}}{{c}}}}\multirow{{{_HUGE}}}{{*}}{{a}} & b\\ "
            rf"\cmidrule{{1-{_HUGE}}} \multicolumn{{{_HUGE}}}{{c}}{{d}}\end{{tabular}}"
        ),
        rf"\includegraphics[page={_HUGE},width=1.2.3cm]{{a}}",
        r"\includegraphics[height=1..2em]{a}",
        rf"\ding{{{_HUGE}}}\ding{{²}}",
        rf"\newcommand{{\one}}[{_HUGE}]{{}}\newcommand{{\two}}[²]{{}}",
        rf"\newenvironment{{one}}[{_HUGE}]{{}}{{}}\newenvironment{{two}}[²]{{}}{{}}",
    ],
    ids=[
        "counter",
        "list",
        "table",
        "picture",
        "icon",
        "symbol",
        "command",
        "environment",
    ],
)
def test_numbers_that_make_no_sense_do_not_hide_the_paper(
    tmp_path: Path, odd: str
) -> None:
    lines = _lines(tmp_path, f"{odd}\n\n{LONG}", a_png="")
    assert lines[-1].endswith(LONG)


def test_counts_too_large_for_roman_numerals_are_shown_as_digits(
    tmp_path: Path,
) -> None:
    lines = _lines(
        tmp_path,
        r"\renewcommand{\thesection}{\Roman{section}}\setcounter{section}{3998}"
        "\n\\section{Last}\n\\section{Next}",
    )
    assert lines == ["# MMMCMXCIX 译Last", "# 4000 译Next"]


def test_blocks_keep_their_ids_when_others_come_and_go(tmp_path: Path) -> None:
    body = (
        "\\begin{figure}\\includegraphics{a}\\caption{A picture.}\\end{figure}\n\n"
        f"\\begin{{itemize}}\\item {LONG}\\end{{itemize}}"
    )
    bare, drawn = tmp_path / "bare", tmp_path / "drawn"
    write_paper(drawn, "")
    (drawn / "base" / "a.png").write_bytes(b"\x89PNG")
    before, after = (
        {
            block["type"]: block["id"]
            for block in walk(read_paper(folder, body)["blocks"])
        }
        for folder in (bare, drawn)
    )
    assert list(after) == ["float", "images", "list", "item", "para"]
    assert len(set(after.values())) == len(after)
    del after["images"]
    assert before == after


# -------------------------------------------------------------- 接口


def test_the_endpoint_serves_the_published_translation(client: TestClient) -> None:
    tid = publish_paper(client, f"\\section{{One}}\n{LONG}")
    response = client.get(f"/api/task/{tid}/reading")
    assert response.status_code == HTTPStatus.OK
    document = response.json()
    assert document["published"] == "2026-09"
    assert sketch(document["blocks"]) == ["# 1 译One", f"译{LONG}"]


@pytest.mark.parametrize(
    ("body", "seconds", "reason"),
    [
        (LONG, 0, "没能排完"),
        (rf"{LONG} {r'\textbf{' * 400}x{'}' * 400}", 10, "套得太深"),
        (rf"{r'\begin{quote}' * 400}{LONG}{r'\end{quote}' * 400}", 10, "套得太深"),
    ],
    ids=["too long", "nested commands", "nested environments"],
)
def test_a_paper_that_cannot_be_read_says_why(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    body: str,
    seconds: float,
    reason: str,
) -> None:
    tid, other = publish_paper(client, body), publish_paper(client, LONG)
    with monkeypatch.context() as patch:
        patch.setattr(limits, "SECONDS", seconds)
        first = client.get(f"/api/task/{tid}/reading")
    assert first.status_code == HTTPStatus.UNPROCESSABLE_ENTITY
    assert reason in first.json()["detail"]
    again = client.get(f"/api/task/{tid}/reading")
    assert again.json() == first.json()  # 记得读不完，不再从头试一遍
    assert client.get(f"/api/task/{other}/reading").status_code == HTTPStatus.OK


def test_the_reader_offers_reflowing_only_with_source(client: TestClient) -> None:
    tid = publish_paper(client, LONG)
    url = f"/api/task/{tid}/reader"
    assert client.get(url).json()["reflow"] is True
    shutil.rmtree(client.app.state.data_dir / "tasks" / tid / "base")
    assert client.get(url).json()["reflow"] is False


def test_papers_without_source_have_no_document(client: TestClient) -> None:
    new = partial(mk_task_row, client.app.state.store, kind="upload_pdf")
    tid = store_call(client, new)["id"]
    response = client.get(f"/api/task/{tid}/reading")
    assert response.status_code == HTTPStatus.NOT_FOUND
    assert response.json()["code"] == "no_latex_source"
