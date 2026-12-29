"""可视化内容块的公共环节：告诉模型怎么写、从输出流里取出、落地前核对。

提问、今日故事与单篇精读都经过这里，块的格式和「原文可查」的含义因此全站
一致：``found`` 表示引文逐字见于某一页，``numbers`` 表示所配数值也写在引文里。
两者都不证明结论成立，界面措辞须以此为限。
"""

from __future__ import annotations

import ast
import json
import math
import operator
import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from pydantic import BaseModel, TypeAdapter, ValidationError

from texlate.server.schemas.blocks import (
    Block,
    Cite,
    EquationBlock,
    ExplorerBlock,
    FigureBlock,
    FlowBlock,
    HeatmapBlock,
    LinesBlock,
    PapersBlock,
    ProseBlock,
    QuoteBlock,
    ScatterBlock,
    TableBlock,
)

if TYPE_CHECKING:
    from collections.abc import Callable, Collection, Mapping

    from texlate.server.evidence import Pages

# ---------- 写作说明 ----------

_RULES = """\
输出格式: 每行一个 JSON 对象, 一行写完一块; 不加代码围栏、编号、数组括号或任何说明。
字符串里的双引号与反斜杠须转义, 公式里的反斜杠写成两个。
写法:
- 第一块用 prose 写一句话结论, 不超过 60 字。第二块放最能说明问题的图或表。
- 能用图、表、流程说清的就不写长段落; 同一组数据只出现一次; 不写客套和总结套话。
- 图表标题直接写结论, 例如「超过 32K 后准确率下降」, 不写「准确率变化图」。
- 数字只能来自资料, 照抄数值与单位, 不换算、不估读曲线; 没有对照基线的数字不单独放大。
- 每个来自论文的数字和论断都配 cite。page 是资料标注的物理页序; quote 从该页逐字复制
  同一行里连续的一小段, 保留原语言与标点, 含有所配的数字更好。程序会逐字核对,
  对不上的出处会被去掉。
- 你自己的推论以「推断」开头, 不配 cite。
- 用简明中文, 术语可保留英文; 不确定就少写一块, 不要凑数。
"""

