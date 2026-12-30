r"""重排阅读用的整篇文档：首页信息、内容块、参考文献与标签位置。

读法出错时最怕的是悄悄丢字。拼好之后会清点一遍译块：没有出现、也不在图片里的，按
原文位置补成普通段落。
"""

from __future__ import annotations

import logging
from bisect import bisect_right
from collections import Counter
from typing import TYPE_CHECKING, Any, Final

from texlate.server.reading.blocks import Block, BlockReader
from texlate.server.reading.front import Front, read_front
from texlate.server.reading.references import read_references
from texlate.server.reading.texts import mark

if TYPE_CHECKING:
    from collections.abc import Iterator, Mapping
    from pathlib import Path

    from texlate.server.reading.floats import Pictures
    from texlate.server.reading.paper import Paper

log = logging.getLogger(__name__)

#: 内容块里可能还装着内容块的字段。
_NESTED: Final = ("blocks", "items")


def build_document(
    paper: Paper,
    rows: Mapping[int, Mapping[str, Any]],
    pictures: Pictures,
    archive: Path | None = None,
) -> dict[str, Any]:
    """拼出整篇文档，形状见 ``schemas/reading.py``。

    ``rows`` 是译本里的双语译块，``pictures`` 是能显示的原图，``archive`` 是译本的
    源码包，编译好的参考文献在里面。源码读不完时抛 ``TooComplexError``。
    """
    with paper.limit():
        return _build(paper, rows, pictures, archive)


def _build(
    paper: Paper,
    rows: Mapping[int, Mapping[str, Any]],
    pictures: Pictures,
    archive: Path | None,
) -> dict[str, Any]:
    reader = BlockReader(paper, rows, pictures)
    front = read_front(paper)
    reader.texts.hidden += front.hidden
    reader.front_end = front.end
    root = paper.outline.root
    title = reader.texts.pair(*front.title) if front.title else None
    blocks = reader.floats.opening()
    if front.abstract:
        blocks += reader.abstract(front.abstract)
    blocks += reader.flow(root, root.inner, root.inner_end)
    _recover(paper, reader, front, blocks)
    references = read_references(paper, archive)
    _place_references(blocks, end=paper.source.end, wanted=bool(references))
    _level(blocks)
    return {
        "title": title,
        "authors": front.authors,
        "blocks": blocks,
        "labels": _finish(paper, blocks),
        "references": references,
    }


def _recover(
    paper: Paper, reader: BlockReader, front: Front, blocks: list[Block]
) -> None:
    """把漏掉的译块补回它在原文中的位置。"""
    done = [*reader.floats.done, *front.hidden]
    for chunk in paper.chunks:
        if chunk.start < paper.source.body or chunk.seq in reader.texts.used:
            continue
        if any(a <= chunk.start < b for a, b in done):
            continue
        if text := reader.texts.read(mark("CHUNK", chunk.seq)):
            index = bisect_right(blocks, chunk.start, key=lambda b: b["at"])
            blocks.insert(index, {"type": "para", "at": chunk.start, "text": text})
            log.info("reading: chunk %d placed by its position", chunk.seq)


def _place_references(blocks: list[Block], *, end: int, wanted: bool) -> None:
    """参考文献只排一处；论文没有写明位置时放在最后，一条也没读到就不排。"""
    found = [block for block in blocks if block["type"] == "references"]
    for block in found[0 if not wanted else 1 :]:
        blocks.remove(block)
    if wanted and not found:
        blocks.append({"type": "references", "at": end})


def walk(blocks: list[Block]) -> Iterator[Block]:
    """先序遍历全部内容块与列表项。"""
    for block in blocks:
        yield block
        for name in _NESTED:
            yield from walk(block.get(name, []))


def _level(blocks: list[Block]) -> None:
    r"""标题级别从 1 数起，不论论文用的是 ``\chapter`` 还是 ``\section``。"""
    headings = [block for block in walk(blocks) if block["type"] == "heading"]
    top = min((block["level"] for block in headings), default=1)
    for block in headings:
        block["level"] -= top - 1


def _finish(paper: Paper, blocks: list[Block]) -> dict[str, str]:
    """给内容块编号，返回标签 → 所在内容块；``at`` 只在拼装时用，这里去掉。

    编号写明块从哪个文件的第几个字开始。读到哪里是按编号存的，按顺序编的话，前面多出
    一张图，后面的编号就都指到了别的段落。
    """
    places: list[tuple[int, str]] = []
    taken: Counter[str] = Counter()
    for block in walk(blocks):
        file, offset = paper.source.origin(at := block.pop("at"))
        block["id"] = name = f"{file}:{offset}"
        if taken[name]:  # 从同一处开始的几块，由外到内
            block["id"] += f"+{taken[name]}"
        taken[name] += 1
        places.append((at, block["id"]))
    places.sort(key=lambda place: place[0])
    starts = [at for at, _ in places]
    labels: dict[str, str] = {}
    for key, label in paper.outline.labels.items():
        index = bisect_right(starts, label.at) - 1
        if index >= 0:
            labels[key] = places[index][1]
    return labels
