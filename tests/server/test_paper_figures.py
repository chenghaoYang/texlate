r"""论文原图接口：从源码找图，配双语图注与正文位置，转换结果按任务缓存。"""

from __future__ import annotations

import json
import shutil
import struct
import zlib
from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING, Any
from unittest.mock import Mock

import pytest
from conftest import mk_chunk_row, mk_task_row, reg_artifact, store_call
from reading_kit import drawn, one_page_pdf

from texlate.server.explore import figures as figures_mod
from texlate.server.explore.figures import CatalogFigure, build_catalog
from texlate.server.reading import limits, render
from texlate.server.reading.figures import SourceFigure, find_figures
from texlate.server.reading.macros import read_macros
from texlate.server.reading.outline import read_outline
from texlate.server.reading.paper import open_paper
from texlate.server.reading.source import load_source

if TYPE_CHECKING:
    from pathlib import Path

    from fastapi.testclient import TestClient


def _png(width: int, height: int) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        crc = struct.pack(">I", zlib.crc32(kind + data))
        return struct.pack(">I", len(data)) + kind + data + crc

    header = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    pixels = zlib.compress(b"".join(b"\0" + b"\xff" * width for _ in range(height)))
    return b"\x89PNG\r\n\x1a\n" + b"".join(
        chunk(*part) for part in ((b"IHDR", header), (b"IDAT", pixels), (b"IEND", b""))
    )


def _figures(root: Path, body: str, preamble: str = "") -> list[SourceFigure]:
    (root / "main.tex").write_text(
        f"{preamble}\\begin{{document}}{body}\\end{{document}}", encoding="utf-8"
    )
    source = load_source(root, "main.tex")
    assert source is not None
    return find_figures(source, read_outline(source), read_macros(source.view))


def _names(figure: SourceFigure) -> list[str]:
    return [graphic.path.name for graphic in figure.graphics]


@pytest.fixture
def images(tmp_path: Path) -> Path:
    root = tmp_path / "base"
    (root / "img").mkdir(parents=True)
    for name in ("a", "b", "c", "d"):
        (root / "img" / f"{name}.png").write_bytes(_png(40, 20))
    (tmp_path / "secret.png").write_bytes(_png(8, 8))
    return root


# -------------------------------------------------------------- 找图


def test_graphics_are_found_through_paths_macros_and_options(images: Path) -> None:
    (figure,) = _figures(
        images,
        r"\begin{figure*}\includegraphics[trim=1 2 3 4,clip,width=.5\linewidth]{a}"
        r"\two{b}{c}\caption{All}\end{figure*}",
        r"\graphicspath{{img/}}"
        r"\newcommand{\two}[2]{\includegraphics{#1}\includegraphics{#2.png}}",
    )
    assert _names(figure) == ["a.png", "b.png", "c.png"]
    assert figure.graphics[0].trim == (1, 2, 3, 4)
    assert (figure.number, figure.drawn) == ("1", False)


@pytest.mark.parametrize("name", ["../secret", "/etc/hosts", "missing", "main.tex"])
def test_files_outside_the_source_are_never_figures(images: Path, name: str) -> None:
    body = rf"\begin{{figure}}\includegraphics{{{name}}}\caption{{x}}\end{{figure}}"
    assert all(not figure.graphics for figure in _figures(images, body))


def test_side_by_side_captions_become_separate_figures(images: Path) -> None:
    def box(name: str) -> str:
        return (
            rf"\begin{{minipage}}{{2in}}\includegraphics{{img/{name}}}"
            rf"\caption{{{name}}}\end{{minipage}}"
        )

    figures = _figures(images, rf"\begin{{figure}}{box('a')}{box('b')}\end{{figure}}")
    assert [(f.number, _names(f)) for f in figures] == [
        ("1", ["a.png"]),
        ("2", ["b.png"]),
    ]


def test_table_captions_inside_figures_are_not_figures(images: Path) -> None:
    body = (
        r"\begin{figure}\captionsetup{type=table}\includegraphics{img/a}"
        r"\caption{Scores}\end{figure}"
    )
    assert _figures(images, body) == []


