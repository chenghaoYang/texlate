"""没有图片文件的图：在原文 PDF 里按题注找到位置，裁出完整的一块。"""

from __future__ import annotations

import shutil
from typing import TYPE_CHECKING

import pytest
from reading_kit import drawn, one_page_pdf

from texlate.server.explore.figures import build_catalog
from texlate.server.reading import crop, render
from texlate.server.reading.pages import Area, Line, Page, ink_in, read_pages
from texlate.server.reading.paper import open_paper

if TYPE_CHECKING:
    from pathlib import Path

    from texlate.server.reading.paper import Paper

#: 每段只印一行，铺满一栏；测试用同样的文字拼出页面。
TEXT = [f"Running text number {n} that fills the whole measure" for n in range(20)]
TITLE = "How the reward model is trained on pairs."
DRAWN = r"\begin{tikzpicture}\node{Reward model};\end{tikzpicture}"
LEFT, RIGHT = (50, 290), (310, 550)
FULL = 50, 550


def _figure(content: str, title: str = TITLE) -> str:
    return rf"\begin{{figure}}{content}\caption{{{title}}}\end{{figure}}"


def _line(top: float, span: tuple[float, float], text: str) -> Line:
    return Line(span[0], top, span[1], top + 10, text)


def _column(top: float, span: tuple[float, float], numbers: range) -> list[Line]:
    return [_line(top + 12 * i, span, TEXT[n]) for i, n in enumerate(numbers)]


def _paper(root: Path, body: str) -> Paper:
    (root / "base").mkdir()
    text = "\n\n".join([*TEXT, body])
    (root / "base" / "main.tex").write_text(
        f"\\begin{{document}}{text}\\end{{document}}", encoding="utf-8"
    )
    paper = open_paper(root, {"main_tex": "main.tex"}, ())
    assert paper is not None
    return paper


def _crop(
    monkeypatch: pytest.MonkeyPatch, paper: Paper, lines: list[Line], kind: str
) -> tuple[int, ...] | None:
    """在一页 600×800 的纸上裁第一个这种浮动体，返回左、上、右、下。

    墨迹当作铺满找到的范围。
    """
    page = Page(1, 600, 800, tuple(sorted(lines, key=lambda line: line.top)))
    monkeypatch.setattr(crop, "read_pages", lambda _: [page])
    monkeypatch.setattr(crop, "ink_in", lambda _pdf, _page, area, **_: area)
    caption = next(c for c in paper.outline.captions if c.kind == kind)
    cropper = crop.Cropper(paper, paper.source.root / "en.pdf")
    found = cropper.crop(caption, caption.env.start, caption.env.end)
    if found is None or found.trim is None:
        return None
    left, bottom, right, top = found.trim
    return tuple(map(round, (left, top, page.width - right, page.height - bottom)))


