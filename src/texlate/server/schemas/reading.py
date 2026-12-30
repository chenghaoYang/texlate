"""重排阅读的整篇文档：内容块与行内片段的形状。

文档由 ``reading/document.py`` 写出，前端按 ``type`` 排版。标了可省的字段不出现就是
没有，不会用空串或 ``null`` 占位。内容块的 ``id`` 由它在源码里的位置得来，前端只拿来
比对，不解读。
"""

from __future__ import annotations

from typing import Annotated, Literal, NotRequired, TypedDict

from pydantic import ConfigDict, Field, with_config

_closed = with_config(ConfigDict(extra="forbid"))

type Align = Literal["l", "c", "r"]
type FloatKind = Literal["figure", "table", "algorithm", "listing"]

# ---------------------------------------------------------------- 行内片段


@_closed
class DocSpan(TypedDict):
    """带样式的一段文字；``note`` 是脚注，排在正文之外。"""

    type: Literal[
        "strong",
        "em",
        "code",
        "caps",
        "underline",
        "strike",
        "sup",
        "sub",
        "note",
    ]
    children: list[DocInline]


@_closed
class DocChunk(TypedDict):
    """混在一段话里的一个译块；整段就是一个译块时序号写在 ``DocText`` 上。"""

    type: Literal["chunk"]
    seq: int
    children: list[DocInline]


@_closed
class DocMath(TypedDict):
    """行内公式。"""

    type: Literal["math"]
    tex: str


@_closed
class DocRow(TypedDict):
    """公式的一行；``number`` 为空表示没有编号，``labels`` 供交叉引用定位。"""

    tex: str
    number: str
    labels: NotRequired[list[str]]


@_closed
class DocFormula(TypedDict):
    """独占一行的公式；``env`` 是源码里的环境名，``$$…$$`` 与方括号写法为空。"""

    type: Literal["display"]
    env: str
    rows: list[DocRow]


@_closed
class DocCite(TypedDict):
    """引文。``paren`` 放在括号里，``text`` 写出作者，其余两种只写作者或年份。"""

    type: Literal["cite"]
    style: Literal["paren", "text", "author", "year"]
    keys: list[str]
    before: NotRequired[list[DocInline]]
    after: NotRequired[list[DocInline]]


@_closed
class DocRef(TypedDict):
    """交叉引用。``labels`` 只含找得到的标签；显示 ``text``，或作者自己写的内容。"""

    type: Literal["ref"]
    labels: list[str]
    text: NotRequired[str]
    children: NotRequired[list[DocInline]]


@_closed
class DocLink(TypedDict):
    """网址。"""

    type: Literal["link"]
    href: str
    children: list[DocInline]


@_closed
class DocBreak(TypedDict):
    """强制换行。"""

    type: Literal["break"]


@_closed
class DocTex(TypedDict):
    """没能还原的命令，照原样显示。"""

    type: Literal["tex"]
    text: str


type DocInline = (
    str
    | Annotated[
        DocSpan
        | DocChunk
        | DocMath
        | DocFormula
        | DocCite
        | DocRef
        | DocLink
        | DocBreak
        | DocTex,
        Field(discriminator="type"),
    ]
)


@_closed
class DocText(TypedDict):
    """一段双语文字。``seq`` 是开头那个译块的序号；没有译文时 ``zh`` 为空。"""

    seq: int | None
    en: list[DocInline]
    zh: list[DocInline] | None


@_closed
class DocName(TypedDict):
    """程序写出的双语名称，例如「定理」与「Theorem」。"""

    en: str
    zh: str


# ---------------------------------------------------------------- 内容块


@_closed
class DocHeading(TypedDict):
    """章节标题；``level`` 从 1 数起。"""

    type: Literal["heading"]
    id: str
    level: int
    number: str
    appendix: bool
    text: DocText


@_closed
class DocParagraph(TypedDict):
    """段落。``lead`` 是排在段首的小标题；``continued`` 表示接着上文、没有另起一段。"""

    type: Literal["para"]
    id: str
    text: NotRequired[DocText]
    lead: NotRequired[DocText]
    continued: NotRequired[bool]


@_closed
class DocItem(TypedDict):
    """列表的一项；``label`` 是作者自己写的标记，``mark`` 是自动编号。"""

    type: Literal["item"]
    id: str
    blocks: list[DocBlock]
    label: NotRequired[DocText]
    mark: NotRequired[str]


