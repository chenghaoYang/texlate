"""一篇论文和论文库里哪几篇有关、各是什么关系，速览里用；库内库外都可以。

每条关系都写给正在看的这篇：「某篇正文5次提到它」，「它」就是这一篇。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Final, NamedTuple

from texlate.server.explore.facts import Facts
from texlate.server.explore.profile import themes_of
from texlate.server.explore.reasons import Explainer

if TYPE_CHECKING:
    from collections.abc import Callable, Sequence

    from texlate.server.explore.candidates import Material
    from texlate.server.explore.corpus import Corpus
    from texlate.server.explore.facts import Candidate
    from texlate.server.schemas.explore import Reason, Theme

#: 最多列几篇；说得出具体关系的不到几篇时，用同一个方向里最接近的补上
_MOST, _ENOUGH = 6, 3
#: 库内论文的名片上写几条
_REASONS: Final = 3


class Ties(NamedTuple):
    """``reasons`` 写在这一篇的名片上，``papers`` 是有关的论文，关系实在的在前。"""

    reasons: list[Reason]
    papers: dict[str, Reason]


def direction_of(corpus: Corpus, key: str, material: Material | None) -> str:
    """一篇论文属于哪个方向；和哪个都只是沾边时为空。"""
    themes = themes_of(corpus)
    if material is None:
        return next((theme.id for theme in themes if key in theme.papers), "")
    return Facts(corpus, themes, material, corpus.today).of(*material.cards).home


def ties_inside(corpus: Corpus, key: str) -> Ties:
    """一篇库内论文和库里别的几篇：互相引用的在前，其余按接近程度。"""
    themes = themes_of(corpus)
    explainer = Explainer(corpus, themes)
    linked = {x for pair in corpus.citations_within() if key in pair for x in pair}
    ranked = sorted(
        corpus.papers.keys() - {key},
        key=lambda other: (other not in linked, -corpus.affinity(key, other), other),
    )
    found = _found(ranked, lambda other: explainer.between(other, key))
    reasons = [*found.values()][:_REASONS]
    home = next((theme for theme in themes if key in theme.papers), None)
    return Ties(reasons, _padded(found, ranked, home, explainer))


def ties_outside(
    corpus: Corpus, material: Material, shown: Sequence[Reason] = ()
) -> Ties:
    """材料里唯一的那篇库外论文和库内各篇；``shown`` 是别处已经给它写过的理由。

    理由里提到的论文都在其中，点开理由才找得到是哪几篇。
    """
    themes = themes_of(corpus)
    facts = Facts(corpus, themes, material, corpus.today)
    explainer, each = Explainer(corpus, themes), facts.of(*material.cards)
    ranked = _ranked(corpus, facts, each)
    reasons = [*shown] or explainer.of(each)
    found = _found(ranked, lambda key: explainer.toward(each, key), reasons)
    home = next((theme for theme in themes if theme.id == each.home), None)
    return Ties(reasons, _padded(found, ranked, home, explainer))


def near_outside(corpus: Corpus, material: Material) -> list[str]:
    """库内和材料里那篇库外论文有关的各篇，关系实在的在前；理由写不写得下都算。"""
    themes = themes_of(corpus)
    facts = Facts(corpus, themes, material, corpus.today)
    explainer, each = Explainer(corpus, themes), facts.of(*material.cards)
    linked = {*each.citing, *each.cites, *each.authors}
    ranked = _ranked(corpus, facts, each)
    return [key for key in ranked if key in linked or explainer.common(each, key)]


def _ranked(corpus: Corpus, facts: Facts, each: Candidate) -> list[str]:
    """库内各篇：引用它的在前，再是它引用的、参考文献相同的、作者相同的、内容相近的。"""
    return sorted(
        corpus.papers,
        key=lambda key: (
            -each.citing.get(key, 0),
            key not in each.cites,
            -each.shared.get(key, 0),
            key not in each.authors,
            -facts.between(each, key),
            key,
        ),
    )


def _found(
    ranked: Sequence[str],
    tie: Callable[[str], Reason | None],
    reasons: Sequence[Reason] = (),
) -> dict[str, Reason]:
    """说得出具体关系的几篇；``reasons`` 提到的不限篇数，也可以是保存过的库外论文。"""
    named = {key: reason for reason in reversed(reasons) for key in reason.papers}
    out: dict[str, Reason] = {}
    for key in ranked:
        if len(out) >= _MOST and key not in named:
            continue
        if reason := tie(key) or named.get(key):
            out[key] = reason
    return out | {key: named[key] for key in named if key not in out}


def _padded(
    found: dict[str, Reason],
    ranked: Sequence[str],
    home: Theme | None,
    explainer: Explainer,
) -> dict[str, Reason]:
    """具体关系太少时，补上同一个方向里最接近的几篇。"""
    peers = [key for key in ranked if home and key in home.papers and key not in found]
    for key in peers[: max(0, _ENOUGH - len(found))]:
        if home and (reason := explainer.alongside(key, home.id)):
            found[key] = reason
    return found


__all__ = ["Ties", "direction_of", "near_outside", "ties_inside", "ties_outside"]
