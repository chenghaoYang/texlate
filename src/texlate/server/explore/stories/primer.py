"""补一课：你库里好几篇都建立在它上面，而它还不在库里。

讲的是各篇引用它时自己的说法，从中看得出它给后来的论文留下了什么。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Final

from texlate.server.explore.excerpt import short_title
from texlate.server.explore.notes import cited
from texlate.server.explore.stories.desk import (
    Draft,
    cite_said,
    listing,
    prose,
    telling,
)

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.explore.citing import Said
    from texlate.server.explore.facts import Candidate
    from texlate.server.explore.stories.desk import Desk
    from texlate.server.schemas.blocks import Block

#: 至少这么多篇引用它，才说得上是补课；不知道它讲什么时，至少几篇说得出引用它做什么
_CITERS: Final = 3
_SAID: Final = 2
#: 没有点名的句子，要专门引用它、又说得这么清楚才算
_PLAIN: Final = -0.6
_SHOWN: Final = 4
_TITLE: Final = 26

_TEXT: Final = {
    "zh": {
        "dek": "{names}都引用了它，你还没有收进来。",
        "dek_many": "{names}等 {n} 篇都引用了它，你还没有收进来。",
        "what": "**它讲了什么** {brief}",
        "how": "**引用它的几篇，各自是怎么说的**",
        "row": "**{name}** {text}",
        "teaser": "补上{name}这一课",
    },
    "en": {
        "dek": "{names} all cite it, and it is not in your library yet.",
        "dek_many": "{names} and others, {n} papers in all, cite it. It is not in your"
        " library yet.",
        "what": "**What it says** {brief}",
        "how": "**What the papers citing it say**",
        "row": "**{name}** {text}",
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
    words, key = _TEXT[desk.lang], each.card.key
    citers = sorted(each.citing, key=lambda k: (-each.citing[k], k))
    name, brief = desk.called(key).lower(), desk.brief(key)

    def speaks_of_it(said: Said) -> bool:
        named = name and name in said.text.lower()
        return bool(named) or (said.alone and said.weight >= _PLAIN)

    told = [
        (said, citer)
        for citer in citers
        for said in [*filter(speaks_of_it, telling(desk, citer, each.ref))][:1]
    ]
    if len(told) < (1 if brief else _SAID):
        return None
    told.sort(key=lambda row: -row[0].weight)
    rows = [
        cited(
            words["row"].format(name=desk.name(citer), text=said.text),
            cite_said(citer, said),
        )
        for said, citer in told[:_SHOWN]
    ]
    blocks: list[Block] = []
    if brief:
        blocks.append(prose(words["what"].format(brief=brief)))
    blocks += [prose(words["how"]), listing(rows)]
    names = desk.names(citers[:2] if citers[_CITERS:] else citers)
    dek = words["dek_many" if citers[_CITERS:] else "dek"]
    return Draft(
        format="primer",
        title=short_title(each.card, desk.lang, _TITLE),
        dek=dek.format(names=names, n=len(citers)),
        papers=[key, *citers],
        blocks=blocks,
        about=key,
        teaser=words["teaser"].format(name=desk.name(key)),
        leads=[key],
    )


__all__ = ["primers"]