@_closed
class DocList(TypedDict):
    """列表。"""

    type: Literal["list"]
    id: str
    style: Literal["bullet", "ordered", "described"]
    items: list[DocItem]


@_closed
class DocTheorem(TypedDict):
    """定理、引理、定义等带编号的陈述。"""

    type: Literal["theorem"]
    id: str
    name: DocName
    number: str
    title: NotRequired[DocText]
    blocks: list[DocBlock]


@_closed
class DocSection(TypedDict):
    """摘要、证明、整段引文与带底色的方框。"""

    type: Literal["abstract", "proof", "quote", "box"]
    id: str
    title: NotRequired[DocText]
    blocks: list[DocBlock]


@_closed
class DocFloat(TypedDict):
    """带题注的图、表、算法或代码清单。

    ``name`` 是论文自己起的叫法，例如「Prompt」；没有时按 ``kind`` 叫作图、表等。
    """

    type: Literal["float"]
    id: str
    kind: FloatKind
    name: NotRequired[DocName]
    number: str
    caption: NotRequired[DocText]
    blocks: list[DocBlock]


@_closed
class DocImage(TypedDict):
    """一张图片；宽高是像素，可直接用来占位。"""

    src: str
    width: int
    height: int


@_closed
class DocPanel(TypedDict):
    """共用一条子题注的图片；没有图片时只有子题注。"""

    images: list[DocImage]
    label: NotRequired[str]
    caption: NotRequired[DocText]


@_closed
class DocImages(TypedDict):
    """一张图里的全部子图，按源码里的排法分行。"""

    type: Literal["images"]
    id: str
    rows: list[list[DocPanel]]


@_closed
class DocCell(TypedDict):
    """单元格；``span``、``rows`` 是横向与纵向合并的格数，``tint`` 表示有底色。"""

    en: NotRequired[list[DocInline]]
    zh: NotRequired[list[DocInline]]
    seq: NotRequired[int]
    span: NotRequired[int]
    rows: NotRequired[int]
    align: NotRequired[Align]
    tint: NotRequired[bool]


@_closed
class DocTableRow(TypedDict):
    """表格的一行；``rule`` 是上方的贯通横线，``under`` 是下方只跨几列的短线。"""

    cells: list[DocCell]
    rule: NotRequired[bool]
    tint: NotRequired[bool]
    under: NotRequired[list[list[int]]]


@_closed
class DocTable(TypedDict):
    """表格；前 ``head`` 行是表头。"""

    type: Literal["table"]
    id: str
    align: list[Align]
    head: int
    rows: list[DocTableRow]
    label: NotRequired[str]
    caption: NotRequired[DocText]


@_closed
class DocLine(TypedDict):
    """伪代码的一行；``note`` 是行末注释。"""

    depth: int
    en: list[DocInline]
    number: NotRequired[int]
    note: NotRequired[list[DocInline]]


@_closed
class DocAlgorithm(TypedDict):
    """伪代码。"""

    type: Literal["algorithm"]
    id: str
    lines: list[DocLine]


@_closed
class DocCode(TypedDict):
    """代码与提示词。"""

    type: Literal["code"]
    id: str
    code: str
    language: NotRequired[str]


@_closed
class DocReferences(TypedDict):
    """参考文献列表的位置，内容在 ``ReadingDocument.references``。"""

    type: Literal["references"]
    id: str


type DocBlock = Annotated[
    DocHeading
    | DocParagraph
    | DocList
    | DocTheorem
    | DocSection
    | DocFloat
    | DocImages
    | DocTable
    | DocAlgorithm
    | DocCode
    | DocReferences,
    Field(discriminator="type"),
]


@_closed
class DocReference(TypedDict):
    """一条参考文献；``name`` 是「Radford 等」这样的简称，样式没有给出时为空。"""

    key: str
    number: int
    name: DocName
    year: str
    text: list[DocInline]


@_closed
class ReadingDocument(TypedDict):
    """``GET /api/task/{task_id}/reading`` 的响应。

    ``published`` 是「2026-09」这样的年月，未知时为空；``labels`` 把交叉引用的标签
    指到它所在的内容块。
    """

    title: DocText | None
    authors: list[str]
    published: str
    blocks: list[DocBlock]
    labels: dict[str, str]
    references: list[DocReference]


__all__ = [
    "DocBlock",
    "DocInline",
    "DocName",
    "DocReference",
    "DocTable",
    "DocText",
    "FloatKind",
    "ReadingDocument",
]
