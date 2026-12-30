"""重排文档测试用具：一段 LaTeX 按真实流程分块、拼成文档，再写成便于比对的几行字。

另有核对图片用的一页 PDF，以及量出图片上黑色部分在哪里的办法。
"""

from __future__ import annotations

import json
import re
from functools import partial
from typing import TYPE_CHECKING, Any

import pymupdf
from conftest import mk_task_row, reg_artifact, store_call
from pydantic import TypeAdapter

from texlate.pipeline.config import dual_chunk_row
from texlate.pipeline.tex.artifacts import ph_frag_map_for_scans
from texlate.pipeline.tex.base import parse_base
from texlate.server.reading.document import build_document
from texlate.server.reading.floats import FigurePictures, Picture
from texlate.server.reading.paper import Paper, open_paper, spans_of
from texlate.server.reading.render import render
from texlate.server.schemas.reading import ReadingDocument

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Mapping
    from pathlib import Path

    from fastapi.testclient import TestClient

    from texlate.server.explore.figures import Panel

_SHAPE = TypeAdapter(ReadingDocument)
#: 灰度低于这个值算黑色。
_DARK = 128
#: 占位符之外的第一个字母前面。
_FIRST_WORD = re.compile(r"((?:\[\[\w+\]\]|(?!\[\[)[^A-Za-z])*)(?=[A-Za-z])")


def mark(english: str) -> str:
    """假译文：在第一个词前加一个「译」字，占位符与括号原样保留。"""
    return _FIRST_WORD.sub(r"\1译", english, count=1)


def write_paper(
    folder: Path, body: str, preamble: str = "", **files: str
) -> dict[str, Any]:
    """在 ``folder/base`` 写好源码，返回任务行；``files`` 的键写作 ``refs_bib``。"""
    base = folder / "base"
    base.mkdir(parents=True, exist_ok=True)
    for name, text in files.items():
        stem, _, suffix = name.rpartition("_")
        (base / f"{stem}.{suffix}").write_text(text, encoding="utf-8")
    (base / "main.tex").write_text(
        f"\\documentclass{{article}}\n{preamble}\n"
        f"\\begin{{document}}\n{body}\n\\end{{document}}\n",
        encoding="utf-8",
    )
    return {"id": "t", "main_tex": "main.tex", "published_rev": 1}


def scan_paper(
    folder: Path, translate: Callable[[str], str] = mark
) -> tuple[Paper, dict[int, dict[str, Any]]]:
    """真实的分块结果，以及与 ``dual.json`` 同样写法的译块。"""
    parsed = parse_base(folder / "base", "main.tex")
    table = ph_frag_map_for_scans(parsed.scans)
    rows = {
        row["seq"]: dual_chunk_row(
            row | {"translation": translate(row["src_text"]), "status": "ok"}
        )
        | {"ph": table.get(row["chunk_id"], {})}
        for row in parsed.chunk_rows
    }
    paper = open_paper(folder, {"main_tex": "main.tex"}, spans_of(parsed.chunk_rows))
    assert paper is not None
    return paper, rows


def read_paper(
    folder: Path,
    body: str,
    preamble: str = "",
    translate: Callable[[str], str] = mark,
    **files: str,
) -> dict[str, Any]:
    """写好源码并拼出文档，顺带核对形状与 ``schemas/reading.py`` 一致。"""
    write_paper(folder, body, preamble, **files)
    paper, rows = scan_paper(folder, translate)
    pictures = {
        figure.start: FigurePictures(
            tuple(Picture(g.path.name, 40, 20, g.at, g.width) for g in figure.graphics)
        )
        for figure in paper.figures
        if figure.graphics
    }
    document = build_document(paper, rows, pictures)
    _SHAPE.validate_python(document | {"published": ""}, strict=True)
    return document


def publish_paper(client: TestClient, body: str) -> str:
    """一篇已经译好的论文，返回任务号。"""
    store = client.app.state.store
    new = partial(mk_task_row, store, arxiv_id="2609.01234v2")
    tid = store_call(client, new)["id"]
    folder = client.app.state.data_dir / "tasks" / tid
    write_paper(folder, body)
    chunks = parse_base(folder / "base", "main.tex").chunk_rows
    _, rows = scan_paper(folder)
    store_call(client, partial(store.chunks.insert_chunks, tid, chunks))
    fields = partial(store.tasks.update_fields, tid, published_rev=1)
    store_call(client, partial(fields, main_tex="main.tex"))
    blob = json.dumps({"chunks": list(rows.values())}).encode()
    reg_artifact(client, tid, "dual_json", "builds/rev-1/dual.json", blob)
    return tid


# ------------------------------------------------------------ 文档 → 几行字

#: 行内片段的写法；``inner`` 是它里面的文字。没有列出的只写里面的文字。
_INLINE: dict[str, Callable[[Mapping[str, Any], str], str]] = {
    "math": lambda part, _: f"${part['tex']}$",
    "display": lambda part, _: f"[{' | '.join(map(_formula, part['rows']))}]",
    "cite": lambda part, _: f"[{part['style']}:{','.join(part['keys'])}]",
    "ref": lambda part, inner: f"<{part.get('text') or inner}>",
    "note": lambda _, inner: f"(注: {inner})",
    "strong": lambda _, inner: f"*{inner}*",
    "break": lambda _part, _inner: "/",
    "tex": lambda part, _: part["text"],
}


