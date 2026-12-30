r"""论文源码还原：线性视图、编号与行内片段。"""

from __future__ import annotations

import re
from time import thread_time
from typing import TYPE_CHECKING

import pytest
from _locked import lock

from texlate.core.fs import UnreadableError
from texlate.server.reading import source as source_mod
from texlate.server.reading.inline import InlineReader, plain
from texlate.server.reading.macros import expand, read_macros
from texlate.server.reading.naming import Label
from texlate.server.reading.outline import Outline, read_outline
from texlate.server.reading.source import PaperSource, load_source

if TYPE_CHECKING:
    from pathlib import Path


def _source(
    root: Path, body: str, preamble: str = "", cls: str = "{article}", **files: str
) -> PaperSource:
    for name, text in files.items():
        path = root / f"{name}.tex"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    (root / "main.tex").write_text(
        f"\\documentclass{cls}\n{preamble}\n"
        f"\\begin{{document}}\n{body}\n\\end{{document}}\n",
        encoding="utf-8",
    )
    source = load_source(root, "main.tex")
    assert source is not None
    return source


def _outline(
    root: Path, body: str, preamble: str = "", cls: str = "{article}"
) -> Outline:
    return read_outline(_source(root, body, preamble, cls))


def _number(outline: Outline, key: str) -> str:
    return outline.labels[key].number


# -------------------------------------------------------------- 线性视图


def test_included_files_are_read_in_place_and_offsets_round_trip(
    tmp_path: Path,
) -> None:
    source = _source(
        tmp_path, "before \\input{intro} after", intro="one \\input{deep}", deep="two"
    )
    body = source.text[source.body : source.end]
    assert body.split() == ["before", "one", "two", "after"]
    at = source.locate("deep.tex", 1)
    assert at is not None
    assert source.text[at] == "w"
    assert source.origin(at) == ("deep.tex", 1)
    assert source.locate("missing.tex", 0) is None


@pytest.mark.parametrize("name", ["../secret", "/etc/passwd", "main"])
def test_inputs_outside_the_source_or_in_a_loop_are_ignored(
    tmp_path: Path, name: str
) -> None:
    root = tmp_path / "base"
    root.mkdir()
    (tmp_path / "secret.tex").write_text("SECRET", encoding="utf-8")
    source = _source(root, f"body \\input{{{name}}} end")
    assert source.files == {"main.tex"}
    assert "SECRET" not in source.text


def test_symlinked_input_cannot_leave_the_source(tmp_path: Path) -> None:
    root = tmp_path / "base"
    root.mkdir()
    (tmp_path / "secret.tex").write_text("SECRET", encoding="utf-8")
    (root / "link.tex").symlink_to(tmp_path / "secret.tex")
    assert "SECRET" not in _source(root, "\\input{link}").text


def test_a_file_that_cannot_be_read_right_now_is_not_skipped_like_a_missing_one(
    tmp_path: Path,
) -> None:
    source = _source(tmp_path, "one \\input{more} \\input{gone}", more="two")
    assert "two" in source.text
    lock(tmp_path / "more.tex")
    with pytest.raises(UnreadableError):
        load_source(tmp_path, "main.tex")


def test_only_branches_known_to_be_off_are_hidden(tmp_path: Path) -> None:
    source = _source(
        tmp_path,
        "\\iffalse gone \\fi \\ifdraft draft \\else final \\fi"
        " \\ifunknown both \\else sides \\fi",
        "\\newif\\ifdraft \\draftfalse",
    )
    words = source.view[source.body : source.end].split()
    assert {"gone", "draft"}.isdisjoint(words)
    assert {"final", "both", "sides"} <= set(words)