_CITE = '{"paper":"","page":3,"quote":"原文片段"}'
_SHAPES = {
    "prose": '{"type":"prose","text":"支持 **加粗**、- 列表和 $公式$。[1]","cites":['
    + _CITE
    + "]}  text 里的 [1] 指 cites 第一项",
    "stats": '{"type":"stats","title":"","items":[{"value":"2.3×","label":"推理提速",'
    '"unit":"","note":"相对自回归, batch=1","cite":' + _CITE + "}]}"
    "  一到四个关键数字, note 写对照基线与条件",
    "bars": '{"type":"bars","title":"结论","unit":"%","better":"higher","items":['
    '{"label":"方法名","value":71.2,"group":"","highlight":false,"cite":'
    + _CITE
    + '}],"note":"条件"}  二到十二根, 只突出一根; group 相同的归为一组',
    "lines": '{"type":"lines","title":"结论","x_label":"","y_label":"",'
    '"x_scale":"linear|log|category","series":[{"name":"","highlight":true,'
    '"points":[{"x":1,"y":2.5}]}],"note":"","cite":' + _CITE + "}"
    "  资料给出具体数值才用, 至少三个点",
    "scatter": '{"type":"scatter","title":"结论","x_label":"成本 (美元)",'
    '"y_label":"准确率 (%)","x_scale":"linear","points":[{"label":"","x":1,"y":2,'
    '"paper":"","highlight":false,"cite":' + _CITE + '}],"note":""}  两个量的取舍',
    "heatmap": '{"type":"heatmap","title":"结论","x_labels":["",""],"y_labels":["",""],'
    '"values":[[1,null],[2,3]],"unit":"","note":"","cite":' + _CITE + "}"
    "  values 按行给出, 缺失写 null",
    "table": '{"type":"table","title":"","columns":[{"label":"","paper":"",'
    '"align":"left"}],"rows":[{"label":"行名","cells":[{"text":"","mark":"yes|partial|no|",'
    '"cite":' + _CITE + '}],"highlight":false}],"note":""}'
    "  每行 cells 数量与 columns 相同, 不超过五列",
    "flow": '{"type":"flow","title":"","nodes":[{"id":"a","label":"不超过 10 字",'
    '"detail":"点开后的说明","kind":"input|data|model|step|loss|output","cite":'
    + _CITE
    + '}],"edges":[{"source":"a","target":"b","label":""}],"note":""}  三到九个节点',
    "timeline": '{"type":"timeline","title":"","items":[{"date":"2024-08","title":"",'
    '"detail":"","paper":""}]}',
    "tree": '{"type":"tree","title":"","root":{"label":"","detail":"","paper":"",'
    '"children":[]}}  分类或思路拆解, 不超过三层',
    "papers": '{"type":"papers","title":"","items":[{"paper":"论文键","reason":"理由"}]}',
    "quote": '{"type":"quote","text":"原文","translation":"译文","cite":' + _CITE + "}",
    "callout": '{"type":"callout","tone":"insight|warning|question|idea","title":"",'
    '"text":""}',
    "equation": '{"type":"equation","title":"","latex":"L = a\\\\,C^{-\\\\alpha}","terms":'
    '[{"symbol":"C","meaning":"训练算力"}],"text":"一句话说明","cite":' + _CITE + "}"
    "  symbol 须原样出现在 latex 里",
    "explorer": '{"type":"explorer","title":"","text":"假设与适用范围","inputs":'
    '[{"id":"n","label":"","min":1,"max":64,"step":1,"value":8,"unit":"","scale":'
    '"linear|log"}],"outputs":[{"id":"y","label":"","expr":"1-(1-p)^n","unit":""}],'
    '"x":"n","y":"y","cite":' + _CITE + "}  资料给出公式或关系时才用; expr 只能用"
    " + - * / ^ 括号、参数 id 与 exp log log2 sqrt min max abs",
    "figure": '{"type":"figure","paper":"","figure":"资料里列出的图编号",'
    '"text":"一句话说看图的重点"}',
}


def guide(*types: str) -> str:
    """给模型的写作说明；``types`` 限定可用的块，缺省为全部。"""
    shapes = "\n".join(_SHAPES[name] for name in (types or _SHAPES))
    return f"{_RULES}可用的块（字段名照抄，不需要的可省略）:\n{shapes}\n"


# ---------- 从输出流里取出对象 ----------

_BAD_ESCAPE = re.compile(r'\\(?!["\\/bfnrtu])')


class ObjectStream:
    """从任意切分的文本里依次取出顶层 JSON 对象，围栏、说明与数组括号一律跳过。"""

    def __init__(self) -> None:
        """从空缓冲开始；``broken`` 记录无法解析的对象数。"""
        self.broken = 0
        self._text = ""
        self._at = 0
        self._depth = 0
        self._quoted = False
        self._escaped = False

    def feed(self, text: str) -> list[dict[str, Any]]:
        """追加一段输出，返回其中刚刚完整的对象。"""
        self._text += text
        found: list[dict[str, Any]] = []
        while self._at < len(self._text):
            char = self._text[self._at]
            self._at += 1
            if self._depth:
                self._scan(char)
                if self._depth == 0:
                    found.extend(self._decode(self._text[: self._at]))
                    self._text, self._at = self._text[self._at :], 0
            elif char == "{":
                self._text = self._text[self._at - 1 :]
                self._at = self._depth = 1
        if self._depth == 0:
            self._text, self._at = "", 0
        return found

    def _scan(self, char: str) -> None:
        """对象内部逐字推进，只跟踪字符串边界与括号层数。"""
        if self._quoted:
            if self._escaped or char == "\\":
                self._escaped = not self._escaped
            elif char == '"':
                self._quoted = False
        elif char == '"':
            self._quoted = True
        else:
            self._depth += {"{": 1, "}": -1}.get(char, 0)

    def _decode(self, chunk: str) -> list[dict[str, Any]]:
        """解析一个对象；公式里漏转义的反斜杠先补上再试一次。"""
        for text in (chunk, _BAD_ESCAPE.sub(r"\\\\", chunk)):
            try:
                value = json.loads(text, strict=False)
            except ValueError:
                continue
            return [value]
        self.broken += 1
        return []