def flat(parts: Iterable[Any] | None) -> str:
    """行内片段写成一行：公式 ``$…$``，引用 ``<…>``，引文 ``[键]``，脚注 ``(注: …)``。"""
    return "".join(map(_flat, parts or [])).replace("\u00a0", " ")


def _flat(part: Any) -> str:  # noqa: ANN401 -- 片段是字符串或字典
    if isinstance(part, str):
        return part
    inner = flat(part.get("children"))
    write = _INLINE.get(part["type"])
    return write(part, inner) if write else inner


def _formula(row: Mapping[str, Any]) -> str:
    return f"{row['tex'].strip()}#{row['number']}"


def said(text: Mapping[str, Any] | None, lang: str = "zh") -> str:
    """``DocText`` 的文字；没有译文时前面标上 ``EN``。"""
    if text is None:
        return ""
    if lang == "zh" and text.get("zh") is None:
        return f"EN {flat(text['en'])}"
    return flat(text[lang])


def sketch(blocks: Iterable[Mapping[str, Any]], indent: str = "") -> list[str]:
    """内容块写成几行字，内层缩进两格。"""
    return [indent + line for block in blocks for line in _LINES[block["type"]](block)]


def _paragraph(block: Mapping[str, Any]) -> list[str]:
    lead = f"{said(block['lead'])}: " if "lead" in block else ""
    return [lead + said(block.get("text"))]


def _list(block: Mapping[str, Any]) -> list[str]:
    out: list[str] = []
    for item in block["items"]:
        out.append(said(item.get("label")) or item.get("mark", "-"))
        out += sketch(item["blocks"], "  ")
    return out


def _box(block: Mapping[str, Any]) -> list[str]:
    """标题一行，里面的内容缩进。"""
    name = block["name"]["zh"] if "name" in block else block["type"]
    words = [name, block.get("number", ""), said(block.get("title"))]
    return [" ".join(filter(None, words)), *sketch(block["blocks"], "  ")]


def _float(block: Mapping[str, Any]) -> list[str]:
    name = block["name"]["zh"] if "name" in block else block["kind"]
    head = f"{name} {block['number']}: {said(block.get('caption'))}"
    return [head, *sketch(block["blocks"], "  ")]


_LINES: dict[str, Callable[[Mapping[str, Any]], list[str]]] = {
    "heading": lambda b: [f"{'#' * b['level']} {b['number']} {said(b['text'])}"],
    "para": _paragraph,
    "list": _list,
    "float": _float,
    "images": lambda b: [" + ".join(map(_panel, row)) for row in b["rows"]],
    "table": lambda b: [" | ".join(map(_cell, row["cells"])) for row in b["rows"]],
    "algorithm": lambda b: [
        f"{'  ' * line['depth']}{flat(line['en'])}" for line in b["lines"]
    ],
    "code": lambda b: [f"code: {b['code']}"],
    "references": lambda _: ["references"],
    **dict.fromkeys(["theorem", "abstract", "proof", "quote", "box"], _box),
}


def _panel(panel: Mapping[str, Any]) -> str:
    files = ",".join(image["src"] for image in panel["images"])
    label = f"({panel['label']})" if panel.get("label") else ""
    return " ".join(filter(None, [files, label, said(panel.get("caption"))]))


def _cell(cell: Mapping[str, Any]) -> str:
    size = f"<{cell.get('span', 1)}x{cell.get('rows', 1)}>"
    text = flat(cell.get("zh") or cell.get("en"))
    return text if size == "<1x1>" else f"{size}{text}"


# ------------------------------------------------------------ 图片


def one_page_pdf(page: str, content: str) -> bytes:
    """一页 PDF：``page`` 是页面字典里的页框与旋转，``content`` 是绘图指令。"""
    return (
        "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
        "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
        f"3 0 obj<</Type/Page/Parent 2 0 R{page}/Contents 4 0 R"
        "/Resources<</Font<</F 5 0 R>>>>>>endobj\n"
        f"4 0 obj<</Length {len(content)}>>stream\n{content}\nendstream endobj\n"
        "5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\n"
        "trailer<</Root 1 0 R>>\n%%EOF\n"
    ).encode()


def drawn(panel: Panel, folder: Path) -> tuple[tuple[int, int], tuple[int, ...]]:
    """真的画出来，量整张的宽高，以及黑色部分的左、上、右、下；单位为点。"""
    picture = render(panel.graphic, panel.box, folder / "drawn.png")
    assert picture is not None
    sheet = pymupdf.Pixmap(pymupdf.csGRAY, pymupdf.Pixmap(str(picture)))
    marks = sheet.samples.translate(bytes(value < _DARK for value in range(256)))
    rows = [marks[y * sheet.width :][: sheet.width] for y in range(sheet.height)]
    inked = [y for y, row in enumerate(rows) if 1 in row]
    left = min(rows[y].index(1) for y in inked)
    right = max(rows[y].rindex(1) for y in inked) + 1
    scale = panel.box.shown_width / sheet.width
    edges = left, inked[0], right, inked[-1] + 1
    size = round(sheet.width * scale), round(sheet.height * scale)
    return size, tuple(round(edge * scale) for edge in edges)
