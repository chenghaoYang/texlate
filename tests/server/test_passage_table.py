"""引文在哪张表的哪几格：对得准才标，只给看得懂的几行，分不清时宁可不给。"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any

import pytest
from reading_kit import flat, scan_paper, write_paper

from texlate.server.explore.cells import table_of
from texlate.server.explore.tabulated import read_tables
from texlate.server.reading.pages import letters

if TYPE_CHECKING:
    from pathlib import Path

    from texlate.server.explore.tabulated import Table
    from texlate.server.schemas.passage import PassagePlace, PassageTable

CAPTION = "Scores of all the models"
PAGE = f"Table 1: {CAPTION}"


def _group(name: str, tens: int, title: str = "") -> str:
    """一组四行；没有另起一行的组名时，写在合并的行名里。"""
    label = "" if title else f"\\multirow{{4}}{{*}}{{{name}}}"
    rows = [
        f"{label if n == 1 else ''} & {name[0]}{n} & {tens}{n}.5 & {tens}{n} "
        f"& {tens + 1}{n}.25 & {tens + 1}{n}\\\\"
        for n in range(1, 5)
    ]
    return "\n".join([title, *rows])


def _table(*groups: str, caption: str = CAPTION) -> str:
    lines = "\\midrule\n".join(groups)
    return rf"""\begin{{table}}\caption{{{caption}}}\begin{{tabular}}{{llcccc}}
\toprule & & \multicolumn{{2}}{{c}}{{Short}} & \multicolumn{{2}}{{c}}{{Long}}\\
\cmidrule(lr){{3-4}}\cmidrule(lr){{5-6}}
Size & Model & Acc & Cost & Acc & Cost\\\midrule
{lines}\bottomrule\end{{tabular}}\end{{table}}
"""


SIZES = _table(_group("Small", 1), _group("Large", 3))


def _title(text: str) -> str:
    return f"\\multicolumn{{6}}{{l}}{{{text}}}\\\\"


PANELS = _table(
    _group("Arts", 1, _title("Panel of arts")),
    _group("Law", 3, _title("Panel of law")),
)


def _tables(folder: Path, body: str) -> list[Table]:
    write_paper(folder, body, "\\usepackage{booktabs,multirow,natbib}")
    paper, rows = scan_paper(folder)
    dual = folder / "dual.json"
    dual.write_text(json.dumps({"chunks": [*rows.values()]}), encoding="utf-8")
    return read_tables(paper, dual)


def _ask(folder: Path, body: str, *quotes: str, page: str = PAGE) -> PassageTable:
    found = _find(folder, body, *quotes, page=page)
    assert found is not None
    return found


def _find(
    folder: Path, body: str, *quotes: str, page: str = PAGE
) -> PassageTable | None:
    return table_of(_tables(folder, body), quotes, lambda: [letters(page)])


def _text(found: PassageTable, place: PassagePlace) -> str:
    cell: dict[str, Any] = found.table["rows"][place.row]["cells"][place.cell]
    return flat(cell.get("en"))


def _lines(found: PassageTable) -> list[str]:
    """给出的几行：引文所在的行前有“>”，略去的几行写作“… 几”。"""
    lines = [
        ("> " if at in found.quoted else "  ")
        + " | ".join(flat(cell.get("en")) for cell in row["cells"])
        for at, row in enumerate(found.table["rows"])
    ]
    for gap in reversed(found.gaps):
        lines.insert(gap.before, f"… {gap.rows}")
    return lines


def _marks(found: PassageTable) -> dict[str, list[str]]:
    """引文里的每个数：那一格上方的各层表头，再是那一格。"""
    return {
        cell.number: [_text(found, place) for place in [*cell.heads, cell]]
        for cell in found.cells
    }


def test_a_quoted_row_comes_with_its_header_and_the_rows_to_compare(
    tmp_path: Path,
) -> None:
    found = _ask(tmp_path, SIZES, "L3 33.5 33 43.25 43")
    assert (found.kind, found.name, found.number) == ("table", None, "1")
    assert found.caption is not None
    assert (flat(found.caption["en"]), flat(found.caption["zh"])) == (
        CAPTION,
        f"译{CAPTION}",
    )
    assert _lines(found) == [
        "   |  | Short | Long",
        "  Size | Model | Acc | Cost | Acc | Cost",
        "… 3",
        # 合并的行名写在略去的那一行上，这里补写一遍
        "  Small | S4 | 14.5 | 14 | 24.25 | 24",
        "  Large | L1 | 31.5 | 31 | 41.25 | 41",
        "  L2 | 32.5 | 32 | 42.25 | 42",
        "> L3 | 33.5 | 33 | 43.25 | 43",
        "  L4 | 34.5 | 34 | 44.25 | 44",
    ]
    assert _marks(found) == {
        "33.5": ["Short", "Acc", "33.5"],
        "33": ["Short", "Cost", "33"],
        "43.25": ["Long", "Acc", "43.25"],
        "43": ["Long", "Cost", "43"],
    }


def test_the_title_of_a_group_stays_and_other_groups_are_left_out(
    tmp_path: Path,
) -> None:
    found = _ask(tmp_path, PANELS, "L1 31.5 31 41.25 41")
    assert _lines(found) == [
        "   |  | Short | Long",
        "  Size | Model | Acc | Cost | Acc | Cost",
        "… 5",
        "  Panel of law",
        ">  | L1 | 31.5 | 31 | 41.25 | 41",
        "   | L2 | 32.5 | 32 | 42.25 | 42",
        "   | L3 | 33.5 | 33 | 43.25 | 43",
        "   | L4 | 34.5 | 34 | 44.25 | 44",
    ]


def test_every_quoted_row_is_shown_however_many_there_are(tmp_path: Path) -> None:
    rows = [f"L{n} 3{n}.5 3{n} 4{n}.25 4{n}" for n in range(1, 5)]
    rows += [f"S{n} 1{n}.5 1{n} 2{n}.25 2{n}" for n in (1, 3)]
    found = _ask(tmp_path, SIZES, *rows)
    assert [line[0] for line in _lines(found)] == [*"  >…>…>>>>"]
    assert {(cell.quote, cell.number[0]) for cell in found.cells} == {
        *((quote, digit) for quote in range(4) for digit in "34"),
        *((quote, digit) for quote in (4, 5) for digit in "12"),
    }


@pytest.mark.parametrize(
    ("quote", "marked"),
    [
        pytest.param("S1 11.5 11 21.25 21 S2 12.5 12 22.25 22", 8, id="several rows"),
        pytest.param("31.5 32.5 33.5 34.5", 4, id="down one column"),
        pytest.param("Long Acc L2 32.5 32 42.25 42", 4, id="with header words"),
        pytest.param("L2 32.5", 1, id="only the first value"),
        pytest.param("32 42.25", 2, id="values from the middle"),
        pytest.param("–32.5 32 [3, 7]", 2, id="with a citation"),
    ],
)
def test_a_row_is_found_however_the_page_was_read(
    tmp_path: Path, quote: str, marked: int
) -> None:
    assert len(_ask(tmp_path, SIZES, quote).cells) == marked


@pytest.mark.parametrize(
    "quote",
    [
        pytest.param("accuracy rises from 31.5 to 32.5 percent", id="prose"),
        pytest.param("L2 32.5 32 43.25 43", id="values of two rows"),
        pytest.param("S2 12.5 42 22.25 22", id="wrong value"),
        pytest.param("L2 Accuracy", id="no value"),
    ],
)
def test_text_that_is_no_row_of_the_table_gets_none(tmp_path: Path, quote: str) -> None:
    assert _find(tmp_path, SIZES, quote) is None


def test_a_number_quoted_twice_is_not_marked(tmp_path: Path) -> None:
    body = _table("& X & 1.5 & 7 & 1.5 & 8\\\\ & Y & 2.5 & 7 & 3.5 & 9\\\\")
    assert set(_marks(_ask(tmp_path, body, "X 1.5 7 1.5 8"))) == {"7", "8"}


TWICE = _table("& X & 1 & 2 & 3 & 4\\\\", "& Z & 5 & 6 & 7 & 8\\\\")
OTHER = _table(
    "& X & 1 & 2 & 3 & 4\\\\ & Quasar & 91 & 92 & 93 & 94\\\\", caption="A new test"
)


@pytest.mark.parametrize(
    ("page", "number"),
    [
        (PAGE, "1"),
        ("Table 2: A new test", "2"),
        ("Quasar 91 92 93 94", "2"),  # 题注在前一页，页上另有这张表的行
        (f"{PAGE} Table 2: A new test", None),
        ("X 1 2 3 4", None),
        (f"Table 11: {CAPTION}", None),
    ],
)
def test_the_table_printed_on_the_page_is_taken_when_rows_are_alike(
    tmp_path: Path, page: str, number: str | None
) -> None:
    found = _find(tmp_path, TWICE + OTHER, "X 1 2 3 4", page=page)
    assert (found.number if found else None) == number


def test_a_row_that_stands_twice_in_a_table_is_not_guessed(tmp_path: Path) -> None:
    row = "& X & 1 & 2 & 3 & 4\\\\"
    assert _find(tmp_path, _table(row, row), "X 1 2 3 4") is None


def test_quotes_from_two_tables_are_not_put_into_one(tmp_path: Path) -> None:
    quotes = "Z 5 6 7 8", "Quasar 91 92 93 94"
    page = f"{PAGE} Table 2: A new test"
    assert _find(tmp_path, TWICE + OTHER, *quotes, page=page) is None


def test_cells_keep_their_words_without_citations_and_notes(tmp_path: Path) -> None:
    body = r"""\section{Setup}\label{s}
