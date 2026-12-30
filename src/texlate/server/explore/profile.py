"""兴趣画像：把论文库归成几个研究方向。今日刊、星图和提问共用同一份方向与颜色。

自动结果由 ``grouping`` 按内容归出，用户的设置和助手的归纳存在 ``ProfileState`` 里。
每一项都是用户的优先，其次助手的，最后才是自动的。
"""

from __future__ import annotations

import hashlib
import math
from itertools import count, zip_longest
from typing import TYPE_CHECKING, Literal

from texlate.server.explore.cards import library_cards
from texlate.server.explore.grouping import Cluster, cluster
from texlate.server.explore.memory import Direction
from texlate.server.explore.questions import puzzles
from texlate.server.library_index import title_key
from texlate.server.schemas.art import HUES
from texlate.server.schemas.explore import Job, Profile, Signals, Theme

if TYPE_CHECKING:
    from collections.abc import Container

    from texlate.server.explore.corpus import Corpus
    from texlate.server.schemas.explore import Month, ProfileAction

_DAY = 86400
#: 论文在方向里的分量：入库越久越轻，最后保留四成；近一个月打开过的再加三成
_HALF_LIFE = 60 * _DAY
_KEPT = 0.4
_OPENED = 0.3
_RECENT = 30 * _DAY
#: 自动权重的下限；用户新增、还没有论文的方向是主动要求的，起点高一些
_LEAST = 0.15
_WANTED = 0.7
#: 每次多推、少推或保存让所属方向的权重变动的比例，以及累计的上限
_NUDGE = 0.15
_NUDGES = 4
_KEYWORDS = 8
#: 检索词会发往外部；词条都是通用术语，太多会稀释检索结果
_QUERIES = 6
_QUESTIONS = 3
#: 近两个月的月均投稿与再往前四个月相比，高低超过这一比例才算升降
_RISING = 1.2
_FADING = 0.85
_LATE, _EARLY = 2, 4
#: 更早几个月每月都不足这么多篇，说明这个方向刚出现
_FEW = 3


def themes_of(corpus: Corpus) -> list[Theme]:
    """各个研究方向：固定的在前，其余按权重，静音的在最后。每篇论文至多属于一个方向。"""
    kept = [
        (each, saved)
        for each in _clusters(corpus)
        if not (saved := corpus.profile.directions.get(each.id, Direction())).removed
    ]
    presence = [_presence(corpus, each) for each, _ in kept]
    most = max(presence, default=0) or 1.0
    hues = _hues(corpus, [each for each, _ in kept])
    themes = [
        _theme(corpus, each, saved, hues[each.id], share / most)
        for (each, saved), share in zip(kept, presence, strict=True)
    ]
    return sorted(themes, key=lambda t: (t.muted, not t.pinned, -t.weight, t.id))


def profile_of(corpus: Corpus, job: Job | None = None) -> Profile:
    """画像页的全部内容；``job`` 是正在进行的归纳。"""
    themes = themes_of(corpus)
    state, papers = corpus.profile, corpus.papers.values()
    marks = corpus.taste.papers.values()
    return Profile(
        themes=themes,
        papers=library_cards(corpus, (key for t in themes for key in t.papers)),
        signals=Signals(
            papers=len(papers),
            insights=sum(paper.insight is not None for paper in papers),
            groups=len(corpus.groups),
            opened=sum(paper.read for paper in papers),
            saved=sum(bool(mark.saved_at) for mark in marks),
            feedback=sum(bool(mark.taste) or mark.hidden for mark in marks),
        ),
        updated_at=max((state.updated_at, *(paper.added for paper in papers))),
        agent=state.agent,
        model=state.model,
        job=job or Job(),
    )


def _clusters(corpus: Corpus) -> list[Cluster]:
    return cluster(corpus, corpus.profile.wanted())


def _theme(
    corpus: Corpus, each: Cluster, saved: Direction, hue: int, share: float
) -> Theme:
    grouped = each.id in corpus.groups
    names = (each.name_en, each.name) if corpus.lang == "en" else (each.name, "")
    auto = next(filter(None, names), "")
    title = saved.title_en if corpus.lang == "en" else saved.title
    words = [t.en if corpus.lang == "en" else t.zh for t in each.topics]
    # 先取各主题的第一种说法，主题少的再补上别的说法。
    spoken = zip_longest(*(topic.queries for topic in each.topics))
    queries = [*saved.queries, *(query for row in spoken for query in row if query)]
    weight = _WANTED if saved.custom and not each.papers else math.sqrt(share)
    weight *= 1 + _NUDGE * _leaning(corpus, each.id)
    return Theme(
        id=each.id,
        name=saved.name or (each.name if grouped else title or auto),
        name_en=saved.title_en or each.name_en,
        summary=saved.summary,
        keywords=list(dict.fromkeys([*saved.keywords, *words]))[:_KEYWORDS],
        queries=list(dict.fromkeys(queries))[:_QUERIES],
        questions=(saved.questions or _questions(corpus, each))[:_QUESTIONS],
        weight=round(
            max(_LEAST, min(1.0, weight)) if saved.weight is None else saved.weight, 3
        ),
        tuned=saved.weight is not None,
        trend=trend_of(saved.months),
        pinned=saved.pinned,
        muted=saved.muted,
        hue=hue,
        papers=each.papers,
        months=saved.months,
    )


