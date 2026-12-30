r"""首页信息：标题、作者与摘要的位置，以及正文里不该当成段落的作者栏。

作者栏的写法五花八门，这里只取人名；认不出来时宁可为空，也不把单位和邮箱当成作者。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Final

from texlate.latex.chars import ws_skip
from texlate.server.reading.brackets import match_brace, match_bracket
from texlate.server.reading.environments import read_arguments
from texlate.server.reading.inline import plain
from texlate.server.reading.outline import Env

if TYPE_CHECKING:
    from collections.abc import Iterator

    from texlate.server.reading.environments import Span
    from texlate.server.reading.paper import Paper

_COMMAND: Final = re.compile(
    r"\\(title|icmltitle|author|icmlauthor|IEEEauthorblockN|IEEEauthorblockA|date"
    r"|affiliation|affil|institute|address|email|correspondingauthor|keywords"
    r"|icmlaffiliation|icmlcorrespondingauthor|icmlkeywords|icmltitlerunning"
    r"|authornote|authornotemark|orcid|ccsdesc|acmConference|acmBooktitle|acmDOI"
    r"|acmISBN|acmPrice|setcopyright|copyrightyear|acmYear|received|markboth"
    r"|IEEEpubid|titlerunning|authorrunning|reportnumber|uselogo|abstract"
    r"|printAffiliationsAndNotice|renewcommand\s*\\shortauthors|shortauthors)"
    r"\*?(?![A-Za-z@])"
)
_ABSTRACT: Final = re.compile(r"\\begin\s*\{(abstract|IEEEabstract)\}")
#: 名字后面的脚标、注与联系方式。
_MARKS: Final = re.compile(
    r"\$[^$]*\$|\\text(?:superscript|subscript)\s*\{[^{}]*\}"
    r"|\\(?:thanks|Thanks|footnote|footnotemark|orcid\w*|email|authormark|inst|samethanks"
    r"|equalcontrib|IEEEauthorrefmark|corref|fnref|authornote\w*|orcidlink)(?![A-Za-z@])\*?"
    r"\s*(?:\[[^\]]*\])?\s*(?:\{(?:[^{}]|\{[^{}]*\})*\})?"
)
_SPLIT: Final = re.compile(
    r"\\(?:and|And|AND|quad|qquad|hspace\s*\{[^{}]*\})(?![A-Za-z@])|[,;&]|\s+and\s+"
)
#: 名字前面的说明，例如「Paper by」。
_BYLINE: Final = re.compile(
    r"^(?:(?:paper|work|written|presented)\s+)?by\s+", re.IGNORECASE
)
_LINE: Final = re.compile(r"\\\\(?:\[[^\]]*\])?|\\newline(?![A-Za-z@])")
#: 人名由二到五个词组成，首尾两词大写开头，中间允许 van、de 这类小写词。
_NAME: Final = re.compile(
    r"[^\W\d_a-z][\w.'’-]*(?:\s+[\w.'’-]+){0,3}\s+[^\W\d_a-z][\w.'’-]*"
)
_PLACES: Final = re.compile(
    r"\b(?:Universit\w*|Institut\w*|College|School|Academy|Laborator\w*|Labs?|Research"
    r"|Google|DeepMind|Microsoft|Meta|OpenAI|Amazon|Apple|Department|Dept|Cent(?:er|re)"
    r"|Inc|Ltd|Corp\w*|Group|Team|Hospital|USA|China|Equal|Author|Contribut\w*)\b",
    re.IGNORECASE,
)


@dataclass(slots=True)
class Front:
    """首页信息在源码里的位置。"""

    title: Span | None = None
    authors: list[str] = field(default_factory=list)
    #: 写在正文之外或写成命令的摘要；直接写在正文里的随正文读取。
    abstract: Env | None = None
    #: 正文里的标题、作者栏等，不作为段落显示。
    hidden: list[Span] = field(default_factory=list)
    #: 第一个章节或摘要的位置；在它之前只显示已经翻译的文字。
    end: int = 0


def read_front(paper: Paper) -> Front:
    """读取首页信息。"""
    source, outline = paper.source, paper.outline
    front = Front()
    names: dict[str, list[Span]] = {}
    first = outline.headings[0].at if outline.headings else source.end
    for name, start, span, end in _commands(source.view, first):
        names.setdefault(name, []).append(span)
        if start >= source.body:
            front.hidden.append((start, end))
        if name == "abstract" and paper.chunks_in(*span):
            front.abstract = Env(name, start, span[0], span[1], end)
    titles = names.get("title", []) + names.get("icmltitle", [])
    front.title = titles[-1] if titles else None
    front.authors = _authors(paper, names)
    opening = _ABSTRACT.search(source.view, 0, source.body)
    if front.abstract is None and opening:
        close = source.view.find(f"\\end{{{opening[1]}}}", opening.end())
        if close > 0:
            front.abstract = Env(
                "abstract", opening.start(), opening.end(), close, close
            )
    inside = next((e for e in outline.root.children if e.base == "abstract"), None)
    front.end = min(first, inside.start if inside else first)
    if front.end == source.end:  # 没有章节的短文
        front.end = source.body
    return front


def _commands(view: str, stop: int) -> Iterator[tuple[str, int, Span, int]]:
    """首页命令及其最后一个必选参数：（命令名，起点，参数区间，终点）。"""
    for match in _COMMAND.finditer(view, 0, stop):
        name = match[1].split("\\")[-1]
        pos = ws_skip(view, match.end())
        while view[pos : pos + 1] == "[" and (end := match_bracket(view, pos)):
            pos = ws_skip(view, end)
        end = match_brace(view, pos)
        if end is None:
            continue
        span = pos + 1, end - 1
        if name.startswith("icmla") or name in {"markboth", "acmConference"}:
            _, end = read_arguments(view, end, "mm" if name[0] == "a" else "m")
        yield name, match.start(), span, end


def _authors(paper: Paper, names: dict[str, list[Span]]) -> list[str]:
    view = paper.source.view
    blocks = names.get("IEEEauthorblockN") or names.get("icmlauthor")
    if not blocks:
        blocks = names.get("author", [])
    out: list[str] = []
    for start, end in blocks:
        whole = len(blocks) > 1 and not _SPLIT.search(view[start:end])
        found = (
            [_clean(paper, view[start:end])]
            if whole
            else _names(paper, view[start:end])
        )
        out += [name for name in found if name and name not in out]
    return out


def _names(paper: Paper, tex: str) -> list[str]:
    """一个作者栏里的全部人名；以脚标开头的行是单位，从那里起不再读。"""
    out: list[str] = []
    for line in _LINE.split(tex):
        stripped = re.sub(r"^(?:\s|\\[A-Za-z]+(?![A-Za-z{])|[{}])+", "", line)
        if out and re.match(r"\$\s*\^|\\textsuperscript", stripped):
            break
        for piece in _SPLIT.split(_MARKS.sub(" ", line)):
            name = _BYLINE.sub("", _clean(paper, piece))
            if _NAME.fullmatch(name) and not _PLACES.search(name):
                out.append(name)
    return out


def _clean(paper: Paper, tex: str) -> str:
    text = plain(paper.reader.read(_MARKS.sub(" ", tex)))
    return re.sub(r"[\s*†‡§¶∗]+", " ", text).strip(" ,.")
