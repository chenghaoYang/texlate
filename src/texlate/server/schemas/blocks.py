"""模型撰写的可视化内容块：服务端逐块校验，前端按 ``type`` 渲染。

提问、今日刊与单篇精读共用这一套块，模型一次输出一块，校验不过的块直接丢弃。
写作说明与流式解析在 ``explore/blockio.py``，出处核对在 ``explore/grounding.py``。
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

_LOOSE = ConfigDict(
    extra="ignore",
    str_strip_whitespace=True,
    # 助手常把“2024”“71.2”写成不带引号的数。
    coerce_numbers_to_str=True,
    json_schema_serialization_defaults_required=True,
)

#: 一段正文最多带几处出处
MAX_CITES = 12

Text = Annotated[str, Field(min_length=1)]
Num = Annotated[float, Field(allow_inf_nan=False)]


class _Part(BaseModel):
    """块内构件的公共配置：忽略模型多写的字段。"""

    model_config = _LOOSE


class _Listing(_Part):
    """一项一项列出来的块。``omitted`` 是写得太多、只留前面几项时，没有列出的几项。"""

    omitted: int = 0


class Said(_Part):
    """一处引文替哪个数作证，核对得怎样。

    ``text`` 是回答里的写法，连同单位；``written`` 是引文里与它对应的写法，没有时为空。
    ``why`` 为空表示对得上，否则是对不上的原因：``page`` 印在同一页上、不在这句引文里，
    ``absent`` 这一页也没有，``unit`` 数一样单位不同，``sign`` 正负相反，``row`` 写着，
    说的却像是同一块里的另一项。
    """

    text: str
    written: str = ""
    why: Literal["", "page", "absent", "unit", "sign", "row"] = ""


class Cite(_Part):
    """一处出处。``paper`` 为论文键，留空指当前论文；``page`` 是 PDF 物理页序。

    ``found`` 表示引文逐字见于该页；只读到摘要的论文没有页码，指见于摘要。为假表示给了
    出处，却没在原文里找到：这时没有页码，``quote`` 是助手自己写的那句，可能为空。
    ``numbers`` 表示所配数值也写在引文里：一句话配了几处时合起来写全，而且这一处至少
    写着一个；折线与热图整图共用一处，散点的横纵坐标常在两行，都指每个数印在那一页。
    两者只由程序核对后置真，都不代表结论成立。

    ``said`` 逐个列出这处引文替哪些数作证。一句话配了几处时，另一处写着的数不在这里算缺，
    缺了也不说明什么的小数目不列；折线与热图整图共用的一处不逐个列。
    """

    paper: str = ""
    page: int | None = None
    quote: str = ""
    found: bool = False
    numbers: bool = False
    said: list[Said] = Field(default_factory=list)


class ProseBlock(_Part):
    """正文。``text`` 支持段落、列表、加粗与 ``$公式$``；``[1]`` 对应 ``cites`` 第一项。"""

    type: Literal["prose"]
    text: Text
    cites: list[Cite] = Field(default_factory=list, max_length=MAX_CITES)


class Stat(_Part):
    """一个关键数字，``value`` 保留原文写法，如 ``2.3×``。"""

    value: Text
    label: Text
    unit: str = ""
    note: str = ""
    cite: Cite | None = None


class StatsBlock(_Listing):
    """一排关键数字。"""

    type: Literal["stats"]
    title: str = ""
    items: list[Stat] = Field(min_length=1, max_length=6)


class Bar(_Part):
    """一根柱；``group`` 相同的柱归为一组。"""

    label: Text
    value: Num
    group: str = ""
    highlight: bool = False
    cite: Cite | None = None


class BarsBlock(_Listing):
    """数值对比。``better`` 说明越高还是越低更好。"""

    type: Literal["bars"]
    title: Text
    unit: str = ""
    better: Literal["", "higher", "lower"] = ""
    items: list[Bar] = Field(min_length=2, max_length=24)
    note: str = ""


class LinePoint(_Part):
    """折线上的一点；``x`` 可为数值、类别或日期。"""

    x: Num | str
    y: Num


class LineSeries(_Part):
    """一条折线。"""

    name: Text
    points: list[LinePoint] = Field(min_length=2, max_length=60)
    highlight: bool = False


class LinesBlock(_Listing):
    """趋势与缩放曲线。"""

    type: Literal["lines"]
    title: Text
    x_label: str = ""
    y_label: str = ""
    x_scale: Literal["linear", "log", "category"] = "linear"
    series: list[LineSeries] = Field(min_length=1, max_length=6)
    note: str = ""
    cite: Cite | None = None


class ScatterPoint(_Part):
    """散点；``paper`` 非空时可点开论文。"""

    label: Text
    x: Num
    y: Num
    size: Num = 1
    paper: str = ""
    highlight: bool = False
    cite: Cite | None = None


class ScatterBlock(_Listing):
    """两个量之间的取舍，例如代价与效果。"""

    type: Literal["scatter"]
    title: Text
    x_label: Text
    y_label: Text
    x_scale: Literal["linear", "log"] = "linear"
    points: list[ScatterPoint] = Field(min_length=2, max_length=60)
    note: str = ""


class HeatmapBlock(_Part):
    """两维网格，如消融实验；缺失单元格为空。"""

    type: Literal["heatmap"]
    title: Text
    x_labels: list[Text] = Field(min_length=1, max_length=16)
    y_labels: list[Text] = Field(min_length=1, max_length=16)
    values: list[list[Num | None]] = Field(min_length=1, max_length=16)
    unit: str = ""
    note: str = ""
    cite: Cite | None = None


class TableColumn(_Part):
    """表列；对比论文时 ``paper`` 指向该列的论文。"""

    label: Text
    paper: str = ""
    align: Literal["left", "right", "center"] = "left"


class TableCell(_Part):
    """单元格；``mark`` 表示具备、部分具备或缺失。"""

    text: str = ""
    mark: Literal["", "yes", "partial", "no"] = ""
    cite: Cite | None = None


class TableRow(_Part):
    """表行，``cells`` 与列一一对应。"""

    label: str = ""
    cells: list[TableCell] = Field(min_length=1, max_length=8)
    highlight: bool = False


class TableBlock(_Listing):
    """表格与多篇对比。"""

    type: Literal["table"]
    title: str = ""
    columns: list[TableColumn] = Field(min_length=1, max_length=8)
    rows: list[TableRow] = Field(min_length=1, max_length=24)
    note: str = ""


class FlowNode(_Part):
    """流程节点；``detail`` 在点开后显示。"""

    id: Text
    label: Text
    detail: str = ""
    kind: Literal["input", "data", "model", "step", "loss", "output"] = "step"
    cite: Cite | None = None


class FlowEdge(_Part):
    """流程连线。"""

    source: Text
    target: Text
    label: str = ""


class FlowBlock(_Part):
    """方法流程图。"""

    type: Literal["flow"]
    title: Text
    nodes: list[FlowNode] = Field(min_length=2, max_length=16)
    edges: list[FlowEdge] = Field(min_length=1, max_length=32)
    note: str = ""


class TimelineItem(_Part):
    """时间线节点；``date`` 可为年、年月或日期。"""

    date: Text
    title: Text
    detail: str = ""
    paper: str = ""
    cite: Cite | None = None


class TimelineBlock(_Listing):
    """脉络演进。"""

    type: Literal["timeline"]
    title: Text
    items: list[TimelineItem] = Field(min_length=2, max_length=16)


class TreeNode(_Part):
    """层级节点。"""

    label: Text
    detail: str = ""
    paper: str = ""
    cite: Cite | None = None
    children: list[TreeNode] = Field(default_factory=list, max_length=12)


class TreeBlock(_Part):
    """分类树或思路拆解。"""

    type: Literal["tree"]
    title: Text
    root: TreeNode


class PaperPick(_Part):
    """推荐的一篇论文及理由。"""

    paper: Text
    reason: Text
    cite: Cite | None = None


class PapersBlock(_Listing):
    """论文清单。"""

    type: Literal["papers"]
    title: str = ""
    items: list[PaperPick] = Field(min_length=1, max_length=12)


class QuoteBlock(_Part):
    """原文摘录及译文。"""

    type: Literal["quote"]
    text: Text
    translation: str = ""
    cite: Cite


class CalloutBlock(_Part):
    """提示：洞见、风险、疑问或可做的事。``text`` 与 ``cites`` 的写法同正文。"""

    type: Literal["callout"]
    tone: Literal["insight", "warning", "question", "idea"] = "insight"
    title: str = ""
    text: Text
    cites: list[Cite] = Field(default_factory=list, max_length=MAX_CITES)


class EquationTerm(_Part):
    """公式符号及含义，``symbol`` 为 LaTeX。"""

    symbol: Text
    meaning: Text


class EquationBlock(_Part):
    """可逐项解释的公式。"""

    type: Literal["equation"]
    title: str = ""
    latex: Text
    terms: list[EquationTerm] = Field(default_factory=list, max_length=16)
    text: str = ""
    cite: Cite | None = None


class ExplorerInput(_Part):
    """可调参数。``id`` 用作表达式变量名。"""

    id: Annotated[str, Field(pattern=r"^[A-Za-z][A-Za-z0-9_]{0,23}$")]
    label: Text
    min: Num
    max: Num
    step: Num = 1
    value: Num
    unit: str = ""
    scale: Literal["linear", "log"] = "linear"


class ExplorerOutput(_Part):
    """由表达式算出的结果。

    ``expr`` 只允许四则运算、``^``、括号、参数名，以及
    ``exp log log2 sqrt min max abs`` 函数。
    """

    id: Annotated[str, Field(pattern=r"^[A-Za-z][A-Za-z0-9_]{0,23}$")]
    label: Text
    expr: Annotated[str, Field(min_length=1, max_length=240)]
    unit: str = ""


class ExplorerBlock(_Part):
    """拖动参数即时重算的小模型；``x`` 指定曲线横轴参数，``y`` 指定输出。"""

    type: Literal["explorer"]
    title: Text
    text: str = ""
    inputs: list[ExplorerInput] = Field(min_length=1, max_length=5)
    outputs: list[ExplorerOutput] = Field(min_length=1, max_length=4)
    x: str = ""
    y: str = ""
    cite: Cite | None = None


class FigureBlock(_Part):
    """引用库内论文的一张原图。``figure`` 为 ``/figures`` 返回的图编号。"""

    type: Literal["figure"]
    paper: str = ""
    figure: Text
    text: str = ""


Block = Annotated[
    ProseBlock
    | StatsBlock
    | BarsBlock
    | LinesBlock
    | ScatterBlock
    | HeatmapBlock
    | TableBlock
    | FlowBlock
    | TimelineBlock
    | TreeBlock
    | PapersBlock
    | QuoteBlock
    | CalloutBlock
    | EquationBlock
    | ExplorerBlock
    | FigureBlock,
    Field(discriminator="type"),
]


def iter_cites(value: object) -> list[Cite]:
    """按出现顺序收集一个块（或任意构件）内的全部出处，供程序核对原文。"""
    if isinstance(value, Cite):
        return [value]
    if isinstance(value, BaseModel):
        return [
            c
            for name in type(value).model_fields
            for c in iter_cites(getattr(value, name))
        ]
    if isinstance(value, (list, tuple)):
        return [c for item in value for c in iter_cites(item)]
    return []


__all__ = [
    "MAX_CITES",
    "BarsBlock",
    "Block",
    "CalloutBlock",
    "Cite",
    "EquationBlock",
    "ExplorerBlock",
    "FigureBlock",
    "FlowBlock",
    "HeatmapBlock",
    "LinesBlock",
    "PapersBlock",
    "ProseBlock",
    "QuoteBlock",
    "ScatterBlock",
    "StatsBlock",
    "TableBlock",
    "TimelineBlock",
    "TreeBlock",
    "iter_cites",
]
