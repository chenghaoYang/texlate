"""回答过程的步骤清单：只写真正发生的事，读到哪里、摘到什么随时更新。"""

from __future__ import annotations

import asyncio
import time
from contextlib import asynccontextmanager
from typing import TYPE_CHECKING, Any, Final

from texlate.server.explore.excerpt import clip, tight, width
from texlate.server.schemas.explore import AskStep

if TYPE_CHECKING:
    from collections.abc import AsyncIterator, Callable, Iterable, Iterator
    from typing import Literal

    from texlate.server.explore.extract import Evidence
    from texlate.server.schemas.explore import AskTurn

_TEXT: Final = {
    "zh": {
        "pick": "从{n}篇里挑相关的论文",
        "leading": "先看到{names}",
        "about": "{name}：{text}",
        "picking": "挑中{names}",
        "picked": "从{n}篇里挑出{k}篇",
        "guessed": "助手没给出判断，按检索从{n}篇里挑出{k}篇",
        "scoped": "想想在你选的{n}篇里找什么",
        "settling": "想好了在{names}里找什么",
        "given": "按你选的{k}篇回答",
        "nothing": "库里没有直接相关的论文",
        "empty": "论文库还是空的，想想该查什么",
        "outside": "论文库还是空的，到arXiv上找",
        "read": "读{name}第{pages}页",
        "skimming": "先通读一遍",
        "place": "第{page}页",
        "gathered": "已摘到{name}{text}",
        "colon": "：",
        "quotes": "摘出{n}处原文",
        "no_quotes": "这几页没有直接回答问题的内容",
        "unreadable": "{name}没有可读的原文，改用已有的精读",
        "unread": "{name}没有读成，改用已有的精读",
        "skim": "翻另外{n}篇的精读",
        "fetch": "取{n}篇库外论文的摘要",
        "fetched": "{n}篇库外论文只看了摘要",
        "partly": "{names}；没取到{lost}，这次没有用上",
        "unfetched": "没取到{lost}，这次没有用上",
        "search": "查arXiv：{terms}",
        "searched": "只读摘要，挑出{n}篇：{names}",
        "nothing_new": "没有找到更相关的新论文",
        "offline": "没有查成，只用库里的论文回答",
        "write": "写回答",
        "resume": "接着写回答",
        "sorting": "从{n}处原文里挑用得上的",
        "thought": "{doing}，已想约{tokens}个词元",
        "thinking": "已想约{tokens}个词元",
        "reached": "{doing}，写到{item}",
        "amount": "{doing}，已写约{n}字",
        "still": "{doing}，已经{n}秒没有新进展",
        "silent": "已经{n}秒没有新进展",
        "wrote": "{n}块，引用{k}处原文",
        "listed": "、",
        "no_library": "论文库还是空的。打开“也找新论文”再问一次，或先添加几篇论文",
        "none_chosen": "你选的论文一篇也没有取到。联网后可以接着答，也可以换几篇再问",
        "no_evidence": "没有找到能回答这个问题的论文。换个问法，或打开“也找新论文”再试",
        "malformed": "助手没有按约定的格式作答，请重试",
        "unfinished": "助手没有写完就停了，可以接着写",
    },
    "en": {
        "pick": "Looking through {n} papers for the relevant ones",
        "leading": "Starting with {names}",
        "about": "{name}: {text}",
        "picking": "Chose {names}",
        "picked": "Picked {k} of {n} papers",
        "guessed": "The assistant did not choose; search picked {k} of {n} papers",
        "scoped": "Working out what to look for in the {n} papers you chose",
        "settling": "Knows what to look for in {names}",
        "given": "Answering from the {k} papers you chose",
        "nothing": "No paper in the library deals with this directly",
        "empty": "The library is empty; working out what to search for",
        "outside": "The library is empty; looking on arXiv",
        "read": "Reading {name}, pages {pages}",
        "skimming": "Reading it through first",
        "place": "Page {page}",
        "gathered": "Found in {name}, {text}",
        "colon": ": ",
        "quotes": "{n} passages found",
        "no_quotes": "Nothing on these pages answers the question directly",
        "unreadable": "{name} has no readable original; using its existing summary",
        "unread": "{name} could not be read; using its existing summary",
        "skim": "Going through the summaries of {n} other papers",
        "fetch": "Fetching the abstracts of {n} papers outside the library",
        "fetched": "{n} papers outside the library, abstracts only",
        "partly": "{names}; could not fetch {lost}, left out this time",
        "unfetched": "Could not fetch {lost}, left out this time",
        "search": "Searching arXiv for {terms}",
        "searched": "{n} papers, abstracts only: {names}",
        "nothing_new": "No closer new papers found",
        "offline": "arXiv did not answer; using the library only",
        "write": "Writing the answer",
        "resume": "Continuing the answer",
        "sorting": "Choosing among {n} passages",
        "thought": "{doing}, about {tokens} tokens of thinking so far",
        "thinking": "About {tokens} tokens of thinking so far",
        "reached": "{doing}, now at {item}",
        "amount": "{doing}, about {n} words so far",
        "still": "{doing}. Nothing new for {n} s",
        "silent": "Nothing new for {n} s",
        "wrote": "{n} blocks citing {k} passages",
        "listed": ", ",
        "no_library": "Your library is empty. Turn on “Find new papers” and ask again,"
        " or add some papers first",
        "none_chosen": "None of the papers you chose could be fetched. Continue"
        " once you are online, or choose others and ask again",
        "no_evidence": "No paper answers this question. Rephrase it, or turn on"
        " “Find new papers” and try again",
        "malformed": "The assistant did not answer in the agreed format. Please retry",
        "unfinished": "The assistant stopped before the end. You can continue the answer",
    },
}

