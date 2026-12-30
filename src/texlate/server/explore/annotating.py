"""请助手给星图写标注：每座岛在解决什么，哪两篇有什么关系，哪里还空着。

助手写的每一条都核对过才用：关系和空白要有原文，写到的数要印在所配的原文里，只有一边有依据
的标明是推断。通不过的不用，那里照旧是程序自己找的。
"""

from __future__ import annotations

import logging
import re
import time
from collections import Counter
from typing import TYPE_CHECKING, Any, Final, Literal

from texlate.server.explore.atlas import IslandNote, Notes
from texlate.server.explore.atlas_brief import MOST_RELATIONS
from texlate.server.explore.blockio import ObjectStream, check_block
from texlate.server.explore.excerpt import tight, width
from texlate.server.explore.footnotes import ID, IDS, unmarked
from texlate.server.explore.gaps import MOST_GAPS
from texlate.server.explore.numerals import missing, numerals, telling
from texlate.server.explore.pace import effort
from texlate.server.explore.text import tokens
from texlate.server.local_agents import LABELS, AgentError, run_agent
from texlate.server.schemas.blocks import ProseBlock
from texlate.server.schemas.explore import AtlasEdge, AtlasGap

if TYPE_CHECKING:
    from collections.abc import Sequence

    from texlate.server.explore.atlas_brief import AtlasBrief
    from texlate.server.explore.islands import Island
    from texlate.server.explore.meanwhile import Lang
    from texlate.server.schemas.blocks import Cite
    from texlate.server.schemas.common import AgentName

logger = logging.getLogger(__name__)

_WORDS: Final = {
    "zh": {
        "gathering": "正在找出各篇的要点和原文",
        "reading": "{who}在读{n}篇论文的要点和{k}处原文",
        "aside": "先看看{name}：{text}",
        "thinking": "{who}在想怎么标，已想约{tokens}个词元",
        "island": "写好了“{name}”的概述",
        "relation": "标好{n}条关系，刚写完{a}和{b}",
        "gap": "写好{n}处空白，刚写完“{title}”",
        "waited": "已用{n}秒，{stage}",
        "gist": "{gist}。{text}",
        "inferred": "推断：",
        "unfinished": "{who}没有写完就停了，星图还是原来的样子。可以再试一次",
        "useless": "{who}写的标注都没有通过核对，星图还是原来的样子。可以再试一次",
    },
    "en": {
        "gathering": "Collecting the key points and passages of each paper",
        "reading": "{who} is reading the notes on {n} papers and {k} passages",
        "aside": "Meanwhile, {name}: {text}",
        "thinking": "{who} is working it out, about {tokens} tokens of thinking so far",
        "island": "Described “{name}”",
        "relation": "Marked relation {n}, between {a} and {b}",
        "gap": "Described gap {n}, “{title}”",
        "waited": "{n} s so far. {stage}",
        "gist": "{gist}. {text}",
        "inferred": "Inferred: ",
        "unfinished": "{who} stopped before the end. The map is as it was;"
        " please try again",
        "useless": "Nothing {who} wrote could be confirmed. The map is as it was;"
        " please try again",
    },
}
_ISLAND: Final = re.compile(r"岛\s?(\d+)")
_KINDS: Final[dict[str, Literal["extends", "contrasts", "applies"]]] = {
    "extends": "extends",
    "contrasts": "contrasts",
    "applies": "applies",
}
#: 写一遍标注最多等多少秒
_LIMIT: Final = 600
#: 助手动笔以前停这么多秒没有进展，就给读者换一句别的
_QUIET: Final = 4
#: 想了多少只说到整百
_ROUGH: Final = 100
#: 标注过的关系至少和引用一样醒目
_SHOWN: Final = 0.55
#: 岛名的宽度，以一个汉字为 1；英文名字要长一些
_NAME: Final = {"zh": (2, 10), "en": (2, 16)}
#: 空白每一侧至多列几篇代表
_REPRESENTATIVES: Final = 2


class Progress:
    """标注写到哪里，能直接给读者看；每次来问都现算，用时总是新的。

    有的助手动笔前一分钟不报进展。每停几秒就换一句 ``asides`` 里的，等的人也有东西
    可读；动笔以后只说写到哪里，免得像是退了回去。
    """

    def __init__(self, lang: Lang) -> None:
        """从此刻起计时。"""
        self._words = _WORDS[lang]
        self._began = self._heard = time.monotonic()
        self._stage = self._words["gathering"]
        self.asides: list[str] = []

    def say(self, stage: str) -> None:
        """有了新进展；已经换上去过的几句不再说。"""
        del self.asides[: self._changes()]
        self._stage, self._heard = stage, time.monotonic()

    @property
    def stage(self) -> str:
        """此刻该说的话。页面上只有一行，用时放在前面才不会被截掉。"""
        shown = [self._stage, *self.asides]
        changes = self._changes()
        line = shown[changes if changes < len(shown) else 0]
        waited = int(time.monotonic() - self._began)
        return self._words["waited"].format(n=waited, stage=line) if waited else line

    def _changes(self) -> int:
        """从上一次有进展到现在，该换过几句了。"""
        return int((time.monotonic() - self._heard) / _QUIET)


