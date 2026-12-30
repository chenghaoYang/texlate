"""可视化内容块的公共环节：告诉模型怎么写、从输出流里取出、落地前核对。

提问、今日故事与单篇精读都经过这里，块的格式和「原文可查」的含义因此全站
一致：``found`` 表示引文逐字见于某一页，``numbers`` 表示所配数值也写在引文里。
两者都不证明结论成立，界面措辞须以此为限。出处与数值怎么核对见 ``grounding``。
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any

from pydantic import TypeAdapter, ValidationError

from texlate.server.explore.excerpt import curled
from texlate.server.explore.expression import evaluate
from texlate.server.explore.grounding import Sources, expand, settle
from texlate.server.schemas.blocks import (
    BarsBlock,
    Block,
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
    StatsBlock,
    TableBlock,
)

# ---------- 写作说明 ----------

_RULES = """\
输出格式: 每行一个 JSON 对象, 一行写完一块; 不加代码围栏、编号、数组括号或任何说明。
字符串里的双引号与反斜杠须转义, 公式里的反斜杠写成两个。
写法:
- 第一块用 prose 写一句话结论, 不超过 60 字。第二块放最能说明问题的图或表。
- 能用图、表、流程说清的就不写长段落; 同一组数据只出现一次; 不写客套和总结套话。
- 图表标题直接写结论, 例如「超过 32K 后准确率下降」, 不写「准确率变化图」。
- 数字只能来自资料, 照抄数值与单位, 不换算、不估读曲线; 没有对照基线的数字不单独放大。
  图表的标题、名称和 note 里的数也要查得到, 自己算的写明「推算」, 不然连那句话一起去掉。
{cite}
- 你自己的推论以「推断」开头, 不配出处。
- 用简明中文, 术语可保留英文; 不确定就少写一块, 不要凑数。
"""

_QUOTED = """\
- 每个来自论文的数字和论断都配 cite。page 是资料标注的物理页序; quote 从该页逐字复制
  连续的一小段 (表格只抄同一行), 保留原语言与标点, 含有所配的数字更好。程序会逐字核对,
  对不上的会在读者面前标成没找到出处。正文里的 [1] 指 cites 第一项。"""
_NUMBERED = """\
- 每个来自论文的数字和论断都配出处, 写资料里那条原文的编号, 例如 "cite":"E3"; 正文写在
  句末方括号里, 两处就写 [E3][E7]。选句子里就写着这个数的那一条; 图表里的数如果没写在
  所配的原文里会被去掉, 所以找不到编号可配的数字不要写。读者看不到编号, 标题、note 和说明里要提
  某条原文时写它是哪个方法、哪张表。"""

_CITE = '{"paper":"","page":3,"quote":"原文片段"}'
#: 正文句末的角标和它所指的出处
_MARKED = '[1]","cites":[' + _CITE + "]}"
_SHAPES = {
    "prose": '{"type":"prose","text":"支持 **加粗**、- 列表和 $公式$。' + _MARKED,
    "stats": '{"type":"stats","title":"","items":[{"value":"2.3×","label":"推理提速",'
    '"unit":"","note":"相对自回归, batch=1","cite":' + _CITE + "}]}"
    "  一到四个关键数字, note 写对照基线与条件",
    "bars": '{"type":"bars","title":"结论","unit":"%","better":"higher","items":['
    '{"label":"方法名","value":71.2,"group":"","highlight":false,"cite":'
    + _CITE
    + '}],"note":"条件"}  二到十二根, 只突出一根; group 相同的归为一组',
    "lines": '{"type":"lines","title":"结论","x_label":"","y_label":"",'
    '"x_scale":"linear|log|category","series":[{"name":"方法名","highlight":true,'
    '"points":[{"x":1,"y":2.5}]}],"note":"","cite":' + _CITE + "}"
    "  资料给出具体数值才用, 至少三个点",
    "scatter": '{"type":"scatter","title":"结论","x_label":"成本 (美元)",'
    '"y_label":"准确率 (%)","x_scale":"linear","points":[{"label":"方法名","x":1,"y":2,'
    '"paper":"","highlight":false,"cite":' + _CITE + '}],"note":""}  两个量的取舍',
    "heatmap": '{"type":"heatmap","title":"结论","x_labels":["32","64"],"y_labels":["甲","乙"],'
    '"values":[[1,null],[2,3]],"unit":"","note":"","cite":' + _CITE + "}"
    "  values 按行给出, 缺失写 null",
    "table": '{"type":"table","title":"","columns":[{"label":"列名","paper":"",'
    '"align":"left"}],"rows":[{"label":"行名","cells":[{"text":"","mark":"yes|partial|no|",'
    '"cite":' + _CITE + '}],"highlight":false}],"note":""}'
    "  每行 cells 数量与 columns 相同, 不超过五列",
    "flow": '{"type":"flow","title":"结论","nodes":[{"id":"a","label":"不超过 10 字",'
    '"detail":"点开后的说明","kind":"input|data|model|step|loss|output","cite":'
    + _CITE
    + '}],"edges":[{"source":"a","target":"b","label":""}],"note":""}  三到九个节点',
    "timeline": '{"type":"timeline","title":"结论","items":[{"date":"2024-08","title":"事件",'
    '"detail":"","paper":"","cite":' + _CITE + "}]}",
    "tree": '{"type":"tree","title":"结论","root":{"label":"名称","detail":"","paper":"",'
    '"cite":' + _CITE + ',"children":[]}}  分类或思路拆解, 不超过三层',
    "papers": '{"type":"papers","title":"","items":[{"paper":"论文键","reason":"理由",'
    '"cite":' + _CITE + "}]}",
    "quote": '{"type":"quote","text":"原文","translation":"译文","cite":' + _CITE + "}",
    "callout": '{"type":"callout","tone":"insight|warning|question|idea","title":"",'
    '"text":"正文。' + _MARKED,
    "equation": '{"type":"equation","title":"","latex":"L = a\\\\,C^{-\\\\alpha}","terms":'
    '[{"symbol":"C","meaning":"训练算力"}],"text":"一句话说明","cite":' + _CITE + "}"
    "  symbol 须原样出现在 latex 里",
    "explorer": '{"type":"explorer","title":"结论","text":"假设与适用范围","inputs":'
    '[{"id":"n","label":"样本数","min":1,"max":64,"step":1,"value":8,"unit":"","scale":'
    '"linear|log"}],"outputs":[{"id":"y","label":"命中率","expr":"1-0.9^n","unit":""}],'
    '"x":"n","y":"y","cite":' + _CITE + "}  资料给出公式或关系时才用; expr 只能用"
    " + - * / ^ 括号、参数 id 与 exp log log2 sqrt min max abs",
    "figure": '{"type":"figure","paper":"","figure":"资料里列出的图编号",'
    '"text":"一句话说看图的重点"}',
}


def guide(*types: str, numbered: bool = False) -> str:
    """给模型的写作说明；``types`` 限定可用的块，缺省为全部。

    ``numbered`` 为真时资料里的论文与原文已编好代号，模型只写代号，不再自己抄引文。
    """
    shapes = [_SHAPES[name] for name in (types or _SHAPES)]
    if numbered:
        codes = {_MARKED: '[E3]"}', _CITE: '"E3"', "论文键": "论文3"}
        for full, code in codes.items():
            shapes = [shape.replace(full, code) for shape in shapes]
    rules = _RULES.replace("{cite}", _NUMBERED if numbered else _QUOTED)
    listed = "\n".join(shapes)
    return f"{rules}可用的块（字段名照抄，不需要的可省略）:\n{listed}\n"


# ---------- 从输出流里取出对象 ----------

_BAD_ESCAPE = re.compile(r'\\(?!["\\/bfnrtu])')
#: 双引号依次分为：已经转义的、像字符串开头的、像结尾的，其余的漏了转义
_QUOTE = re.compile(
    r'(\\.|[{\[,:]\s*"|"(?=\s*(?:[}\]:]|,\s*(?:["{\[\d-]|true|false|null))))|"'
)
_OBJECT = re.compile(r'\{\s*"')
#: 一行开头的对象，正写到第一个字段名的前引号
_LINE = re.compile(r'(?<=\n)\{\s*"$')
#: 这几个字段只会是一块或结尾那一行的第一个，正写到后引号；里层的对象从不这样开头
_RECORD = re.compile(r'\{\s*"(?:type|part|followups|questions)"$')
#: 认对象的开头时往回看这么多个字
_NEAR = 40
_JSON = json.JSONDecoder(strict=False)


class ObjectStream:
    """从任意切分的文本里依次取出顶层 JSON 对象，围栏、说明与数组括号一律跳过。

    约定每个对象独占一行。漏了转义的双引号、少写的右花括号都会让程序找不到对象的结尾；
    看到下一个对象的开头就重新认起，写坏的那一个补得好就补，补不好才丢掉。整份回答又
    包在一个对象里的，照样逐个取出。
    """

    def __init__(self, last: str = "") -> None:
        """``last`` 是结尾那一行才有的字段名，例如追问建议；不关心有没有写完时不给。"""
        #: 无法解析的对象数
        self.broken = 0
        #: 收到过结尾那一行；没有收到就是没写完
        self.ended = False
        self._last = last
        self._text = ""
        self._at = 0
        self._depth = 0
        self._quoted = False
        self._escaped = False
        #: 正在读外面包着的那个对象
        self._wrapped = False

    def feed(self, text: str) -> list[dict[str, Any]]:
        """追加一段输出，返回其中刚刚完整的对象。"""
        self._text += text
        found: list[dict[str, Any]] = []
        while self._at < len(self._text):
            char = self._text[self._at]
            self._at += 1
            if self._depth == 0:
                self._seek(char)
            elif start := self._next(char):
                found.extend(self._give_up(self._text[:start].rstrip()))
                self._begin(start)
            else:
                self._scan(char)
                if self._depth == 0:
                    found.extend(self._decode(self._text[: self._at]))
                    self._text, self._at = self._text[self._at :], 0
        if self._depth == 0:
            self._text, self._at = "", 0
        return found

    def close(self) -> list[dict[str, Any]]:
        """输出到此为止。写到一半的对象补得好就返回，补不好的计入 ``broken``。"""
        rest = self._text if self._depth else ""
        if self._last and f'"{self._last}"' in rest:
            # 结尾那一行只差右花括号，也算写完了；写到一半的块则宁可重写。
            rest += "}" * self._depth
        self._text, self._at, self._depth = "", 0, 0
        return self._decode(rest) if rest else []

    def _begin(self, start: int) -> None:
        """从 ``start`` 处的左花括号开始认一个新对象。"""
        self._text = self._text[start:]
        self._at = self._depth = 1
        self._quoted = self._escaped = False

    def _seek(self, char: str) -> None:
        """在对象之外，找下一个对象的开头。"""
        if char == "{":
            self._begin(self._at - 1)
        elif self._wrapped and char in '"}':
            self._wrapped = False
            if char == '"':
                # 外面那个对象剩下的字段自成一个，由它自己的右花括号收尾。
                self._text = "{" + self._text[self._at - 1 :]
                self._begin(0)

    def _next(self, char: str) -> int:
        """这一个还没收尾，却已经写起下一个时，下一个的起点；否则为 0。"""
        if char != '"':
            return 0
        near = max(self._at - _NEAR, 1), self._at
        if record := _RECORD.search(self._text, *near):
            return record.start()
        line = _LINE.search(self._text, *near)
        # 引号配错了对，或者前面不是该接着写一个值的地方，才说明上一个没有收尾。
        if line and (
            self._quoted or self._text[: line.start()].rstrip()[-1] not in "[,:"
        ):
            return line.start()
        return 0

    def _give_up(self, chunk: str) -> list[dict[str, Any]]:
        """不再等 ``chunk`` 收尾：可能少写了右花括号，也可能是包在外面的那一层。"""
        if chunk.endswith("[") and '"type"' not in chunk:
            self._wrapped = True
            return []
        return self._decode(chunk.rstrip(",") + "}" * self._depth)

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
        """解析一个对象；漏了转义的反斜杠和双引号依次补上再试。"""
        slashed = _BAD_ESCAPE.sub(r"\\\\", chunk)
        for text in (chunk, slashed, _QUOTE.sub(lambda m: m[1] or r"\"", slashed)):
            try:
                value, _ = _JSON.raw_decode(text)
            except ValueError:
                continue
            self.ended = self.ended or self._last in value
            return [value]
        # 说明文字里也会有花括号，后面跟着字段名的才是对象。
        self.broken += bool(_OBJECT.match(chunk))
        return []


# ---------- 核对 ----------

_BLOCK: TypeAdapter[Block] = TypeAdapter(Block)
#: 合法转义恰好与 LaTeX 命令同形时，JSON 解析会把它们变成控制字符
_CONTROL = str.maketrans({"\b": r"\b", "\f": r"\f"})
_LATEX_CONTROL = str.maketrans({"\b": r"\b", "\f": r"\f", "\t": r"\t", "\r": r"\r"})
_LATEX_NEWLINE = re.compile(r"\n(?=(?:u|abla|eq?|ot|i|parallel|mid)(?![a-z]))")


@dataclass(frozen=True, slots=True)
class Checked:
    """一块的核对结果。

    ``block`` 为 ``None`` 表示格式不符或失去依据，``unfounded`` 为真时是后一种；
    ``dropped`` 是因此去掉的处数，整块去掉至少计一处。
    """

    block: Block | None
    dropped: int = 0
    unfounded: bool = False


def check_block(record: dict[str, Any], sources: Sources) -> Checked:
    """把一个对象校验成块，核对出处与数值。"""
    try:
        block = _BLOCK.validate_python(expand(_mend(record), sources))
    except ValidationError:
        return Checked(None, 1)
    if not _sound(block, sources):
        return Checked(None, 1)
    dropped = settle(block, sources)
    if _drawable(block):
        return Checked(block, dropped)
    return Checked(None, dropped or 1, unfounded=dropped > 0)


def read_block(record: dict[str, Any], sources: Sources) -> Block | None:
    """只要块、不计处数时的 ``check_block``。"""
    return check_block(record, sources).block


def skip_unreadable(saved: Any) -> None:  # noqa: ANN401 -- 任意 JSON 值
    """存档里各处 ``blocks`` 中已经不合现在格式的块就地去掉，其余内容不受影响。"""
    if isinstance(saved, dict):
        if isinstance(saved.get("blocks"), list):
            saved["blocks"] = [item for item in saved["blocks"] if _readable(item)]
        for item in saved.values():
            skip_unreadable(item)
    elif isinstance(saved, list):
        for item in saved:
            skip_unreadable(item)


def _readable(item: object) -> bool:
    try:
        _BLOCK.validate_python(item)
    except ValidationError:
        return False
    return True


def _mend(value: Any, name: str = "", *, latex: bool = False) -> Any:  # noqa: ANN401 -- 任意 JSON 值
    """还原被 JSON 转义误解成控制字符的 LaTeX 命令，统一引号；``name`` 是所在的字段。"""
    if isinstance(value, str):
        if latex:
            return _LATEX_NEWLINE.sub(r"\\n", value).translate(_LATEX_CONTROL)
        text = value.translate(_CONTROL)
        return text if name == "quote" else curled(text)
    if isinstance(value, list):
        return [_mend(item, name, latex=latex) for item in value]
    if isinstance(value, dict):
        return {
            key: _mend(item, key, latex=latex or key in {"latex", "symbol"})
            for key, item in value.items()
        }
    return value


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


#: 去掉对不上的部分以后，至少还要剩这么多项才撑得起一块
_LEAST: dict[type[Block], tuple[str, int]] = {
    StatsBlock: ("items", 1),
    PapersBlock: ("items", 1),
    BarsBlock: ("items", 2),
    ScatterBlock: ("points", 2),
    LinesBlock: ("series", 1),
    TableBlock: ("rows", 1),
}


def _drawable(block: Block) -> bool:
    if isinstance(block, ProseBlock):
        return bool(block.text)
    if isinstance(block, QuoteBlock):
        return bool(block.cite) and block.cite.found
    if isinstance(block, HeatmapBlock):
        return any(cell is not None for row in block.values for cell in row)
    name, least = _LEAST.get(type(block), ("type", 0))
    return len(getattr(block, name)) >= least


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


__all__ = [
    "Checked",
    "ObjectStream",
    "Sources",
    "check_block",
    "guide",
    "read_block",
    "skip_unreadable",
]