def test_commands_hiding_structure_are_expanded_in_place(tmp_path: Path) -> None:
    preamble = (
        r"\newcommand{\be}{\begin{equation}}\newcommand{\ee}{\end{equation}}"
        r"\newcommand{\say}[1]{\begin{quote}\emph{#1}\end{quote}}"
        r"\newcommand{\sys}{Omni}"
    )
    body = r"\be x=1 \ee \say{We use \sys.} Done."
    source = _source(tmp_path, body, preamble)
    assert source.view[source.body : source.end].strip() == (
        r"\begin{equation} x=1 \end{equation}"
        r" \begin{quote}\emph{We use \sys.}\end{quote} Done."
    )
    text = (tmp_path / "main.tex").read_text(encoding="utf-8")
    for words in ("x=1", "We use", "Done."):
        at = source.locate("main.tex", text.index(words))
        assert at is not None
        assert source.text[at:].startswith(words)
        assert source.origin(at) == ("main.tex", text.index(words))
    call = text.index(r"\say{We")
    span = source.span("main.tex", call, text.index(" Done."))
    assert span is not None
    assert source.text[slice(*span)] == r"\begin{quote}\emph{We use \sys.}\end{quote}"


def test_structure_is_expanded_only_until_the_source_gets_too_long(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(source_mod, "MAX_CHARS", limit := 3000)
    quote = r"\begin{quote}" + "Words. " * 20 + r"\end{quote}"
    source = _source(tmp_path, r"\said " * 40, rf"\newcommand{{\said}}{{{quote}}}")
    body = source.view[source.body : source.end]
    assert len(source.view) <= limit
    expanded = body.count(r"\begin{quote}")
    assert (expanded > 0, expanded + body.count(r"\said")) == (True, 40)


def test_inline_literals_are_shown_but_not_searched(tmp_path: Path) -> None:
    body = r"run \verb|a % \ref{b}| now"
    source = _source(tmp_path, body)
    assert source.shown[source.body : source.end].strip() == body
    assert r"\ref" not in source.view


def test_only_real_blank_lines_separate_paragraphs(tmp_path: Path) -> None:
    body = (
        "one % note\n% whole line\ntwo\n\\iffalse\n\nold\n\\fi\nthree\n%\n\n"
        "four % note\n \nfive"
    )
    source = _source(tmp_path, body)
    shown = source.shown[source.body : source.end]
    assert [part.split() for part in re.split(r"\n\s*\n", shown.strip())] == [
        ["one", "two", "three"],
        ["four"],
        ["five"],
    ]


def test_verbatim_keeps_its_edges_but_hides_its_content(tmp_path: Path) -> None:
    source = _source(
        tmp_path,
        "\\begin{lstlisting}[language=C]\n\\section{no}\n\\end{lstlisting}",
    )
    assert "\\begin{lstlisting}[language=C]" in source.view
    assert "\\section" not in source.view
    assert len(source.view) == len(source.text)


# -------------------------------------------------------------- 编号


def test_sections_equations_and_floats_are_numbered_like_latex(tmp_path: Path) -> None:
    outline = _outline(
        tmp_path,
        r"""
\section{A}\label{a}\subsection{B}\label{b}\section*{Star}
\begin{equation}x\label{e1}\end{equation}
\begin{align}x\label{e2}\\y\nonumber\\z\label{e3}\end{align}
\begin{subequations}\begin{align}p\label{s1}\\q\label{s2}\end{align}\end{subequations}
\begin{equation}x\label{e4}\tag{M}\end{equation}
\begin{figure}\caption{One}\label{f1}\end{figure}
\begin{table}\caption{T}\label{t1}\end{table}
\appendix
\section{C}\label{c}\begin{figure}\caption{Two}\label{f2}\end{figure}
""",
    )
    wanted = {"a": "1", "b": "1.1", "e1": "1", "e2": "2", "e3": "3", "e4": "M"}
    wanted |= {"s1": "4a", "s2": "4b", "f1": "1", "t1": "1", "c": "A", "f2": "2"}
    assert {key: _number(outline, key) for key in wanted} == wanted
    assert [(h.level, h.number) for h in outline.headings] == [
        (1, "1"),
        (2, "1.1"),
        (1, ""),
        (1, "A"),
    ]


@pytest.mark.parametrize(
    ("cls", "numbers"),
    [
        ("[conference]{IEEEtran}", ["I", "I-A", "I-A1", "I", "A"]),
        ("[journal, compsoc]{IEEEtran}", ["1", "1.1", "1.1.1", "1", "A"]),
        ("[aps,prd]{revtex4-2}", ["I", "I A", "I A 1", "I", "A"]),
        ("[runningheads]{llncs}", ["1", "1.1", "1.1", "1", "A"]),
    ],
)
def test_sections_and_tables_are_numbered_like_the_document_class(
    tmp_path: Path, cls: str, numbers: list[str]
) -> None:
    outline = _outline(
        tmp_path,
        r"\section{A}\label{a}\subsection{B}\label{b}\subsubsection{C}\label{c}"
        r"\begin{table}\caption{T}\label{t}\end{table}\appendix\section{D}\label{d}",
        cls=cls,
    )
    assert [_number(outline, key) for key in "abctd"] == numbers
    assert [outline.labels[key].name for key in "ad"] == ["", "Appendix"]


@pytest.mark.parametrize(
    ("cls", "numbers"),
    [
        ("{book}", "1 1.1 1.1.1 1.1.1 1.1 1.1 2 2.1 2.1 A A.1 A.1"),
        ("[12pt]{scrreprt}", "1 1.1 1.1.1 1.1.1 1.1 1.1 2 2.1 2.1 A A.1 A.1"),
        ("{memoir}", "1 1.1 1.1 1.1 1.1 1.1 2 2.1 2.1 A A.1 A.1"),
        ("{amsbook}", "1 1 1.1 1.1.1 1 1 2 1 2 A 1 3"),
    ],
)
def test_books_are_numbered_by_chapter(tmp_path: Path, cls: str, numbers: str) -> None:
    formula = r"\begin{{equation}}x\label{{{}}}\end{{equation}}".format
    outline = _outline(
        tmp_path,
        r"\chapter{A}\label{a}\section{B}\label{b}\subsection{C}\label{c}"
        r"\subsubsection{D}\label{d}\begin{figure}\caption{E}\label{e}\end{figure}"
        rf"{formula('f')}\chapter{{G}}\label{{g}}\section{{H}}\label{{h}}{formula('i')}"
        rf"\appendix\chapter{{J}}\label{{j}}\section{{K}}\label{{k}}{formula('l')}",
        cls=cls,
    )
    assert [_number(outline, key) for key in "abcdefghijkl"] == numbers.split()
    names = [outline.labels[key].name for key in "agj"]
    assert names == ["Chapter", "Chapter", "Appendix"]


@pytest.mark.parametrize(
    ("cls", "numbers"),
    [
        ("{acmart}", ["1.1", "1.2", "1.3"]),
        ("{llncs}", ["1", "1", "1"]),
        ("[envcountsame]{llncs}", ["1", "2", "3"]),
        ("[envcountsect]{llncs}", ["1.1", "1.1", "1.1"]),
        ("{jmlr}", ["1", "2", "1"]),
    ],
)
def test_theorems_defined_by_the_document_class_are_known(
    tmp_path: Path, cls: str, numbers: list[str]
) -> None:
    names = "theorem", "lemma", "example"
    body = "".join(rf"\begin{{{n}}}\label{{{n}}}x\end{{{n}}}" for n in names)
    outline = _outline(tmp_path, rf"\section{{A}}{body}", cls=cls)
    assert [_number(outline, name) for name in names] == numbers
    assert outline.labels["lemma"].name == "Lemma"


@pytest.mark.parametrize(
    ("preamble", "cls", "numbers"),
    [
        (r"\setcounter{secnumdepth}{1}", "{article}", ["1", "", ""]),
        ("", "[aps,prl]{revtex4-2}", ["", "", ""]),
    ],
)
def test_sections_below_the_chosen_depth_have_no_number(
    tmp_path: Path, preamble: str, cls: str, numbers: list[str]
) -> None:
    body = r"\section{A}\subsection{B}\subsubsection{C}"
    outline = _outline(tmp_path, body, preamble, cls)
    assert [heading.number for heading in outline.headings] == numbers


def test_counter_settings_change_the_shown_number(tmp_path: Path) -> None:
    outline = _outline(
        tmp_path,
        r"""
\section{A}\begin{equation}x\label{e}\end{equation}
\begin{theorem}t\label{t}\end{theorem}\begin{lemma}l\label{l}\end{lemma}
\begin{figure}\caption{One}\label{f}\end{figure}
""",
        r"""
\numberwithin{equation}{section}\newtheorem{theorem}{Theorem}[section]
\newtheorem{lemma}[theorem]{Lemma}\renewcommand*{\thefigure}{S\arabic{figure}}
""",
    )
    numbers = [_number(outline, key) for key in "etlf"]
    assert numbers == ["1.1", "1.1", "1.2", "S1"]
    assert outline.labels["l"].name == "Lemma"


@pytest.mark.parametrize(
    ("settings", "numbers"),
    [
        ("", ["1", "2", "3"]),
        (r"\counterwithin{equation}{section}", ["1.1", "1.2", "2.1"]),
        (r"\counterwithin*{equation}{section}", ["1", "2", "1"]),
        (r"\makeatletter\@addtoreset{equation}{section}\makeatother", ["1", "2", "1"]),
        (
            r"\numberwithin{equation}{section}\counterwithout{equation}{section}",
            ["1", "2", "3"],
        ),
        (
            r"\numberwithin{equation}{section}\counterwithout*{equation}{section}",
            ["1.1", "1.2", "2.3"],
        ),
    ],
)
def test_formulas_are_counted_anew_only_when_the_paper_says_so(
    tmp_path: Path, settings: str, numbers: list[str]
) -> None:
    a, b, c = (rf"\begin{{equation}}x\label{{{k}}}\end{{equation}}" for k in "abc")
    outline = _outline(
        tmp_path, rf"\section{{A}}{a}{b}\section{{B}}{c}", preamble=settings
    )
    assert [_number(outline, key) for key in "abc"] == numbers


@pytest.mark.parametrize("in_text", [False, True])
@pytest.mark.parametrize(
    ("definition", "start"),
    [
        (r"\newcommand{\supplement}{%s}", r"\supplement"),
        (r"\def\supplement{\section*{Supplement}%s}", r"\supplement"),
        (r"\let\old\appendix\renewcommand{\appendix}{\old%s}", r"\appendix"),
        (r"\newcommand{\more}{\clearpage\supplement}\def\supplement{%s}", r"\more"),
    ],
)
def test_numbering_set_by_a_command_starts_where_it_is_used(
    tmp_path: Path, definition: str, start: str, *, in_text: bool
) -> None:
    change = r"\setcounter{figure}{0}\renewcommand{\thefigure}{S\arabic{figure}}"
    definition = definition.replace("%s", change)
    a, b, c = (
        rf"\begin{{figure}}\caption{{X}}\label{{{key}}}\end{{figure}}" for key in "abc"
    )
    body = f"{definition if in_text else ''}{a}{start}{b}{c}"
    outline = _outline(tmp_path, body, "" if in_text else definition)
    assert [_number(outline, key) for key in "abc"] == ["1", "S1", "S2"]


def test_definitions_in_the_text_are_not_part_of_it(tmp_path: Path) -> None:
    r"""老论文常在正文开头定义 ``\be`` 与 ``\ee``，里面的公式和标题不能算数。"""
    outline = _outline(
        tmp_path,
        r"\newcommand{\be}{\begin{equation}}\newcommand{\ee}{\end{equation}}"
        r"\newcommand{\topic}[1]{\section{#1}\label{sec:#1}}"
        r"\topic{one}\be a\label{e}\ee",
    )
    assert [_number(outline, key) for key in ("sec:one", "e")] == ["1", "1"]
    assert len(outline.headings) == len(outline.root.children) == 1


@pytest.mark.parametrize(
    "panels",
    [
        (
            r"\begin{subfigure}{1in}\caption{a}\end{subfigure}"
            r"\begin{subfigure}{1in}\caption{b}\label{p}\end{subfigure}"
        ),
        r"\subfloat[a]{x}\subfloat[b\label{p}]{y}",
        r"\phantomsubcaption \phantomsubcaption\label{p}",
    ],
)
def test_panels_are_lettered_within_their_figure(tmp_path: Path, panels: str) -> None:
    outline = _outline(
        tmp_path,
        rf"\begin{{figure}}{panels}\caption{{One}}\label{{f}}\end{{figure}}"
        r"\begin{figure}\phantomsubcaption\label{q}\caption{Two}\end{figure}",
    )
    assert [_number(outline, key) for key in "pfq"] == ["1b", "1", "2a"]


def test_panels_below_the_caption_take_its_number(tmp_path: Path) -> None:
    panel = r"\begin{{subtable}}{{1in}}\caption{{x}}\label{{{}}}\end{{subtable}}"
    side = r"\begin{{minipage}}{{2in}}\caption{{x}}{}\end{{minipage}}"
    a, b, c, d = map(panel.format, "abcd")
    outline = _outline(
        tmp_path,
        rf"\begin{{table}}\caption{{One}}{a}{b}\end{{table}}"
        rf"\begin{{table}}{side.format(c)}{side.format(d)}\end{{table}}",
    )
    assert [_number(outline, key) for key in "abcd"] == ["1a", "1b", "2a", "3a"]
    assert {label.kind for label in outline.labels.values()} == {"table"}


def test_labels_written_by_a_command_of_the_paper_are_found(tmp_path: Path) -> None:
    outline = _outline(
        tmp_path,
        r"\begin{table}\caption{One}\renewcommand{\thesubtable}{\Alph{subtable}}"
        r"\begin{subtable}{1in}\head{first}{Easy}\end{subtable}"
        r"\begin{subtable}{1in}\head{second}{}\end{subtable}\end{table}"
        r"\begin{equation}a\eqlab{sum}\end{equation}\boxed{hidden}",
        r"\newcommand{\head}[2]{{\phantomsubcaption\label{#1}}\ifstrempty{#2}{}{(#2)}}"
        r"\newcommand{\eqlab}[1]{\label{eq:#1}}"
        r"\newcommand{\boxed}[1]{\ifx a#1\fi\refstepcounter{box}\label{#1}}",
    )
    wanted = {"first": "1A", "second": "1B", "eq:sum": "1"}
    assert "hidden" not in outline.labels
    assert {key: _number(outline, key) for key in wanted} == wanted


@pytest.mark.parametrize(
    ("body", "marks"),
    [
        pytest.param(
            r"\begin{enumerate}\setcounter{enumi}{3}\item x\item y\end{enumerate}",
            ["4.", "5."],
            id="count set by hand",
        ),
        pytest.param(
            r"\begin{enumerate}\item x\setcounter{kept}{\value{enumi}}\end{enumerate}"
            r"\begin{enumerate}\setcounter{enumi}{\value{kept}}\item y\end{enumerate}",
            ["1.", "2."],
            id="count kept in between",
        ),
        pytest.param(
            r"\begin{enumerate}\item x\item[own] y\item z\end{enumerate}",
            ["1.", "2."],
            id="item with its own label",
        ),
        pytest.param(
            r"\begin{enumerate}\item x\begin{itemize}\item -\end{itemize}"
            r"\begin{enumerate}\item y\end{enumerate}\item z\end{enumerate}",
            ["1.", "(a)", "2."],
            id="lists inside",
        ),
        pytest.param(
            r"\begin{enumerate}[label=(\roman*)]\item x\item y\end{enumerate}"
            r"\begin{enumerate}[resume*]\item z\end{enumerate}"
            r"\begin{enumerate}[resume]\item z\end{enumerate}"
            r"\begin{enumerate}\item z\end{enumerate}",
            ["(i)", "(ii)", "(iii)", "4.", "1."],
            id="continued",
        ),
        pytest.param(
            r"\begin{enumerate}\renewcommand{\labelenumi}{(\Roman{enumi})}"
            r"\item x\end{enumerate}\begin{enumerate}\item y\end{enumerate}",
            ["(I)", "1."],
            id="style of one list only",
        ),
        pytest.param(
            r"\section{A}\begin{enumerate}[label=\thesection.\arabic*:, start=2]"
            r"\item x\end{enumerate}\begin{enumerate}[(i), noitemsep, left=0pt]"
            r"\item y\end{enumerate}",
            ["1.2:", "(i)"],
            id="style in the options",
        ),
    ],
)
def test_list_items_are_numbered_like_latex(
    tmp_path: Path, body: str, marks: list[str]
) -> None:
    assert list(_outline(tmp_path, body).marks.values()) == marks


def test_labels_on_list_items_give_the_number_of_the_item(tmp_path: Path) -> None:
    outline = _outline(
        tmp_path,
        r"""
\section{A}
\begin{enumerate}\item x\item\label{second} y
\begin{enumerate}\item\label{inside} z\end{enumerate}\end{enumerate}
\begin{enumerate}[label=(\alph*)]\item\label{styled} x\end{enumerate}
\begin{enumerate}[label=(\alph*), ref=A\arabic*]\item\label{named} x\end{enumerate}
\begin{itemize}\item\label{bullet} x\end{itemize}\label{after}
""",
    )
    wanted = {"second": "2", "inside": "2a", "styled": "(a)", "named": "A1"}
    wanted |= {"bullet": "1", "after": "1"}
    assert {key: _number(outline, key) for key in wanted} == wanted


def test_numbering_set_inside_an_environment_ends_with_it(tmp_path: Path) -> None:
    outline = _outline(
        tmp_path,
        r"""
\section{A}
\begin{figure}\renewcommand{\thesubfigure}{\Alph{subfigure}}
\begin{subfigure}{1cm}\caption{a}\label{upper}\end{subfigure}\caption{A}\end{figure}
\begin{figure}
\begin{subfigure}{1cm}\caption{b}\label{lower}\end{subfigure}\caption{B}\end{figure}
\begin{appendices}\section{X}\label{inside}\end{appendices}
\section{C}\label{after}
""",
    )
    wanted = {"upper": "1A", "lower": "2a", "inside": "A", "after": "2"}
    assert {key: _number(outline, key) for key in wanted} == wanted


def test_of_two_labels_with_one_name_the_last_counts(tmp_path: Path) -> None:
    outline = _outline(
        tmp_path,
        r"\begin{figure}\caption{Old}\label{f}\end{figure}"
        r"\begin{figure}\caption{New}\label{f}\end{figure}"
        r"\begin{lstlisting}[caption={Old},label=c]x\end{lstlisting}"
        r"\begin{lstlisting}[caption={New},label=c]x\end{lstlisting}",
    )
    assert [_number(outline, key) for key in "fc"] == ["2", "2"]


def test_wrapped_algorithms_do_not_use_up_figure_numbers(tmp_path: Path) -> None:
    outline = _outline(
        tmp_path,
        r"\begin{breakablealgorithm}\caption{Steps}\end{breakablealgorithm}"
        r"\begin{figure}\caption{One}\label{f}\end{figure}",
        r"\newenvironment{breakablealgorithm}{\begin{center}"
        r"\refstepcounter{algorithm}}{\end{center}}",
    )
    assert _number(outline, "f") == "1"
    assert [c.kind for c in outline.captions] == ["algorithm", "figure"]


@pytest.mark.parametrize(
    ("options", "words"),
    [
        (r"style=x,caption={A \emph{prompt}.}, label={lst}", r"A \emph{prompt}."),
        ("label=lst, caption=Sums $a_{1,2}$ in C , style=x", "Sums $a_{1,2}$ in C"),
        ("caption={[Short]Long one.},label = lst", "Long one."),
    ],
)
def test_listing_options_carry_its_caption_and_label(
    tmp_path: Path, options: str, words: str
) -> None:
    source = _source(
        tmp_path,
        f"\\begin{{lstlisting}}[{options}]\n\\caption{{no}}\n\\end{{lstlisting}}",
    )
    outline = read_outline(source)
    assert outline.labels["lst"].kind == "listing"
    (caption,) = outline.captions
    assert source.text[caption.start : caption.end] == words


def test_only_listings_with_a_caption_are_numbered(tmp_path: Path) -> None:
    listing = "\\begin{lstlisting}[%s]\nx\n\\end{lstlisting}\n"
    outline = _outline(
        tmp_path,
        "\\section{A}\\section{B}"
        + listing % "title={hello.c},label=titled"
        + listing % "caption=First,label=first",
    )
    assert {key: _number(outline, key) for key in outline.labels} == {
        "titled": "2",
        "first": "1",
    }
    kinds = [outline.labels[key].kind for key in ("titled", "first")]
    assert kinds == ["section", "listing"]
    assert [caption.number for caption in outline.captions] == ["", "1"]


# -------------------------------------------------------------- 命令与行内片段


def test_macros_expand_with_optional_and_nested_arguments() -> None:
    macros = read_macros(
        r"\newcommand{\pair}[2][x]{(#1,#2)}\def\twice#1{#1#1}"
        r"\DeclareMathOperator*{\argmin}{arg\,min}\newcommand{\sys}{Omni\xspace}"
        r"\newcommand{\odd}[1]{\ifx#1a b\else c\fi}"
    )
    text = r"\pair{\twice{y}} \pair[a]{b} $\argmin_x$ \sys, \sys is \odd{a}"
    assert expand(text, macros) == (
        r"(x,yy) (a,b) $\operatorname*{arg\,min}_x$ Omni, Omni is \odd{a}"
    )


def test_arguments_may_end_at_a_marker_chosen_by_the_paper() -> None:
    macros = read_macros(r"\def\ket#1>{|#1)}\def\sum(#1, #2){#1+#2}\def\be#1\ee{[#1]}")
    text = r"\ket a> \sum (x,{y,z}) \be a\een \ee! \be open"
    assert expand(text, macros) == r"|a) x+{y,z} [a\een ]!  open"


def test_runaway_macros_stop_without_dropping_text() -> None:
    macros = read_macros(
        r"\newcommand{\a}{\a\a\b}\newcommand{\b}{\a}\newcommand{\sys}{Omni}"
        r"\newcommand{\copies}[1]{" + "#1" * 1000 + "}"
    )
    limit = 210_000
    for runaway in (r"\a", rf"\copies{{{'x' * 5000}}}"):
        text = expand(rf"First {runaway} and \sys{{}} last", macros)
        assert len(text) < limit
        assert (text[:6], text[-5:]) == ("First ", " last")
    long = "word " * 60_000
    assert expand(long + r"\sys", macros) == f"{long}Omni"


def test_long_runs_of_small_pieces_are_read_quickly() -> None:
    start = thread_time()
    (text,) = _read(r"a\% " * 10_000)
    assert text == ("a% " * 10_000).rstrip()
    assert thread_time() - start < 1


def _read(tex: str, lang: str = "en", **ph: str) -> list:
    table = {f"[[{key}]]": body for key, body in ph.items()}
    labels = {
        "f": Label("figure", "3", 0),
        "g": Label("figure", "5", 0),
        "p": Label("figure", "3a", 0, panel="a"),
        "s": Label("section", "2.1", 0),
        "app": Label("section", "B", 0, "Appendix"),
        "c": Label("section", "2", 0, "Chapter"),
        "r": Label("section", "I", 0, "Part"),
        "e": Label("equation", "7", 0),
        "l": Label("theorem", "4", 0, "Lemma"),
        "i": Label("item", "(b)", 0),
    }
    return InlineReader(labels=labels).read(tex, table, lang)


def test_inline_styles_math_and_symbols() -> None:
    parts = _read(r"\textbf{Bold \emph{both}} {\it old} $a_1$ ``q'' 5\% -- caf\'e")
    assert parts == [
        {"type": "strong", "children": ["Bold ", {"type": "em", "children": ["both"]}]},
        " ",
        {"type": "em", "children": ["old"]},
        " ",
        {"type": "math", "tex": "a_1"},
        " “q” 5% – café",
    ]


def test_citations_keep_keys_and_notes() -> None:
    (cite,) = _read(r"\citep[see][p.~3]{a, b}")
    assert cite["keys"] == ["a", "b"]
    assert cite["before"] == ["see"]
    assert cite["after"] == ["p.\u00a03"]


@pytest.mark.parametrize(
    ("tex", "lang", "shown"),
    [
        (r"\cref{f}", "en", "Figure 3"),
        (r"\cref{f}", "zh", "图3"),
        (r"Fig.~\ref{f}", "en", "Fig.\u00a03"),
        (r"图~\ref{f}", "zh", "图3"),
        (r"图 \cref{f}", "zh", "图3"),
        (r"第 \ref{s} 节", "zh", "第2.1节"),
        (r"\cref{s}", "zh", "第2.1节"),
        (r"\cref{app}", "zh", "附录B"),
        (r"\cref{c}", "en", "Chapter 2"),
        (r"\cref{c,s}", "zh", "第2章、第2.1节"),
        (r"第 \ref{c} 章", "zh", "第2章"),
        (r"\autoref{r}", "zh", "第I部分"),
        (r"\eqref{e}", "en", "(7)"),
        (r"\cref{e}", "zh", "式(7)"),
        (r"\Cref{l}", "zh", "引理4"),
        (r"\ref{i}", "en", "(b)"),
        (r"\cref{i}", "en", "Item (b)"),
        (r"\cref{i}", "zh", "第(b)项"),
        (r"\cref{p}", "en", "Figure 3a"),
        (r"\subref{p}", "en", "a"),
        (r"\subref*{p}", "zh", "a"),
        (r"\cref{f,g}", "en", "Figure 3, 5"),
        (r"\cref{f,s,g,app}", "en", "Figure 3, 5, Section 2.1, Appendix B"),
        (r"见图~\cref{f,s,g}", "zh", "图3、5、第2.1节"),
        (r"第~\cref{s,e}~节", "zh", "第2.1节、式(7)"),
        (r"\ref{f,s}", "en", "3, 2.1"),
        (r"\ref{gone}", "en", "?"),
    ],
)
def test_references_read_as_names_and_numbers(tex: str, lang: str, shown: str) -> None:
    *_, ref = _read(tex, lang)
    assert (ref["type"], ref["text"]) == ("ref", shown)


def test_references_only_listed_in_the_bibliography_print_nothing() -> None:
    assert _read(r"As shown\nocite{a, b} before.\nocite{*}") == ["As shown before."]


def test_a_word_that_only_ends_like_a_name_is_left_alone() -> None:
    said, ref, rest = _read(r"不同的提示格式（\cref{s}）。", "zh")
    assert (said, ref["text"], rest) == ("不同的提示格式（", "第2.1节", "）。")


def test_spaces_beside_chinese_are_dropped_across_markup() -> None:
    tex = "\\textbf{概览。} MARS 将 $x$ 的\n值 与 [[CMD_1]] 比较。"
    assert plain(_read(tex, "zh", CMD_1="B C")) == "概览。MARS将$x$的值与B C比较。"


def test_placeholders_verbatim_and_unknown_commands_never_lose_text() -> None:
    parts = _read(
        r"[[VERB_1]] [[VERB_2]] \newthing{kept} [[URL_1]] \verb|c_d|",
        VERB_1=r"\verb|a_b|",
        VERB_2=r"\texttt{097}",
        URL_1=r"\url{https://x.org/a_b}",
    )
    link = "https://x.org/a_b"
    assert parts == [
        {"type": "code", "children": ["a_b"]},
        " ",
        {"type": "code", "children": ["097"]},
        " kept ",
        {"type": "link", "href": link, "children": [link]},
        " ",
        {"type": "code", "children": ["c_d"]},
    ]


def test_drawings_inside_captions_are_skipped() -> None:
    tex = r"Dashed (\tikz[baseline]{\draw (0,0) -- (1,0);}) lines \draw[red] (0,0); end"
    assert plain(_read(tex)) == "Dashed lines end"


@pytest.mark.parametrize(
    "drawing",
    [
        r"\tikz[baseline=(x.base)]\node[fill=blue!15, inner sep=2pt] (x) {\textbf{8; 9}};",
        r"\tikz{\node[draw, label={[red]above:n}] (x) at (0,0) {8; 9}; \draw (x);}",
    ],
)
def test_words_decorated_by_a_drawing_are_shown(drawing: str) -> None:
    assert plain(_read(f"up to {drawing} percent")) == "up to 8; 9 percent"