async def annotate(chart: AtlasBrief, agent: AgentName, progress: Progress) -> Notes:
    """写一遍标注，写到哪里随时告诉 ``progress``。

    助手没写到结尾，或者写的没有一条用得上时，抛 ``AgentError``。
    """
    words, who, desk = _WORDS[chart.lang], LABELS[agent], _Desk(chart)
    stream, heard = ObjectStream(last="done"), False

    def hear(text: str) -> None:
        nonlocal heard
        heard = True
        for record in stream.feed(text):
            if told := desk.take(record):
                progress.asides.clear()
                progress.say(told)

    def think(spent: int) -> None:
        if not heard and (rough := spent // _ROUGH * _ROUGH):
            progress.say(words["thinking"].format(who=who, tokens=f"{rough:,}"))

    readings = chart.brief.readings
    quotes = sum(len(reading.quotes) for reading in readings)
    progress.say(words["reading"].format(who=who, n=len(readings), k=quotes))
    progress.asides += [
        tight(words["aside"].format(name=name, text=text)) for name, text in chart.about
    ]
    reply = await run_agent(
        chart.prompt(),
        agent=agent,
        effort=effort(agent),
        on_text=hear,
        on_think=think,
        limit=_LIMIT,
    )
    if not heard:
        hear(reply.text)
    for record in stream.close():
        desk.take(record)
    if not stream.ended:
        raise AgentError(words["unfinished"].format(who=who))
    notes = desk.finish()
    if not notes.edges and not any(note.summary for note in notes.islands.values()):
        raise AgentError(words["useless"].format(who=who))
    notes.agent, notes.model, notes.built_at = agent, reply.model, time.time()
    return notes


class _Desk:
    """收下助手写的标注，一条条核对。"""

    def __init__(self, chart: AtlasBrief) -> None:
        self._chart, self._notes = chart, Notes(lang=chart.lang)
        #: 各类有几条没有采用
        self._refused: Counter[str] = Counter()
        self._words = _WORDS[chart.lang]
        self._sources = chart.brief.sources()
        self._owned = {key for i in chart.islands.values() for key in i.papers}
        #: 要起名的岛，助手起的名字
        self._named: dict[str, str] = {}
        #: 每个编号是哪篇论文写的、列在哪篇下面；两者不同，就是前者引用后者时说的
        listed = (
            (quote.paper, reading.paper)
            for reading in chart.brief.readings
            for quote in reading.quotes
        )
        self._about = {f"E{number}": pair for number, pair in enumerate(listed, 1)}

    def take(self, record: dict[str, Any]) -> str:
        """收下一条，返回给读者看的进展；没有采用的为空。"""
        kinds = {"island": self._island, "relation": self._relation, "gap": self._gap}
        kind = str(record.get("type"))
        if kind not in kinds:
            return ""
        told = kinds[kind](record)
        if not told and not record.get("drop"):
            self._refused[kind] += 1
        return told

    def finish(self) -> Notes:
        """收下的全部标注。要等都写完，才看得出哪些岛名太像。"""
        if self._refused:
            # 内容可能夹带原文，日志只记各类有几条。
            logger.warning("星图标注有几条没有采用 %s", dict(self._refused))
        islands = self._chart.islands.values()
        final = {i.id: self._named.get(i.id) or i.name for i in islands}
        count = Counter(word for name in final.values() for word in {*tokens(name)})
        low, high = _NAME[self._chart.lang]
        for key, name in self._named.items():
            common = any(2 * count[word] > len(final) for word in tokens(name))
            alone = [*final.values()].count(name) == 1
            if low <= width(name) <= high and alone and not common:
                self._notes.islands[key].name = name
        return self._notes

    # ---- 三种标注 ----

    def _island(self, record: dict[str, Any]) -> str:
        island = self._chart.islands.get(_code(record, "id"))
        if island is None or island.id in self._notes.islands:
            return ""
        text, name = self._plain(record.get("text")), self._plain(record.get("name"))
        # 概述没有出处可配，写了数字就不用。
        text = "" if telling(text) else text
        if island.split and name:
            self._named[island.id] = name
        self._notes.islands[island.id] = IslandNote(summary=text, papers=island.papers)
        return self._words["island"].format(name=island.name) if text else ""

    def _relation(self, record: dict[str, Any]) -> str:
        edges, codes = self._notes.edges, self._sources.aliases
        source, target = (codes.get(_code(record, end), "") for end in ("from", "to"))
        pair = {source, target}
        if (
            "" in pair
            or source == target
            or len(edges) == MOST_RELATIONS
            or any({edge.source, edge.target} == pair for edge in edges)
        ):
            return ""
        edge = self._related(record, source, target)
        if edge is None:
            return ""
        edges.append(edge)
        names = self._chart.brief.names
        return self._words["relation"].format(
            n=len(edges), a=names[source], b=names[target]
        )

    def _related(
        self, record: dict[str, Any], source: str, target: str
    ) -> AtlasEdge | None:
        """一条关系，说明的第一句是能写在连线旁边的要点。

        原文只能出自这两篇，至少一篇在库里；延伸和应用要真的引用过对方。
        """
        proven = self._proven(record.get("text"))
        kind = _KINDS.get(_code(record, "kind"))
        if proven is None or kind is None:
            return None
        text, cites = proven
        pair, sides = frozenset((source, target)), {cite.paper for cite in cites}
        if not sides <= pair or not pair & self._owned:
            return None
        drawn = self._chart.edges.get(pair)
        if kind != "contrasts" and (
            drawn is None or (drawn.kind, drawn.source) != ("cites", source)
        ):
            return None
        # 一篇引用另一篇时自己写的那句，说的就是两篇的关系。
        quoted = {self._about.get(name) for name in _quoted(record["text"])}
        direct = {(source, target)} | (
            {(target, source)} if kind == "contrasts" else set()
        )
        gist = self._plain(record.get("gist")).rstrip("。.；;")
        if gist and not telling(gist):
            text = self._words["gist"].format(gist=gist, text=text)
        if sides != pair and not quoted & direct:
            text = self._inferred(text)
        return AtlasEdge(
            source=source,
            target=target,
            kind=kind,
            weight=max(_SHOWN, drawn.weight if drawn else 0),
            note=text,
            evidence=cites,
        )

    def _gap(self, record: dict[str, Any]) -> str:
        gaps, offered = self._notes.gaps, self._chart.gaps.get(_code(record, "id"))
        gap = None if record.get("drop") else self._spotted(record)
        if offered and (gap or record.get("drop")):
            self._notes.judged.append(offered.id)
        if gap is None or len(gaps) == MOST_GAPS or gap.id in {it.id for it in gaps}:
            return ""
        gaps.append(gap)
        return self._words["gap"].format(n=len(gaps), title=gap.title)

    def _spotted(self, record: dict[str, Any]) -> AtlasGap | None:
        """一处空白：两座岛各有原文，写到的几篇也没有互相引用。"""
        islands = self._chart.islands
        near, far = (islands.get(_code(record, end)) for end in ("from", "to"))
        title, question = (self._plain(record.get(x)) for x in ("title", "question"))
        proven = self._proven(record.get("text"))
        if not (near and far and title and question and proven) or near is far:
            return None
        text, cites = proven
        written = [number for cite in cites for number in numerals(cite.quote)]
        left, right = _on(near, cites), _on(far, cites)
        if (
            not (left and right)
            or missing(telling(f"{title}；{question}"), written)
            or any(self._linked(a, b) for a in left for b in right)
        ):
            return None
        return AtlasGap(
            id="+".join(sorted((near.id, far.id))),
            title=title,
            text=text,
            clusters=[near.id, far.id],
            question=question,
            papers=[*left, *right],
            evidence=cites,
        )

    # ---- 核对 ----

    def _proven(self, value: object) -> tuple[str, list[Cite]] | None:
        """一段带编号的话，去掉角标以后的文字和各处原文；有一处查不到或数对不上时为空。"""
        said = self._chart.brief.named({"type": "prose", "text": self._spelled(value)})
        block = check_block(said, self._sources).block
        if not isinstance(block, ProseBlock) or not block.cites:
            return None
        sound = all(
            cite.found and {each.why for each in cite.said} <= {"", "page"}
            for cite in block.cites
        )
        return (unmarked(block.text), block.cites) if sound else None

    def _plain(self, value: object) -> str:
        """不带出处的文字：代号换成称呼，标点排好。"""
        text = IDS.sub("", self._spelled(value))
        return self._chart.brief.named(" ".join(text.split()))

    def _spelled(self, value: object) -> str:
        """漏在话里的「岛1」换成那座岛的名字。"""

        def name(code: re.Match[str]) -> str:
            island = self._chart.islands.get(f"岛{code[1]}")
            return f"“{island.name}”" if island else code[0]

        return _ISLAND.sub(name, value) if isinstance(value, str) else ""

    def _inferred(self, text: str) -> str:
        lead = self._words["inferred"]
        return text if text.startswith(lead.rstrip("： :")) else lead + text

    def _linked(self, one: str, other: str) -> bool:
        edge = self._chart.edges.get(frozenset((one, other)))
        return edge is not None and edge.kind == "cites"


def _code(record: dict[str, Any], field: str) -> str:
    """代号里偶尔夹着空格：「论文 3」。"""
    return "".join(str(record.get(field) or "").split())


def _quoted(text: str) -> list[str]:
    """正文方括号里的全部编号。"""
    return [name for marks in IDS.findall(text) for name in ID.findall(marks)]


def _on(island: Island, cites: Sequence[Cite]) -> list[str]:
    """原文出自这座岛上的哪几篇，先写到的在前。"""
    found = dict.fromkeys(cite.paper for cite in cites if cite.paper in island.papers)
    return [*found][:_REPRESENTATIVES]


__all__ = ["Progress", "annotate"]