#: 词元数和字数只说到整百、整二十，免得一直跳
_ROUGH, _WORDS = 100, 20
_SAYS: Final = 44
#: 助手这么多秒没有动静，就先给读者看点别的；页面隔一会儿才取一次进展，留出这一截，
#: 读者看到的间隔才不超过五秒。每隔它的几分之一看一次有没有动静
_QUIET: Final = 4
_LOOKS: Final = 8
#: 正在写的块怎么说；键是块的类型
_WRITING: Final = {
    "zh": {
        "prose": "正在写正文",
        "stats": "正在列关键数字",
        "bars": "正在画图",
        "lines": "正在画图",
        "scatter": "正在画图",
        "heatmap": "正在画图",
        "table": "正在列表",
        "flow": "正在画流程",
        "timeline": "正在排时间线",
        "tree": "正在画分类",
        "papers": "正在列论文",
        "quote": "正在摘原文",
        "callout": "正在写提醒",
        "equation": "正在写公式",
        "explorer": "正在做可以拨动的推算",
        "figure": "正在配论文原图",
    },
    "en": {
        "prose": "Writing a paragraph",
        "stats": "Listing the key numbers",
        "bars": "Drawing a chart",
        "lines": "Drawing a chart",
        "scatter": "Drawing a chart",
        "heatmap": "Drawing a chart",
        "table": "Building a table",
        "flow": "Drawing the flow",
        "timeline": "Laying out a timeline",
        "tree": "Drawing a tree",
        "papers": "Listing papers",
        "quote": "Picking a quote",
        "callout": "Writing a note",
        "equation": "Writing an equation",
        "explorer": "Building a calculator",
        "figure": "Adding a figure from the paper",
    },
}


