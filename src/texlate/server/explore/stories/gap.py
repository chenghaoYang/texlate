"""空白：你库里一边有做法，另一边有场景，却没有一篇同时谈到两者。

空白只在你自己的论文库里成立，文中要说明这一点。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Final

from texlate.server.explore.gaps import gaps
from texlate.server.explore.islands import islands_of
from texlate.server.explore.notes import cited
from texlate.server.explore.stars import Sky
from texlate.server.explore.stories.desk import Draft, callout, listing, prose

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.explore.stories.desk import Desk
    from texlate.server.schemas.blocks import Block
    from texlate.server.schemas.explore import AtlasGap

_TEXT: Final = {
    "zh": {
        "title": "{one}，能不能用在{other}上",
        "dek": "{name_one}在做前者，{name_other}在做后者，你库里没有一篇同时谈到两者。",
        "sides": "**两边各自做到了哪里**",
        "why": "**为什么说是空白** {text}",
        "ask": "可以这样问下去",
        "bound": "这里只看了你库里的论文。别处也许已经有人做过，提问时会到 arXiv 再查一遍。",
        "teaser": "想想{one}能不能用在{other}上",
    },
    "en": {
        "title": "Could {one} work for {other}?",
        "dek": "{name_one} covers the first and {name_other} the second. Nothing in your"
        " library covers both.",
        "sides": "**Where each side stands**",
        "why": "**Why this counts as a gap** {text}",
        "ask": "A question to start from",
        "bound": "This looks only at your library. Someone may have done it already, and"
        " asking will search arXiv again.",
        "teaser": "ask whether {one} could work for {other}",
    },
}


def gaps_between(desk: Desk) -> Iterator[Draft]:
    """依据最足的在前。"""
    islands = islands_of(desk.corpus, {})
    side = {key: island.id for island in islands for key in island.papers}
    for gap in gaps(Sky(desk.corpus, islands, {}), islands):
        far = next(key for key in gap.papers if side[key] == gap.clusters[1])
        yield _draft(desk, gap, gap.papers[0], far)


def _draft(desk: Desk, gap: AtlasGap, near: str, far: str) -> Draft:
    """``near`` 是出做法的一篇，``far`` 是有场景的一篇。"""
    words = _TEXT[desk.lang]
    one, _, other = gap.title.partition(" × ")
    rows = [cited(f"**{desk.name(key)}** {desk.brief(key)}") for key in gap.papers]
    blocks: list[Block] = [
        prose(words["sides"]),
        listing(rows),
        prose(words["why"].format(text=gap.text)),
        callout("question", words["ask"], gap.question),
        prose(words["bound"]),
    ]
    return Draft(
        format="gap",
        title=words["title"].format(one=one, other=other),
        dek=words["dek"].format(name_one=desk.name(near), name_other=desk.name(far)),
        papers=[near, far, *(key for key in gap.papers if key not in {near, far})],
        blocks=blocks,
        about=f"gap {gap.title}",
        teaser=words["teaser"].format(one=one, other=other),
    )


__all__ = ["gaps_between"]