def test_a_figure_reaches_from_the_text_above_to_its_caption(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    paper = _paper(tmp_path, _figure(DRAWN))
    lines = [
        *_column(80, FULL, range(10)),
        _line(230, (200, 260), "Reward model"),
        # 图里的字碰巧和正文用词相同，也不能把图截断
        _line(300, (250, 380), "number 3 that fills"),
        _line(400, FULL, f"Figure 1: {TITLE}"),
        *_column(430, FULL, range(10, 14)),
    ]
    assert _crop(monkeypatch, paper, lines, "figure") == (12, 200, 588, 398)


def test_a_sentence_about_the_figure_is_not_its_caption(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    paper = _paper(tmp_path, _figure(DRAWN))
    lines = [
        _line(80, FULL, "Figure 1 shows what we do with the reward model."),
        *_column(92, FULL, range(10)),
        _line(500, FULL, f"Figure 1. {TITLE}"),
    ]
    assert _crop(monkeypatch, paper, lines, "figure") == (12, 212, 588, 498)


def test_a_figure_in_one_column_leaves_the_other_alone(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    paper = _paper(tmp_path, _figure(DRAWN))
    lines = [
        *_column(80, LEFT, range(6)),
        *_column(80, RIGHT, range(6, 20)),
        _line(400, LEFT, f"Figure 1. {TITLE}"),
    ]
    assert _crop(monkeypatch, paper, lines, "figure") == (12, 152, 300, 398)


def test_tables_are_found_below_their_caption(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    rows = r"\begin{tabular}{ll}Ours & 71.25 & 84.31\\\end{tabular}"
    body = rf"\begin{{table}}\caption{{{TITLE}}}{rows}\end{{table}}"
    lines = [
        *_column(80, FULL, range(10)),
        _line(230, FULL, f"Table 1: {TITLE}"),
        _line(260, (200, 400), "Ours 71.25 84.31"),
        *_column(300, FULL, range(10, 20)),
    ]
    found = _crop(monkeypatch, _paper(tmp_path, body), lines, "table")
    assert found == (12, 242, 588, 298)


@pytest.mark.parametrize("name", ["Table 2", "TABLE II"])
def test_a_figure_stops_at_the_caption_of_its_neighbour(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, name: str
) -> None:
    other = r"\begin{table}\caption{Scores of all models}\end{table}"
    lines = [
        *_column(80, FULL, range(10)),
        _line(230, (200, 400), f"{name}. Scores of all models"),
        _line(400, FULL, f"Figure 1: {TITLE}"),
    ]
    paper = _paper(tmp_path, other + _figure(DRAWN))
    assert _crop(monkeypatch, paper, lines, "figure") == (12, 242, 588, 398)


def test_captions_that_are_not_in_the_pdf_give_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    paper = _paper(tmp_path, _figure(DRAWN))
    lines = _column(80, FULL, range(12))
    assert _crop(monkeypatch, paper, lines, "figure") is None


# -------------------------------------------------------------- 工具输出

PAGE = """<page width="600.0" height="800.0"><line xMin="50.0" yMin="700.0"
 xMax="550.0" yMax="710.0"><word xMin="50.0">Figure</word> <word>1:</word>
 <word>How the reward model is trained on pairs.</word></line></page>"""


@pytest.fixture
def tools(monkeypatch: pytest.MonkeyPatch) -> None:
    """替身：一页 600×800 的 PDF，纸上只有一个黑框和页面顶上的一条横线。"""

    def run(cmd: list[str], *, cwd: Path, **_: object) -> tuple[int, str, float, bool]:
        if cmd[0] == "pdftotext":
            (cwd / "pages.html").write_text(PAGE.replace("\n", ""), encoding="utf-8")
        elif cmd[0] == "pdftoppm":
            paper = [bytearray(b"\xff" * 600) for _ in range(800)]
            paper[100][50:550] = bytes(500)
            for y in range(300, 500):
                paper[y][200:400] = bytes(200)
            (cwd / "ink.pgm").write_bytes(b"P5\n600 800\n255\n" + b"".join(paper))
        return 0, "Page size:  600 x 800 pts\nPage rot: 0\n", 0.0, False

    monkeypatch.setattr(render, "find_tool", lambda name: name)
    monkeypatch.setattr(render, "run_process", run)
    monkeypatch.setattr(render, "_apply_sandbox", lambda cmd, **_: (cmd, "off"))


@pytest.mark.usefixtures("tools")
def test_ink_is_measured_without_the_rule_of_the_table_above(tmp_path: Path) -> None:
    (page,) = read_pages(tmp_path / "en.pdf")
    whole = Area(0, 0, 600, 690)
    assert ink_in(tmp_path / "en.pdf", page, whole) == Area(50, 100, 550, 500)
    tight = ink_in(tmp_path / "en.pdf", page, whole, skip_rule=True)
    assert tight == Area(200, 300, 400, 500)
    assert ink_in(tmp_path / "en.pdf", page, Area(0, 510, 600, 690)) is None


@pytest.mark.usefixtures("tools")
def test_drawn_figures_are_listed_as_one_picture_from_the_pdf(tmp_path: Path) -> None:
    paper = _paper(tmp_path, _figure(DRAWN))
    pdf = tmp_path / "en.pdf"
    pdf.write_bytes(b"%PDF")
    (entry,) = build_catalog(paper, pdf)
    (panel,) = entry.panels
    assert (entry.id, panel.graphic.path) == ("1", pdf)
    assert (panel.box.shown_width, panel.box.shown_height) == (206, 206)
    assert build_catalog(paper, None) == []


@pytest.mark.skipif(shutil.which("pdftoppm") is None, reason="需要 poppler")
@pytest.mark.parametrize(
    ("page", "place"),
    [
        pytest.param("/MediaBox[0 0 600 800]", "1 0 0 1 0 0", id="plain"),
        pytest.param(
            "/MediaBox[0 0 700 950]/CropBox[40 100 640 900]",
            "1 0 0 1 40 100",
            id="with a crop box",
        ),
        pytest.param("/MediaBox[0 0 800 600]/Rotate 90", "0 1 -1 0 800 0", id="turned"),
        pytest.param(
            "/MediaBox[0 0 950 700]/CropBox[100 40 900 640]/Rotate 90",
            "0 1 -1 0 900 40",
            id="turned with a crop box",
        ),
    ],
)
def test_drawings_are_cut_exactly_from_any_page(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, page: str, place: str
) -> None:
    """四种页面显示出来都是同一张 600×800 的纸，``place`` 把内容摆正。"""
    monkeypatch.setattr(render, "_apply_sandbox", lambda cmd, **_: (cmd, "off"))
    lines = [
        *_column(80, FULL, range(10)),
        _line(430, FULL, f"Figure 1: {TITLE}"),
        *_column(450, FULL, range(10, 14)),
    ]
    words = "".join(
        f"BT /F 10 Tf {line.left} {802 - line.bottom} Td ({line.text}) Tj ET "
        for line in lines
    )
    pdf = tmp_path / "en.pdf"
    pdf.write_bytes(one_page_pdf(page, f"{place} cm 200 380 200 120 re f {words}"))
    (entry,) = build_catalog(_paper(tmp_path, _figure(DRAWN)), pdf)
    # 图是 200×120，四周各留 3 点
    assert drawn(entry.panels[0], tmp_path) == ((206, 126), (3, 3, 203, 123))
