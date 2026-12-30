"""把助手写的一个对象整理成块：写得不规矩的地方能修就修，修不好的单独去掉。

一个字段写坏了，不该丢掉整张图；连块本身必填的内容都缺了才作废。这里只管格式，写的话
有没有依据由 ``grounding`` 核对。
"""

from __future__ import annotations

import math
import re
from operator import itemgetter
from typing import TYPE_CHECKING, Any, Final

from pydantic import TypeAdapter, ValidationError

from texlate.server.explore.expression import evaluate
from texlate.server.explore.units import level
from texlate.server.schemas.blocks import (
    Block,
    EquationBlock,
    ExplorerBlock,
    FlowBlock,
    HeatmapBlock,
    LinesBlock,
    ScatterBlock,
    TableBlock,
)

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Iterator, Sequence

_BLOCK: Final[TypeAdapter[Block]] = TypeAdapter(Block)
#: 位置有意义的几个列表：写坏的一项换成空的，抽掉会让后面的都错位
_BLANK: Final[dict[str, Callable[[], object]]] = {
    "cells": dict,
    "cites": dict,
    "columns": lambda: {"label": "—"},
    "values": lambda: None,
    "x_labels": lambda: "—",
    "y_labels": lambda: "—",
}
#: 只写了文字的格子和列名，该放在哪个字段里
_SHORT: Final = {"cells": "text", "columns": "label"}
#: 改回缺省也不少什么的错处：对齐方式、要不要突出，和本来就会重新核对的页码
_TRIFLES: Final = {
    *("literal_error", "bool_parsing", "bool_type"),
    *("int_parsing", "int_type", "int_from_float"),
}


def shape(record: dict[str, Any]) -> tuple[Block | None, int]:
    """整理成块，并返回写坏了、没能留下的有几处；整块作废时没有块，也算一处。"""
    draft = _Draft(record)
    while True:
        level(record)
        try:
            block = _BLOCK.validate_python(record)
        except ValidationError as error:
            if not draft.prune(error.errors(include_url=False, include_input=False)):
                return None, max(draft.lost, 1)
        else:
            sound = _sound(block)
            return (block, draft.lost) if sound else (None, draft.lost + 1)


def readable(saved: object) -> bool:
    """存档里的一块还合不合现在的格式。"""
    try:
        _BLOCK.validate_python(saved)
    except ValidationError:
        return False
    return True


class _Draft:
    """正在整理的一个对象；``lost`` 是到此为止去掉了几处。"""

    def __init__(self, record: dict[str, Any]) -> None:
        self._record = record
        #: 已经为它计过一处的构件；留着引用，免得编号被别的对象重用
        self._hurt: dict[int, object] = {}
        # 没列出几项只由程序来数。
        record.pop("omitted", None)
        self.lost = _align(record) if record.get("type") == "table" else 0

    def prune(self, errors: Iterable[Any]) -> bool:
        """按校验报出的错处就地修改；没有能改的时返回假。"""
        spoiled: dict[tuple[int, int], tuple[list[Any], int, str]] = {}
        for error in errors:
            trail = [*_trail(self._record, error["loc"][1:])]
            if error["type"] != "missing" and trail:
                container, key, field = trail[-1]
                if self._mended(error, container, key, field):
                    continue
                # 气泡大小的缺省值也是一种大小，写坏了不能拿它顶替。
                if isinstance(container, dict) and key != "size":
                    self._forget(container, key, trifling=error["type"] in _TRIFLES)
                    continue
            items = [each for each in trail if isinstance(each[0], list)]
            if not items:
                return False
            container, key, field = items[-1]
            spoiled[id(container), key] = items[-1]
        # 从后往前去掉，前面各项的位置才不会变。
        ordered = sorted(spoiled.values(), key=itemgetter(1), reverse=True)
        return all(self._remove(*each) for each in ordered)

    def _mended(self, error: Any, container: Any, key: Any, field: str) -> bool:  # noqa: ANN401 -- 任意 JSON 值
        """看得出本意的就地改好：太长的截短，列表和格子写成了别的样子的换过来。"""
        value, kind = container[key], error["type"]
        if kind == "too_long" and self._record["type"] in _LISTINGS:
            most = error["ctx"]["max_length"]
            if field != "cells":
                rest = self._record.get("omitted", 0) + len(value) - most
                self._record["omitted"] = rest
            del value[most:]
        elif kind == "list_type" and isinstance(value, dict):
            container[key] = [value]
        elif kind == "model_type" and field in _SHORT and isinstance(value, _PLAIN):
            container[key] = {_SHORT[field]: value}
        elif field == "values" and isinstance(value, str) and not _DIGIT.search(value):
            # 格子里写着“-”“N/A”，就是空着。
            container[key] = None
        else:
            return False
        return True

    def _forget(self, part: dict[str, Any], key: str, *, trifling: bool) -> None:
        """去掉写坏的一个字段，下一遍校验时用缺省值。"""
        del part[key]
        if not trifling and id(part) not in self._hurt:
            self._hurt[id(part)] = part
            self.lost += 1

    def _remove(self, items: list[Any], index: int, field: str) -> bool:
        """去掉写坏的一项，或换成空的；已经是空的还不行时返回假。"""
        value = items[index]
        if field in _BLANK:
            blank = _BLANK[field]()
            if value == blank:
                return False
            items[index] = blank
        else:
            del items[index]
        self.lost += value is not None and id(value) not in self._hurt
        return True