# ---------- 核对 ----------

_BLOCK: TypeAdapter[Block] = TypeAdapter(Block)
_MARK = re.compile(r"\s?\[(\d{1,2})\]")
_NUMBER = re.compile(r"(?<![\w.])\d[\d,]*(?:\.\d+)?")
#: 合法转义恰好与 LaTeX 命令同形时，JSON 解析会把它们变成控制字符
_CONTROL = str.maketrans({"\b": r"\b", "\f": r"\f"})
_LATEX_CONTROL = str.maketrans({"\b": r"\b", "\f": r"\f", "\t": r"\t", "\r": r"\r"})
_LATEX_NEWLINE = re.compile(r"\n(?=(?:u|abla|eq?|ot|i|parallel|mid)(?![a-z]))")


@dataclass(frozen=True, slots=True)
class Sources:
    """一次生成所依据的资料。

    ``papers`` 是可供引用的分页原文；``current`` 为出处省略论文键时所指的论文；
    ``known`` 是块里允许出现的论文键，缺省同 ``papers``；``figures`` 是可引用的
    ``(论文键, 图编号)``。
    """

    papers: Mapping[str, Pages]
    current: str = ""
    known: Collection[str] = ()
    figures: Collection[tuple[str, str]] = ()

    def names(self, key: str) -> bool:
        """块里能否出现这个论文键。"""
        return key in self.papers or key in self.known

    def confirm(self, cite: Cite) -> bool:
        """在原文中定位一处引文，命中时回填真实页码。"""
        cite.found = cite.numbers = False
        cite.paper = cite.paper or self.current
        pages = self.papers.get(cite.paper)
        page = pages.locate(cite.quote, cite.page) if pages else None
        if page is None:
            return False
        cite.page, cite.found = page, True
        return True


def read_block(record: dict[str, Any], sources: Sources) -> Block | None:
    """把一个对象校验成块并核对出处；格式不符或失去依据时返回 ``None``。"""
    try:
        block = _BLOCK.validate_python(_mend(record))
    except ValidationError:
        return None
    if not _sound(block, sources):
        return None
    if isinstance(block, ProseBlock):
        _settle_prose(block, sources)
        return block if block.text else None
    if isinstance(block, QuoteBlock):
        return block if sources.confirm(block.cite) else None
    if isinstance(block, PapersBlock):
        block.items = [item for item in block.items if sources.names(item.paper)]
        return block if block.items else None
    _settle(block, sources)
    return block


def _mend(value: Any, *, latex: bool = False) -> Any:  # noqa: ANN401 -- 任意 JSON 值
    """还原被 JSON 转义误解成控制字符的 LaTeX 命令。"""
    if isinstance(value, str):
        if not latex:
            return value.translate(_CONTROL)
        return _LATEX_NEWLINE.sub(r"\\n", value).translate(_LATEX_CONTROL)
    if isinstance(value, list):
        return [_mend(item, latex=latex) for item in value]
    if isinstance(value, dict):
        return {
            key: _mend(item, latex=latex or key in {"latex", "symbol"})
            for key, item in value.items()
        }
    return value


def _settle_prose(block: ProseBlock, sources: Sources) -> None:
    """去掉查无原文的出处，并把正文里的角标改到新的序号。"""
    order: dict[int, int] = {}
    kept: list[Cite] = []
    for index, cite in enumerate(block.cites, 1):
        if sources.confirm(cite):
            kept.append(cite)
            order[index] = len(kept)

    def renumber(mark: re.Match[str]) -> str:
        index = order.get(int(mark[1]))
        return f"[{index}]" if index else ""

    block.text = _MARK.sub(renumber, block.text).strip()
    block.cites = kept