def _presence(corpus: Corpus, each: Cluster) -> float:
    """一个方向在论文库里的分量，按入库时间与是否读过折算成篇数。"""
    total = 0.0
    for key in each.papers:
        paper = corpus.papers[key]
        fresh = 0.5 ** (max(0.0, corpus.now - paper.added) / _HALF_LIFE)
        total += _KEPT + (1 - _KEPT) * fresh
        total += _OPENED * (corpus.now - paper.opened < _RECENT)
    return total


def _leaning(corpus: Corpus, theme: str) -> float:
    """用户对这个方向的推荐表示过多少次喜欢或不喜欢，有上限。"""
    marks = corpus.taste.papers.values()
    total = sum(mark.pull for mark in marks if mark.theme == theme)
    return max(-_NUDGES, min(_NUDGES, total))


def _questions(corpus: Corpus, each: Cluster) -> list[str]:
    """精读里还没有定论的问题，每篇取一个，最近入库的在前。精读只有中文的。"""
    if corpus.lang == "en":
        return []
    papers = sorted((corpus.papers[key] for key in each.papers), key=lambda p: -p.added)
    return [found[0].question for paper in papers if (found := puzzles(paper))]


def trend_of(
    months: list[Month],
) -> Literal["new", "rising", "steady", "fading"] | None:
    """按近月投稿量判断升降；统计的月份不够时不下结论。"""
    if len(months) < _LATE + _EARLY:
        return None
    counts = [month.count for month in months]
    late = sum(counts[-_LATE:]) / _LATE
    early = sum(counts[-_LATE - _EARLY : -_LATE]) / _EARLY
    if max(counts[:-_LATE]) < _FEW <= late:
        return "new"
    if late >= _RISING * early and late > early + 1:
        return "rising"
    return "fading" if late <= _FADING * early else "steady"


# ---------- 颜色 ----------


def _hues(corpus: Corpus, found: list[Cluster]) -> dict[str, int]:
    """分组沿用论文库里的颜色，其余用记住的；都没有就取当前用得最少的一种。"""
    out: dict[str, int] = {}
    for each in found:
        saved = corpus.profile.directions.get(each.id)
        hue = corpus.hues.get(each.id) or (saved.hue if saved else None)
        if hue is not None:
            out[each.id] = hue
    used = list(out.values())
    for each in found:
        if each.id not in out:
            out[each.id] = min(HUES, key=used.count)
            used.append(out[each.id])
    return out


def settle_hues(corpus: Corpus) -> bool:
    """记住新方向的颜色，此后论文库怎么变都不换；有新记下的返回真。"""
    found = _clusters(corpus)
    fresh = {
        tid: hue
        for tid, hue in _hues(corpus, found).items()
        if tid not in corpus.hues
        and (corpus.profile.directions.get(tid) or Direction()).hue is None
    }
    for tid, hue in fresh.items():
        corpus.profile.directions.setdefault(tid, Direction()).hue = hue
    return bool(fresh)


# ---------- 用户的编辑 ----------


def edit(corpus: Corpus, action: ProfileAction) -> bool:
    """把用户的编辑写进 ``corpus.profile``；指向不存在的方向返回假。"""
    directions = corpus.profile.directions
    if action.action == "add":
        return _add(corpus, action)
    if action.theme_id not in {theme.id for theme in themes_of(corpus)}:
        return False
    saved = directions.setdefault(action.theme_id, Direction())
    match action.action:
        case "weight":
            saved.weight = action.weight
        case "rename":
            saved.name = action.name
        case "pin" | "unpin":
            saved.pinned = action.action == "pin"
        case "mute" | "unmute":
            saved.muted = action.action == "mute"
        case "remove":
            saved.removed = True
        case _:
            return False
    return True


def _add(corpus: Corpus, action: ProfileAction) -> bool:
    """新增方向；与移除过的方向同名或同 id 时恢复原来那个，设置和颜色都还在。"""
    if not action.name:
        return False
    directions = corpus.profile.directions
    wanted = title_key(action.name)
    known = {each.id: each for each in _clusters(corpus)}
    for tid, saved in directions.items():
        each = known.get(tid)
        names = (saved.name, saved.title, *((each.name, each.name_en) if each else ()))
        if saved.removed and (
            tid == action.theme_id or wanted in {title_key(n) for n in names if n}
        ):
            saved.removed = False
            return True
    if any(title_key(theme.name) == wanted for theme in themes_of(corpus)):
        return True
    directions[_own_id(wanted, directions)] = Direction(
        name=action.name, custom=True, weight=action.weight
    )
    settle_hues(corpus)
    return True


def _own_id(name: str, taken: Container[str]) -> str:
    """自建方向的编号，由名字算出；已经给了别的方向（它后来改了名）就换一个。"""
    names = (f"{name} {n}" if n > 1 else name for n in count(1))
    ids = (f"own-{hashlib.sha256(it.encode()).hexdigest()[:10]}" for it in names)
    return next(tid for tid in ids if tid not in taken)


__all__ = ["edit", "profile_of", "settle_hues", "themes_of", "trend_of"]