def test_file_names_given_to_an_opaque_command_still_count(images: Path) -> None:
    (figure,) = _figures(
        images,
        r"\begin{figure}\grid{img/a.png}{img/b.png}{label}\caption{x}\end{figure}",
        r"\def\grid#1#2#3{\ifx#3\relax\else\includegraphics{#1}\fi}",
    )
    assert _names(figure) == ["a.png", "b.png"]


def test_figures_without_files_are_marked_as_typeset(images: Path) -> None:
    drawn, text = _figures(
        images,
        r"\begin{figure}\begin{tikzpicture}\end{tikzpicture}\caption{a}\end{figure}"
        r"\begin{figure}Only words.\caption{b}\end{figure}",
    )
    assert (drawn.drawn, text.drawn) == (True, True)


def test_a_picture_set_into_the_title_is_the_first_figure(images: Path) -> None:
    title = (
        r"\renewcommand{\note}[1]{\captionof{figure}{#1}}\let\@old\@maketitle"
        r"\renewcommand{\@maketitle}{\@old\includegraphics{img/a}"
        r"\captionof{figure}{Teaser}\label{t}}"
    )
    body = r"\maketitle\begin{figure}\includegraphics{img/b}\caption{x}\end{figure}"
    figures = _figures(images, body, title)
    assert [(f.number, _names(f)) for f in figures] == [
        ("1", ["a.png"]),
        ("2", ["b.png"]),
    ]


@pytest.mark.parametrize(
    ("name", "content"),
    [
        pytest.param("cut.jpg", b"\xff\xd8\xff", id="cut before its size"),
        pytest.param("cut.png", _png(40, 20)[:20], id="cut within its size"),
        pytest.param("flat.png", _png(0, 20), id="without any width"),
    ],
)
def test_damaged_pictures_do_not_hide_the_others(
    images: Path, name: str, content: bytes
) -> None:
    (images / "img" / name).write_bytes(content)
    assert _ids(images, _numbered(name) + _numbered("a")) == {"a": "2"}


def test_a_trim_that_makes_no_sense_leaves_the_picture_whole(images: Path) -> None:
    crop = f"\\includegraphics[trim=-{'9' * 400} 0 0 0,clip]{{img/a}}"
    (entry,) = _catalog(images, f"\\begin{{figure}}{crop}\\caption{{x}}\\end{{figure}}")
    assert [panel.size for panel in entry.panels] == [(40, 20)]


def test_small_inline_icons_are_not_figures(images: Path) -> None:
    body = (
        "\\includegraphics[height=1em]{img/a} The paper starts here with some words.\n\n"
        "\\includegraphics[width=\\linewidth]{img/b}\n\nThe end."
    )
    assert [_names(f) for f in _figures(images, body)] == [["b.png"]]


# -------------------------------------------------------------- 图的 id


def _catalog(root: Path, body: str) -> list[CatalogFigure]:
    main = f"{len(list(root.glob('*.tex')))}.tex"
    text = f"\\begin{{document}}{body}\\end{{document}}"
    (root / main).write_text(text, encoding="utf-8")
    paper = open_paper(root.parent, {"main_tex": main}, ())
    assert paper is not None
    return build_catalog(paper, None)


def _ids(root: Path, body: str) -> dict[str, str]:
    """每张列出的图：图片文件名 → id。"""
    entries = _catalog(root, body)
    return {entry.panels[0].graphic.path.stem: entry.id for entry in entries}


def _numbered(name: str, caption: str = r"\caption{x}") -> str:
    return rf"\begin{{figure}}\includegraphics{{img/{name}}}{caption}\end{{figure}}"


def test_ids_come_from_the_papers_own_numbers(images: Path) -> None:
    body = (
        rf"{_numbered('a')}\renewcommand{{\thefigure}}{{A\arabic{{figure}}}}"
        rf"{_numbered('b')}"
    )
    assert _ids(images, body) == {"a": "1", "b": "A2"}


def test_ids_stay_when_other_figures_appear(images: Path) -> None:
    free = _numbered("b", r"\caption*{A photo.}") + "\n\n" + _numbered("c", "")
    before = _ids(images, r"\begin{figure}\foo\caption{?}\end{figure}" + free)
    # 第一张图原来取不到图片，后来取到了；没编号的图前面又多出一张
    after = _ids(images, _numbered("a") + _numbered("d", "") + free)
    assert after.pop("a") == "1"
    assert after.items() >= before.items()
    assert len(set(after.values())) == len(after)