#: 写多了可以只留前面几项的块，它们都有 ``omitted``
_LISTINGS: Final = {"stats", "bars", "lines", "scatter", "table", "timeline", "papers"}
_PLAIN: Final = (str, int, float)
_DIGIT: Final = re.compile(r"\d")


def _trail(record: Any, path: Sequence[str | int]) -> Iterator[tuple[Any, Any, str]]:  # noqa: ANN401 -- 任意 JSON 值
    """从外到里经过的每一层：容器、键，和所在的字段；到缺了的那个字段为止。"""
    node, field = record, ""
    for key in path:
        try:
            inner = node[key]
        except (KeyError, IndexError, TypeError):
            return
        field = key if isinstance(key, str) else field
        yield node, key, field
        node = inner


def _align(table: dict[str, Any]) -> int:
    """让每一行的格子和列对齐，就地改，返回去掉了几行。

    行名写在 ``label`` 里，助手有时在 ``columns`` 里也给它写一个表头，每一行就都少一格：
    去掉那个表头。只有几行少的，在行尾补空格子；多出来的不知道该归哪一列，去掉那一行。
    """
    columns, rows = table.get("columns"), table.get("rows")
    if not (isinstance(columns, list) and columns and isinstance(rows, list)):
        return 0
    listed = rows
    rows = [row for row in rows if isinstance(row, dict)]
    rows = [row for row in rows if isinstance(row.get("cells"), list)]
    first = columns[0] if isinstance(columns[0], dict) else {"label": columns[0]}
    named = all(row.get("label") for row in rows) and not first.get("paper")
    short = {len(row["cells"]) for row in rows} == {len(columns) - 1}
    # 只有一行时说不准是哪种情形，表头空着才算。
    if short and named and (len(rows) > 1 or not first.get("label")):
        del columns[0]
    for row in rows:
        row["cells"] += [{} for _ in range(len(columns) - len(row["cells"]))]
    long = [row for row in rows if len(row["cells"]) > len(columns)]
    listed[:] = [row for row in listed if row not in long]
    return len(long)


# ---------- 画不画得出来 ----------


def _sound(block: Block) -> bool:
    """结构检查：能修正的就地修正，画不出来的返回假。"""
    check: Any = {
        TableBlock: _sound_table,
        FlowBlock: _sound_flow,
        HeatmapBlock: _sound_heatmap,
        LinesBlock: _sound_lines,
        ScatterBlock: _sound_scatter,
        EquationBlock: _sound_equation,
        ExplorerBlock: _sound_explorer,
    }.get(type(block))
    return check is None or check(block)


def _sound_table(block: TableBlock) -> bool:
    return all(len(row.cells) == len(block.columns) for row in block.rows)


def _sound_flow(block: FlowBlock) -> bool:
    ids = [node.id for node in block.nodes]
    block.edges = [
        edge
        for edge in block.edges
        if edge.source in ids and edge.target in ids and edge.source != edge.target
    ]
    return len(set(ids)) == len(ids) and bool(block.edges)


def _sound_heatmap(block: HeatmapBlock) -> bool:
    width = len(block.x_labels)
    return len(block.values) == len(block.y_labels) and all(
        len(row) == width for row in block.values
    )


def _sound_lines(block: LinesBlock) -> bool:
    points = [point for line in block.series for point in line.points]
    if block.x_scale != "category" and all(_is_number(point.x) for point in points):
        # 只是有的加了引号；当成类别会等距排开，曲线就走样了。
        for point in points:
            point.x = float(point.x)
    xs = [point.x for point in points]
    numeric = [x for x in xs if not isinstance(x, str)]
    if len(numeric) < len(xs):
        block.x_scale = "category"
    elif block.x_scale == "log" and min(numeric) <= 0:
        block.x_scale = "linear"
    return True


def _is_number(x: float | str) -> bool:
    try:
        return math.isfinite(float(x))
    except ValueError:
        return False


def _sound_scatter(block: ScatterBlock) -> bool:
    if block.x_scale == "log" and min(point.x for point in block.points) <= 0:
        block.x_scale = "linear"
    return True


def _sound_equation(block: EquationBlock) -> bool:
    block.terms = [term for term in block.terms if term.symbol in block.latex]
    return True


def _sound_explorer(block: ExplorerBlock) -> bool:
    """参数范围合理且每个结果在初始取值处算得出来。"""
    for item in block.inputs:
        if item.min >= item.max or item.step <= 0:
            return False
        item.value = min(max(item.value, item.min), item.max)
        if item.scale == "log" and item.min <= 0:
            item.scale = "linear"
    names = {item.id: item.value for item in block.inputs}
    ids = {*names, *(item.id for item in block.outputs)}
    if len(ids) != len(block.inputs) + len(block.outputs):
        return False
    if block.x not in names or block.y not in ids - names.keys():
        block.x = block.y = ""
    return all(evaluate(item.expr, names) is not None for item in block.outputs)


__all__ = ["readable", "shape"]
