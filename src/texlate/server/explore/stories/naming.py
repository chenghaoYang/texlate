"""表里的一个名字说的是不是论文自己的方法。"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Iterator

#: 「Ours」「Our method」才是论文自己；「our reproduction」是照着别人的重做
OURS = re.compile(
    r"\bours\b|^our (?:(?:full|final|proposed|whole) )?"
    r"(?:method|model|approach|system|framework|algorithm)\b",
    re.IGNORECASE,
)
#: 「w/o TreeDraft」说的是没有用它
_WITHOUT = re.compile(r"(?:\bw/o|\bwithout|\bno|\bvs\.?|^[-−–])\s*$", re.IGNORECASE)
#: 「accuracy on X」里的 X 是测试的地方，「based on X」不是
_ON = re.compile(r"(\w*)\s+on\s+(?:the\s+|our\s+)?$", re.IGNORECASE)
_BASED = re.compile(r"(?:bas|buil|rel|depend|focus|train|tun)\w*", re.IGNORECASE)
#: 名字后面跟着这些，说的是数据集
_DATA = re.compile(
    r"\W{0,2}(?:benchmark|dataset|corpus|suite)\b|\s?(?:基准|数据集|评测集|测试集)",
    re.IGNORECASE,
)
#: 判断时看名字前后各多少个字
_NEAR = 40


@dataclass(frozen=True, slots=True)
class Own:
    """论文自己的方法叫什么；``said`` 是论点和引文，看得出这个名字说的是方法还是数据集。"""

    name: str
    said: str = ""

    def owns(self, label: str) -> bool:
        """这个名字说的是论文自己的方法。"""
        found = [*OURS.finditer(label), *self._found(label)]
        return any(not _WITHOUT.search(label[: match.start()]) for match in found)

    def is_data(self, caption: str) -> bool:
        """论文提出的是数据集：「accuracy on X」「X benchmark」「在 X 上」。"""
        texts = f"{self.said}\n{caption}"
        for match in self._found(texts):
            before = texts[max(0, match.start() - _NEAR) : match.start()]
            after = texts[match.end() : match.end() + _NEAR]
            on, inside = _ON.search(before), before.rstrip().endswith("在")
            if (
                (on and not _BASED.fullmatch(on[1]))
                or _DATA.match(after)
                or (inside and after.lstrip().startswith("上"))
            ):
                return True
        return False

    def _found(self, text: str) -> Iterator[re.Match[str]]:
        """整个出现才算：BERT 不是 RoBERTa；后面可以带版本和大小，TreeDraft-7B。"""
        if not self.name:
            return iter(())
        name = re.escape(self.name)
        return re.finditer(rf"(?<![A-Za-z0-9]){name}(?![A-Za-z])", text, re.IGNORECASE)


__all__ = ["OURS", "Own"]