def test_repeated_numbers_never_point_at_the_wrong_figure(images: Path) -> None:
    body = (
        rf"{_numbered('a', r'\caption{One}')}\setcounter{{figure}}{{0}}"
        rf"{_numbered('b', r'\caption{Two}')}"
    )
    ids = _ids(images, body)
    assert "1" not in ids.values()
    assert ids["b"] == _ids(images, body.replace("One", "Other"))["b"] != ids["a"]


# -------------------------------------------------------------- 转换


@pytest.mark.skipif(shutil.which("pdftoppm") is None, reason="需要 poppler")
@pytest.mark.parametrize(
    ("turn", "options", "shown"),
    [
        pytest.param(0, "", ((300, 200), (50, 130, 110, 160)), id="upright"),
        pytest.param(90, "", ((200, 300), (40, 50, 70, 110)), id="quarter turn"),
        pytest.param(180, "", ((300, 200), (190, 40, 250, 70)), id="upside down"),
        pytest.param(270, "", ((200, 300), (130, 190, 160, 250)), id="three quarters"),
        pytest.param(
            0,
            "[trim=20 10 30 40,clip]",
            ((250, 150), (30, 90, 90, 120)),
            id="trimmed as well",
        ),
    ],
)
def test_pdf_pictures_show_what_is_inside_their_crop_box(
    images: Path,
    monkeypatch: pytest.MonkeyPatch,
    turn: int,
    options: str,
    shown: tuple[object, ...],
) -> None:
    # sandbox-exec 不能嵌套，测试自己可能就在沙箱里运行
    monkeypatch.setattr(render, "_apply_sandbox", lambda cmd, **_: (cmd, "off"))
    page = f"/MediaBox[0 0 400 300]/CropBox[50 60 350 260]/Rotate {turn}"
    (images / "img" / "boxed.pdf").write_bytes(one_page_pdf(page, "100 100 60 30 re f"))
    body = rf"\begin{{figure}}\includegraphics{options}{{img/boxed}}\end{{figure}}"
    (entry,) = _catalog(images, body)
    assert drawn(entry.panels[0], images) == shown


# -------------------------------------------------------------- 接口

BODY = (
    "First paragraph.\n\n"
    "\\begin{figure}\\includegraphics{img/a}\\includegraphics{img/b}"
    "\\caption{See \\cref{f} for \\sys.}\\label{f}\\end{figure}\n\nLast."
)
SOURCE = f"\\newcommand{{\\sys}}{{Omni}}\\begin{{document}}{BODY}\\end{{document}}"


def _publish(client: TestClient, images: Path) -> str:
    """建一篇已发布的论文：源码、两张图、译块与双语产物。"""
    store = client.app.state.store
    tid = store_call(client, partial(mk_task_row, store, title="Example"))["id"]
    fields = partial(store.tasks.update_fields, tid, published_rev=1)
    store_call(client, partial(fields, main_tex="main.tex"))
    base = client.app.state.data_dir / "tasks" / tid / "base"
    base.parent.mkdir(parents=True, exist_ok=True)
    images.rename(base)
    (base / "main.tex").write_text(SOURCE, encoding="utf-8")
    spans = [("para", "First paragraph."), ("caption", "See \\cref{f} for \\sys.")]
    rows = [
        mk_chunk_row(
            seq,
            kind=kind,
            byte_start=SOURCE.index(part),
            byte_end=SOURCE.index(part) + len(part),
            src_text=part,
        )
        for seq, (kind, part) in enumerate(spans)
    ]
    store_call(client, partial(store.chunks.insert_chunks, tid, rows))
    dual = {
        "chunks": [
            {"seq": 0, "zh": "第一段。", "ph": {}},
            {
                "seq": 1,
                "zh": "[[CMD_2]] 见 [[REF_1]]。",
                "ph": {"[[REF_1]]": "\\cref{f}", "[[CMD_2]]": "\\sys"},
            },
        ]
    }
    blob = json.dumps(dual).encode()
    reg_artifact(client, tid, "dual_json", "builds/rev-1-x/dual.json", blob)
    return tid


