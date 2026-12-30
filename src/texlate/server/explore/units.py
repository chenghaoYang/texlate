"""同一条轴上的数换算到同一个单位。

图上的数该是纯数字，单位另写一处；助手有时写成 ``"1.2M"``、``"800K"``，或者每一项各写一个
单位。只把单位抹掉，画出来的长短就反了，所以先换算。换不了的、说不清差多少倍的一律不画：换成
不是数的内容，随后按写坏的一项去掉。
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, replace
from decimal import Decimal, InvalidOperation
from typing import TYPE_CHECKING, Any, Final, Self

from texlate.server.explore.numerals import unit_of
from texlate.server.explore.typeset import typeset

if TYPE_CHECKING:
    from collections.abc import Iterator, Sequence

    #: 一个数所在的容器和键，以及另写在它旁边的单位
    type Spot = tuple[Any, Any, str]

#: 写成文字的一个数，前后可能带着货币符号、误差和单位；“1,5”说不清是 1.5 还是 15，不认
_WRITTEN: Final = re.compile(
    r"\s*[~≈约]?\s*(?P<sign>[+\-−–]?)\s*(?P<money>[$¥€£]?)\s*"
    r"(?P<digits>\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)"
    r"(?:\s*±\s*[\d.]+)?\s*(?P<unit>[^\d\s±][^\d±]{0,15})?(?:±.*)?"
)
#: 轴名末尾括号里的多是单位，如“成本 (美元)”
_ASIDE: Final = re.compile(
    r"(?P<name>.*)[（(]\s*(?P<unit>[^（()）]+?)\s*[)）]\s*", re.DOTALL
)
#: 同一种钱的几种写法
_MONEY: Final = {
    name: sign
    for sign, names in (
        ("$", ("$", "美元", "usd", "us$", "dollar")),
        ("¥", ("¥", "人民币", "元", "rmb", "cny")),
        ("€", ("€", "欧元", "eur", "euro")),
        ("£", ("£", "英镑", "gbp")),
    )
    for name in names
}
_SIGNS: Final = frozenset(_MONEY.values())
#: 英文复数的 s 不作数；太短的词末尾的 s 多半不是复数
_PLURAL: Final = re.compile(r"(?<=\w{3})s$")


@dataclass(frozen=True, slots=True)
class _Unit:
    """一个单位：``kind`` 是种类，折合 ``size``；``rest`` 写着数的是什么、每什么多少。"""

    text: str
    kind: str
    size: Decimal
    rest: str

    @classmethod
    def of(cls, text: str, money: str = "") -> Self:
        """不认识的单位当作“一个什么”，``K 词元`` 是一千个词元。"""
        kind, size, rest = unit_of(text)
        return cls(money + text, kind, Decimal(repr(size)), money + rest)

    @property
    def things(self) -> tuple[str, str]:
        """数的是什么、每什么，``美元/词元`` 是 ``$`` 和“词元”；没写的为空。"""
        noun, _, per = self.rest.lower().partition("/")
        noun = _PLURAL.sub("", noun.strip())
        return _MONEY.get(noun, noun), _PLURAL.sub("", per.strip())

    @property
    def known(self) -> bool:
        """认得出是单位，而不是随便一个词。"""
        return (self.kind, self.size) != ("count", 1) or self.things[0] in _SIGNS

    def fits(self, other: _Unit) -> bool:
        """能否换算：种类相同，数的是同一样东西；有一边没写数的是什么也算。"""
        return self.kind == other.kind and all(
            one == two or not (one and two)
            for one, two in zip(self.things, other.things, strict=True)
        )

    def covers(self, bare: Decimal) -> bool:
        """没写单位的数能不能当作这个单位的：500 不知是不是 500K，0.7 也可能指 70%。"""
        sure = self.size == 1 and self.kind != "time"
        return not bare or (sure and not (self.kind == "percent" and abs(bare) <= 1))


@dataclass(frozen=True, slots=True)
class _Axis:
    """画在同一条轴上的数，单位写在 ``home`` 的 ``field`` 里。

    ``named`` 为真时那是轴名，单位在末尾的括号里；``fixed`` 为真时这些数还要代进公式，只认
    写明的单位。
    """

    spots: Sequence[Spot]
    home: dict[str, Any]
    field: str = "unit"
    named: bool = False
    fixed: bool = False

    def declared(self) -> _Unit | None:
        """另写在一处的单位。"""
        text = self.home.get(self.field)
        if not isinstance(text, str) or not text.strip():
            return None
        unit = axis_unit(text) or ("" if self.named else text.strip())
        return _Unit.of(unit) if unit else None

    def declare(self, unit: _Unit) -> None:
        """把单位写上；轴名末尾已经有括号时写进去。"""
        text = self.home.get(self.field)
        if not self.named:
            self.home[self.field] = unit.text
        elif isinstance(text, str) and unit.known:
            aside = _ASIDE.fullmatch(text)
            name, inside = (aside["name"], aside["unit"]) if aside else (text, "")
            inside = f"{inside}, {unit.text}" if inside else unit.text
            self.home[self.field] = typeset(f"{name.rstrip()} ({inside})")


def level(record: dict[str, Any]) -> None:
    """就地换算一张图里带着单位的数。"""
    for axis in _axes(record):
        _level(axis)


def axis_unit(label: str) -> str:
    """一条轴的名字末尾括号里写的单位；没有，或者那不是单位时为空。"""
    aside = _ASIDE.fullmatch(label)
    return aside["unit"] if aside and _Unit.of(aside["unit"]).known else ""


def _axes(record: dict[str, Any]) -> Iterator[_Axis]:
    kind = record.get("type")
    if kind == "bars":
        bars = _having(record.get("items"), "value")
        yield _Axis([(bar, "value", _own(bar)) for bar in bars], record)
    elif kind == "heatmap":
        rows = record.get("values")
        spots = [
            (row, at, "")
            for row in (rows if isinstance(rows, list) else [])
            for at in range(len(row) if isinstance(row, list) else 0)
        ]
        yield _Axis(spots, record)
    elif kind == "scatter":
        points = record.get("points")
        for key in ("x", "y"):
            spots = [(point, key, "") for point in _having(points, key)]
            yield _Axis(spots, record, f"{key}_label", named=True)
        # 气泡的大小没有写单位的地方，换算到同一个就行。
        yield _Axis([(point, "size", "") for point in _having(points, "size")], {})
    elif kind == "lines":
        spots = [
            (point, "y", _own(point) or beside)
            for line in _having(record.get("series"), "points")
            for beside in [_own(line)]
            for point in _having(line["points"], "y")
        ]
        yield _Axis(spots, record, "y_label", named=True)
    elif kind == "explorer":
        for item in _having(record.get("inputs"), "value"):
            keys = {"min", "max", "step", "value"} & item.keys()
            yield _Axis([(item, key, "") for key in keys], item, fixed=True)


def _having(items: object, key: str) -> list[dict[str, Any]]:
    """列表里写着 ``key`` 的各项；整个写坏了时没有。"""
    items = items if isinstance(items, list) else []
    return [item for item in items if isinstance(item, dict) and key in item]


def _own(item: dict[str, Any]) -> str:
    """只管这一项的单位。图里没有放它的地方，取出来换算过就不留了。"""
    unit = item.pop("unit", "")
    return unit.strip() if isinstance(unit, str) else ""


def _level(axis: _Axis) -> None:
    declared = axis.declared()
    found = [
        (box, key, value, unit or declared)
        for box, key, own in axis.spots
        for value, unit in _read(box[key], own)
    ]
    units = [unit for *_, unit in found if unit]
    common = declared
    if units and not axis.fixed and not (declared and any(map(declared.fits, units))):
        common = _usual(units, [value for *_, value, unit in found if not unit])
        if common and axis.named and common.kind == "count":
            # 刻度自己会写成 32K、1M，换成原来的数就行。
            common = replace(common, text=common.things[0], size=Decimal(1))
    for box, key, value, unit in found:
        box[key] = _converted(value, unit, common)
    if common and common is not declared:
        axis.declare(common)


def _usual(units: Sequence[_Unit], bare: Sequence[Decimal]) -> _Unit | None:
    """用得最多的单位，能互相换算的算在一起。

    说不清单位的 ``bare`` 更多时没有，留下它们，去掉带单位的。
    """
    times = Counter(units)
    alike = {
        unit: sum(times[each] for each in times if unit.fits(each)) for unit in times
    }
    most = max(times, key=lambda unit: (alike[unit], times[unit]))
    if sum(not most.covers(value) for value in bare) > len(units):
        return None
    if most.kind == "time":
        # 取最小的，免得分钟换成小时除不尽。
        return min(filter(most.fits, units), key=lambda unit: unit.size)
    return most


def _converted(value: Decimal, unit: _Unit | None, common: _Unit | None) -> object:
    """换算成 ``common`` 的数；换不了、说不清时给一个不是数的东西。"""
    if unit and common and unit.fits(common):
        return float(value * unit.size / common.size)
    sure = not unit and (common is None or common.covers(value))
    return float(value) if sure else []


def _read(value: object, own: str) -> Iterator[tuple[Decimal, _Unit | None]]:
    """一个数和只管它的单位；读不出来时没有。"""
    if isinstance(value, bool) or not isinstance(value, str | int | float):
        return
    money, unit = "", own
    try:
        number = Decimal(str(value).strip())
    except InvalidOperation:
        found = _WRITTEN.fullmatch(str(value))
        if not found:
            return
        number = Decimal(found["digits"].replace(",", ""))
        number = -number if found["sign"] in {"-", "−", "–"} else number
        money, unit = found["money"], (found["unit"] or "").strip() or own
    if number.is_finite():
        yield number, _Unit.of(unit, money) if unit or money else None


__all__ = ["axis_unit", "level"]