\begin{tabular}{lc}\toprule Model & Score\\\midrule
BERT~\cite{bert}\footnote{Large.} (\S\ref{s}) & 77.1\\ Quasar & 78.2\\\end{tabular}
"""
    found = _ask(tmp_path, body, "BERT [12] (§1) 77.1", page="Quasar 78.2 more")
    assert (found.number, found.caption) == ("", None)
    assert _lines(found) == ["  Model | Score", "> BERT (§1) | 77.1", "  Quasar | 78.2"]


WORKS = r"""\begin{thebibliography}{9}
\bibitem[Devlin et~al.(2019)]{bert} J. Devlin and others. BERT, 2019.
\bibitem[Liu and Ott(2020)]{liu} Y. Liu and M. Ott. Better training, 2020.
\end{thebibliography}
"""


@pytest.mark.parametrize(
    "quote",
    [
        "Devlin et al. (2019) 1 2 3 77.1",
        "Devlin et al. [3] 1 2 3 77.1",
        "Devlin et al. 1 2 3 77.1",
    ],
)
def test_a_row_named_by_a_citation_keeps_the_authors(
    tmp_path: Path, quote: str
) -> None:
    rows = (
        "& \\citet{bert} & 1 & 2 & 3 & 77.1\\\\ & \\citet{liu} & 4 & 5 & 6 & 78.2\\\\"
    )
    found = _ask(tmp_path, _table(rows) + WORKS, quote)
    assert _lines(found)[2:] == [
        ">  | Devlin et al. (2019) | 1 | 2 | 3 | 77.1",
        "   | Liu and Ott (2020) | 4 | 5 | 6 | 78.2",
    ]
    assert _marks(found)["77.1"] == ["Long", "Cost", "77.1"]