def test_figures_carry_bilingual_captions_and_their_place(
    client: TestClient, images: Path
) -> None:
    tid = _publish(client, images)
    (figure,) = client.get(f"/api/task/{tid}/figures").json()["figures"]
    urls = [image["url"] for image in figure.pop("images")]
    assert figure == {
        "id": "1",
        "label": "1",
        "caption": "See Figure 1 for Omni.",
        "caption_zh": "Omni见图1。",
        "seq": 1,
        "after_seq": 0,
    }
    for url in urls:
        image = client.get(url)
        assert (image.status_code, image.content) == (200, _png(40, 20))
        assert image.headers["content-type"] == "image/png"
        assert "immutable" in image.headers["cache-control"]


@pytest.fixture
def converter(images: Path, monkeypatch: pytest.MonkeyPatch) -> Mock:
    """第一张图换成 300×150 点的 PDF；转换工具用替身，返回它的调用记录。"""
    (images / "img" / "a.png").rename(images / "img" / "a.pdf")

    def run(cmd: list[str], *, cwd: Path, **_: object) -> tuple[int, str, float, bool]:
        if cmd[0] == "pdftoppm":
            (cwd / "figure.png").write_bytes(_png(1800, 900))
        return 0, "Page size:  300 x 150 pts\nPage rot: 0\n", 0.0, False

    process = Mock(side_effect=run)
    monkeypatch.setattr(render, "find_tool", lambda name: name)
    monkeypatch.setattr(render, "run_process", process)
    monkeypatch.setattr(render, "_apply_sandbox", lambda cmd, **_: (cmd, "off"))
    return process


def _first_image(client: TestClient, tid: str) -> dict[str, Any]:
    (figure,) = client.get(f"/api/task/{tid}/figures").json()["figures"]
    return figure["images"][0]


def test_vector_figures_are_converted_once_and_cached(
    client: TestClient, images: Path, converter: Mock
) -> None:
    tid = _publish(client, images)
    first = _first_image(client, tid)
    assert (first["width"], first["height"]) == (1800, 900)
    before = converter.call_count
    assert [client.get(first["url"]).status_code for _ in range(2)] == [200, 200]
    assert converter.call_count == before + 1


def test_pictures_are_converted_again_once_they_are_drawn_differently(
    client: TestClient, images: Path, converter: Mock, monkeypatch: pytest.MonkeyPatch
) -> None:
    tid = _publish(client, images)
    old = _first_image(client, tid)["url"]
    assert client.get(old).status_code == HTTPStatus.OK
    monkeypatch.setattr(figures_mod, "DRAWING", figures_mod.DRAWING + 1)
    new = _first_image(client, tid)["url"]
    assert new != old  # 旧地址的图片浏览器会留一年
    before = converter.call_count
    assert client.get(new).status_code == HTTPStatus.OK
    assert converter.call_count == before + 1


@pytest.mark.parametrize("path", ["1/9", "9/0", "..%2F..%2Fbase/0"])
def test_unknown_images_are_not_found(
    client: TestClient, images: Path, path: str
) -> None:
    tid = _publish(client, images)
    answer = client.get(f"/api/task/{tid}/figures/{path}")
    assert answer.status_code == HTTPStatus.NOT_FOUND


def test_papers_that_take_too_long_to_read_have_no_figures(
    client: TestClient, images: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    tid = _publish(client, images)
    monkeypatch.setattr(limits, "SECONDS", 0)
    assert client.get(f"/api/task/{tid}/figures").json() == {"figures": []}
    image = client.get(f"/api/task/{tid}/figures/1/0")
    assert image.status_code == HTTPStatus.NOT_FOUND


def test_papers_without_source_have_no_figures(client: TestClient) -> None:
    new = partial(mk_task_row, client.app.state.store, kind="upload_pdf")
    tid = store_call(client, new)["id"]
    assert client.get(f"/api/task/{tid}/figures").json() == {"figures": []}
    assert client.get("/api/task/t_missing/figures").status_code == HTTPStatus.NOT_FOUND