def _settle(part: BaseModel, sources: Sources) -> None:
    """逐层核对出处并清掉未知的论文键。"""
    for name in type(part).model_fields:
        value = getattr(part, name)
        if isinstance(value, Cite):
            if sources.confirm(value):
                value.numbers = _numbers_match(part, value.quote)
            else:
                setattr(part, name, None)
        elif name == "paper" and value and not sources.names(value):
            setattr(part, name, "")
        elif isinstance(value, BaseModel):
            _settle(value, sources)
        elif isinstance(value, list):
            for item in value:
                if isinstance(item, BaseModel):
                    _settle(item, sources)


def _numbers(text: str) -> list[float]:
    return [float(found.replace(",", "")) for found in _NUMBER.findall(text)]


def _numbers_match(part: BaseModel, quote: str) -> bool:
    """构件自己的数值是否都写在引文里；允许小数与百分数两种写法。"""
    claimed = [
        number
        for name in ("value", "x", "y", "text")
        if (value := getattr(part, name, None)) not in (None, "")
        for number in _numbers(str(value))
    ]
    written = _numbers(quote)
    return bool(claimed) and all(
        any(math.isclose(n * scale, w) for w in written for scale in (1, 100, 0.01))
        for n in claimed
    )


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
    xs = [point.x for line in block.series for point in line.points]
    numeric = [x for x in xs if not isinstance(x, str)]
    if len(numeric) < len(xs):
        block.x_scale = "category"
    elif block.x_scale == "log" and min(numeric) <= 0:
        block.x_scale = "linear"
    return True


def _sound_scatter(block: ScatterBlock) -> bool:
    if block.x_scale == "log" and min(point.x for point in block.points) <= 0:
        block.x_scale = "linear"
    return True


def _sound_equation(block: EquationBlock) -> bool:
    block.terms = [term for term in block.terms if term.symbol in block.latex]
    return True


def _sound(block: Block, sources: Sources) -> bool:
    """结构检查：能修正的就地修正，画不出来的返回假。"""
    if isinstance(block, FigureBlock):
        block.paper = block.paper or sources.current
        return (block.paper, block.figure) in sources.figures
    if isinstance(block, TableBlock):
        return all(len(row.cells) == len(block.columns) for row in block.rows)
    check: Any = {
        FlowBlock: _sound_flow,
        HeatmapBlock: _sound_heatmap,
        LinesBlock: _sound_lines,
        ScatterBlock: _sound_scatter,
        EquationBlock: _sound_equation,
        ExplorerBlock: _sound_explorer,
    }.get(type(block))
    return check is None or check(block)


# ---------- 可调小模型的表达式 ----------

_BINARY: dict[type[ast.operator], Callable[[float, float], float]] = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Pow: operator.pow,
}
_CALLS: dict[str, Callable[..., float]] = {
    "exp": math.exp,
    "log": math.log,
    "log2": math.log2,
    "sqrt": math.sqrt,
    "min": min,
    "max": max,
    "abs": abs,
}


def evaluate(expr: str, names: Mapping[str, float]) -> float | None:
    """计算块内表达式；写法越界、结果无穷或不是实数时返回 ``None``。"""

    def walk(node: ast.AST) -> float:
        if isinstance(node, ast.Constant) and isinstance(node.value, int | float):
            return float(node.value)
        if isinstance(node, ast.Name) and node.id in names:
            return names[node.id]
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub | ast.UAdd):
            value = walk(node.operand)
            return -value if isinstance(node.op, ast.USub) else value
        if isinstance(node, ast.BinOp) and type(node.op) in _BINARY:
            return _BINARY[type(node.op)](walk(node.left), walk(node.right))
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id in _CALLS
            and node.args
            and not node.keywords
        ):
            return _CALLS[node.func.id](*map(walk, node.args))
        raise ValueError(expr)

    try:
        value = walk(ast.parse(expr.replace("^", "**").strip(), mode="eval").body)
    except (ArithmeticError, SyntaxError, TypeError, ValueError, RecursionError):
        return None
    # 负数的分数次幂得到复数
    return value if isinstance(value, float) and math.isfinite(value) else None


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


__all__ = ["ObjectStream", "Sources", "evaluate", "guide", "read_block"]