class Steps:
    """一轮回答的步骤；每有变化就调用 ``saved``。"""

    def __init__(
        self, turn: AskTurn, lang: Literal["zh", "en"], saved: Callable[[], None]
    ) -> None:
        """``lang`` 是界面语言。"""
        self._turn = turn
        self._lang = lang
        self._words = _TEXT[lang]
        self._writing = _WRITING[lang]
        self.saved = saved

    def say(self, name: str, /, **facts: Any) -> str:  # noqa: ANN401 -- 填进文字的事实
        """一句步骤说明。"""
        return tight(self._words[name].format(**facts))

    def passage(self, found: Evidence) -> str:
        """摘到的一处原文在哪里、讲了什么。"""
        place = self.say("place", page=found.page) if found.page else ""
        where = " ".join(filter(None, (place, found.at)))
        says = clip(found.says, _SAYS)
        return tight(self.say("colon").join(filter(None, (where, says))))

    def thinking(self, doing: str, tokens: int) -> str:
        """还没写出字时的进展：在做什么、想了多少；``doing`` 可以没有。"""
        if not (rough := tokens // _ROUGH * _ROUGH):
            return doing
        name = "thought" if doing else "thinking"
        return self.say(name, doing=doing, tokens=f"{rough:,}")

    def writing(self, kind: str, title: str, item: str, text: str) -> str:
        """正在写哪一种块，标题是什么，写到了哪一项或写了多长；不认识的块为空。"""
        doing = self._writing.get(kind, "")
        if not doing:
            return ""
        doing = self.say("colon").join(filter(None, (doing, title)))
        if item:
            return self.say("reached", doing=doing, item=item)
        length = width(text) if self._lang == "zh" else len(text.split())
        rough = int(length // _WORDS * _WORDS)
        return self.say("amount", doing=doing, n=rough) if rough else doing

    def begin(self, name: str, /, **facts: Any) -> AskStep:  # noqa: ANN401 -- 填进文字的事实
        """开始一步；之后直接改 ``detail`` 就能更新进展。"""
        step = AskStep(label=self.say(name, **facts), state="running")
        self._turn.steps.append(step)
        self.saved()
        return step

    @asynccontextmanager
    async def meanwhile(
        self, step: AskStep, lines: Callable[[], Iterable[str]]
    ) -> AsyncIterator[None]:
        """助手每停几秒没有新进展，就给读者换一句话；它一出声就让开。

        动笔以前换上 ``lines`` 里的下一句，要用时才在工作线程里取；动笔以后，或者这些都
        说完了，就照实说停了多久。
        """
        telling = asyncio.create_task(self._fill(step, lines))
        try:
            yield
        finally:
            telling.cancel()

    async def _fill(self, step: AskStep, lines: Callable[[], Iterable[str]]) -> None:
        """``said`` 是助手最后一次说的，``shown`` 是读者正看着的。"""
        said = shown = step.detail
        heard = changed = time.monotonic()
        spare: Iterator[str] | None = None
        while True:
            await asyncio.sleep(_QUIET / _LOOKS)
            now = time.monotonic()
            if step.detail != shown:
                said = shown = step.detail
                heard = changed = now
            elif spare is None and now - changed >= _QUIET / 2:
                spare = iter(await asyncio.to_thread(lambda: list(lines())))
            elif spare and now - changed >= _QUIET:
                writing = said.startswith((*self._writing.values(),))
                line = "" if writing else next(spare, "")
                step.detail = shown = line or self._still(said, round(now - heard))
                changed = now

    def _still(self, doing: str, seconds: int) -> str:
        """停了多久；``doing`` 是助手最后一次说自己在做什么，可以没有。"""
        return self.say("still" if doing else "silent", doing=doing, n=seconds)

    def end(self, step: AskStep, detail: str = "", label: str = "") -> None:
        """这一步做完了；``label`` 换成结果的说法。"""
        step.state, step.detail = "done", detail
        step.label = label or step.label
        self.saved()

    def fail(self, step: AskStep, reason: str) -> None:
        """这一步没做成；其余的照常进行。"""
        step.state, step.detail = "error", reason
        self.saved()


__all__ = ["Steps"]
