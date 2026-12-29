"""补一课：你库里好几篇都建立在它上面，而它还不在库里。

讲的是各篇引用它时自己的说法，从中看得出它给后来的论文留下了什么。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Final

from texlate.server.explore.notes import cited
from texlate.server.explore.stories.desk import (
    Draft,
    cite_said,
    citers,
    listing,
    naming_it,
    paragraph,
)

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.explore.facts import Candidate
    from texlate.server.explore.stories.desk import Desk
    from texlate.server.schemas.blocks import Block

#: 至少这么多篇引用它，才说得上是补课；至少这么多篇说得出它是什么，才列各自的说法
_CITERS: Final = 3
_SAID: Final = 2
#: 各自的说法列几条，引用它的论文列几篇
_SHOWN, _LISTED = 4, 6

_TEXT: Final = {
    "zh": {
        "dek": "你库里有{n}篇引用了它，你还没有收进来。",
        "what": "它讲了什么",
        "how": "引用它的几篇，各自是怎么说的",
        "who": "你库里引用它的几篇",
        "teaser": "补上{name}这一课",
    },
    "en": {
        "dek": "{n} papers in your library cite it, and you do not have it yet.",
        "what": "What it says",
        "how": "What the papers citing it say",
        "who": "Papers in your library that cite it",
        "teaser": "catch up on {name}",
    },
}


def primers(desk: Desk) -> Iterator[Draft]:
    """引用它的篇数多的在前；人人知道的经典不必再补。"""
    found = [each for each in desk.judge.cited() if len(each.citing) >= _CITERS]
    for each in sorted(found, key=lambda each: -len(each.citing)):
        if draft := _draft(desk, each):
            yield draft


def _draft(desk: Desk, each: Candidate) -> Draft | None:
    """有一段介绍，或者有几篇说得出它是什么，才讲得成。"""
    words, key = _TEXT[desk.lang], each.card.key
    brief = desk.brief(key)
    told = [
        (said, citer)
        for citer in sorted(each.citing)
        for said in naming_it(desk, citer, each)[:1]
    ]
    blocks: list[Block] = []
    if brief:
        blocks.append(paragraph(words["what"], cited(brief)))
    if len(told) >= _SAID:
        told.sort(key=lambda row: -row[0].weight)
        rows = [
            cited(desk.entry(citer, said.text), cite_said(citer, said))
            for said, citer in told[:_SHOWN]
        ]
        blocks.append(listing(words["how"], rows))
    if not blocks:
        return None
    who = citers(desk, words["who"], each, _LISTED)
    return Draft(
        format="primer",
        title=desk.label(key),
        dek=words["dek"].format(n=len(each.citing)),
        papers=[key, *dict.fromkeys([*(x.paper for x in who.items), *each.citing])],
        blocks=[*blocks, who],
        about=key,
        teaser=words["teaser"].format(name=desk.name(key)),
        leads=[key],
    )


__all__ = ["primers"]
