"""引文定位接口模型。"""

from __future__ import annotations

from pydantic import BaseModel

from texlate.server.schemas.reading import (  # noqa: TC001 -- pydantic 运行时需要
    DocName,
    DocTable,
    DocText,
    FloatKind,
)


class PassageLine(BaseModel):
    """引文的一行，数值是占页宽、页高的比例，原点在左上角。"""

    left: float
    top: float
    width: float
    height: float


class PassageSpot(BaseModel):
    """一句引文在原文 PDF 某一页上的位置，每行一块。"""

    page: int
    lines: list[PassageLine]


class PassageContext(BaseModel):
    """引文在译本里所在的那一段：前面的文字、引文、后面的文字，依次接起来就是原文。

    ``quote`` 照抄页面，只把断开的行接好；``translation`` 是引文那几句的译文，没有译文时为空。
    """

    before: str
    quote: str
    after: str
    translation: str


class PassageGap(BaseModel):
    """表格里略去的几行：在第 ``before`` 行前面，等于总行数时在最后。"""

    before: int
    rows: int


class PassagePlace(BaseModel):
    """表格的一格：第几行，以及那一行的第几格，都从 0 数起。"""

    row: int
    cell: int


class PassageNumber(PassagePlace):
    """引文里的一个数写在哪一格。

    ``quote`` 是第几句引文，``number`` 照抄引文里的写法，``heads`` 是它上方的各层表头。
    """

    quote: int
    number: str
    heads: list[PassagePlace]


class PassageTable(BaseModel):
    """引文所在的那张表，只留表头、引文所在的行和前后几行。

    ``kind``、``name``、``number``、``caption`` 同 ``DocFloat``；散在正文里的表没有题注，
    ``number`` 是空串。格子和题注里只有文字：括号里的引文和脚注已经去掉，写在句子里的引文
    留下作者和年份，交叉引用写成了文字。``quoted`` 是引文占的行；``cells`` 是引文里的数各
    在哪一格，分不清的不在其中。
    """

    kind: FloatKind
    name: DocName | None
    number: str
    caption: DocText | None
    table: DocTable
    gaps: list[PassageGap]
    quoted: list[int]
    cells: list[PassageNumber]


__all__ = [
    "PassageContext",
    "PassageGap",
    "PassageLine",
    "PassageNumber",
    "PassagePlace",
    "PassageSpot",
    "PassageTable",
]
