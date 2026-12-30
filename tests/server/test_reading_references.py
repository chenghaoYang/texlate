r"""引文与参考文献：正文里的写法跟论文一致，每一条文献都能对上号。"""

from __future__ import annotations

import zipfile
from typing import TYPE_CHECKING, Any

import pytest
from reading_kit import flat, read_paper, scan_paper, sketch, write_paper

from texlate.server.reading.references import read_references

if TYPE_CHECKING:
    from pathlib import Path

LONG = "Every sentence in this test is long enough to be sent for translation."


@pytest.mark.parametrize(
    ("preamble", "tex", "shown"),
    [
        ("", "\\cite{k}", "[paren:k]"),
        ("\\usepackage[numbers]{natbib}", "\\cite{k}", "[paren:k]"),
        ("\\usepackage[round]{natbib}", "\\cite{k}", "[text:k]"),
        ("\\usepackage{natbib}", "\\cite[p.~3]{k}", "[paren:k]"),
        ("\\usepackage{natbib}\\setcitestyle{numbers}", "\\cite{k}", "[paren:k]"),
        ("\\usepackage[numbers]{natbib}", "\\citet{k}", "[text:k]"),
        (
            "\\usepackage{natbib}",
            "\\citeauthor{k} \\citeyearpar{k}",
            "[author:k] ([year:k])",
        ),
        ("\\usepackage{natbib}", "\\citetext{see \\citealp{k}}", "(see [paren:k])"),
    ],
)
def test_citations_print_the_way_the_paper_prints_them(
    tmp_path: Path, preamble: str, tex: str, shown: str
) -> None:
    write_paper(tmp_path, "x", preamble)
    paper, _ = scan_paper(tmp_path)
    assert flat(paper.reader.read(tex)) == shown


_LIST = (
    "\\begin{thebibliography}{9}\n"
    "\\bibitem[Vaswani et~al.(2017{\\natexlab{a}})Vaswani and Shazeer]{attention}\n"
    "A.~Vaswani et~al.\n\\newblock Attention.\n"
    "\\newblock \\url{https://example.org}.\n"
    '\\bibitem[Beck and Schl{\\"o}gl(1993)]%\n        {beck}\n'
    "\\bibfield{author}{\\bibinfo{person}{C. Beck}.} \\showURL{%\n\\tempurl}\n"
    "\\end{thebibliography}"
)


def _read_references(folder: Path, archive: Path | None = None) -> list[dict[str, Any]]:
    paper, _ = scan_paper(folder)
    return read_references(paper, archive)


def test_references_come_from_the_compiled_list_when_there_is_one(
    tmp_path: Path,
) -> None:
    write_paper(tmp_path, f"\\cite{{beck}} {LONG}", main_bbl=_LIST, refs_bib="@x{y,}")
    first, second = _read_references(tmp_path)
    assert (first["key"], first["number"], first["year"]) == ("attention", 1, "2017a")
    assert first["name"] == {"en": "Vaswani et al.", "zh": "Vaswani 等"}
    assert flat(first["text"]) == "A. Vaswani et al. Attention. https://example.org."
    assert second["name"]["zh"] == "Beck 与 Schlögl"
    assert flat(second["text"]).startswith("C. Beck.")


def test_the_translated_source_supplies_a_list_the_paper_did_not_ship(
    tmp_path: Path,
) -> None:
    write_paper(tmp_path, LONG)
    archive = tmp_path / "zh-src.zip"
    with zipfile.ZipFile(archive, "w") as bundle:
        bundle.writestr("other.bbl", "nothing here")
        bundle.writestr("main.bbl", _LIST)
    assert [r["key"] for r in _read_references(tmp_path, archive)] == [
        "attention",
        "beck",
    ]
    archive.write_bytes(b"broken")
    assert _read_references(tmp_path, archive) == []


def test_bib_entries_are_listed_in_the_order_they_are_cited(tmp_path: Path) -> None:
    bib = (
        '@string{aw = "Addison-Wesley"}\n'
        "@book{knuth, title={The {TeX}book}, author={Knuth, Donald E.}, "
        "publisher=aw, year={1984}}\n"
        '@misc{many, title="Many", author="Ada Lovelace and Alan Turing and others", '
        "eprint={2404.01230}, year=2024}\n@misc{unused, title={No}}"
    )
    write_paper(
        tmp_path, f"\\cite{{many}} {LONG} \\citep[see][]{{knuth, many}}", refs_bib=bib
    )
    first, second = _read_references(tmp_path)
    assert (first["key"], first["name"]["en"]) == ("many", "Lovelace et al.")
    assert first["text"][1]["href"] == "https://arxiv.org/abs/2404.01230"
    assert flat(second["text"]) == "Donald E. Knuth. The TeXbook. Addison-Wesley, 1984."


def test_biblatex_lists_are_read_field_by_field(tmp_path: Path) -> None:
    person = "{{hash=x}{family={%s}, familyi={X\\bibinitperiod}, given={%s}}}"
    bbl = (
        "\\entry{attention}{article}{}\n\\name{author}{2}{}{"
        + person % ("Vaswani", "Ashish")
        + person % ("Shazeer", "Noam")
        + "}\n\\field{title}{Attention Is All You Need}\n\\field{year}{2017}\n"
        "\\field{journaltitle}{NeurIPS}\n\\verb{doi}\n\\verb 10.1/x\n\\endverb\n\\endentry"
    )
    write_paper(tmp_path, LONG, main_bbl=bbl)
    (entry,) = _read_references(tmp_path)
    assert entry["name"]["en"] == "Vaswani and Shazeer"
    assert flat(entry["text"]) == (
        "Ashish Vaswani, Noam Shazeer. Attention Is All You Need. NeurIPS, 2017."
    )
    assert entry["text"][1]["href"] == "https://doi.org/10.1/x"


def test_the_reference_list_appears_once_and_only_when_it_has_entries(
    tmp_path: Path,
) -> None:
    body = f"{LONG}\n\\bibliography{{refs}}\n\\appendix\\section{{More}}\n{LONG}"
    assert "references" not in sketch(read_paper(tmp_path, body)["blocks"])
    lines = sketch(read_paper(tmp_path, body, main_bbl=_LIST)["blocks"])
    assert lines.index("references") == 1
    lines = sketch(read_paper(tmp_path, LONG, main_bbl=_LIST)["blocks"])
    assert lines[-1] == "references"
