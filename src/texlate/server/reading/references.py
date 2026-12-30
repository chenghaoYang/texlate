r"""参考文献：每一条的引用键、序号、作者简称、年份与正文。

编译好的文献表与 PDF 末尾看到的一致，所以优先用它：先找正文与源码包里的，再找已发布
译本的源码包里由编译生成的。都没有时才按正文首次引用的先后读 ``.bib``。
"""

from __future__ import annotations

import re
import zipfile
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import TYPE_CHECKING, Any, Final

from texlate.core.archive import read_stream_bounded
from texlate.core.encoding import decode_tex
from texlate.latex.chars import ws_skip_arg
from texlate.latex.inputs import read_input_blob
from texlate.server.reader.bibexport import parse_bib
from texlate.server.reading.brackets import match_brace, match_bracket
from texlate.server.reading.inline import InlineReader, plain
from texlate.server.reading.macros import read_macros

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator, Mapping

    from texlate.server.reading.paper import Paper
    from texlate.server.reading.source import PaperSource

type Reference = dict[str, Any]

#: 文献表的字节上限；上百条文献也不过几十 KB。
_MAX_BYTES: Final = 8 << 20
#: 两位作者时两个名字都写，再多就写「等」。
_BOTH: Final = 2
#: 各种文献样式自带的命令。
_STYLES: Final = read_macros(
    r"""
    \newcommand{\newblock}{ }
    \newcommand{\natexlab}[1]{#1}
    \newcommand{\urlprefix}{}
    \newcommand{\doi}[1]{\href{https://doi.org/#1}{doi:#1}}
    \newcommand{\enquote}[1]{“#1”}
    \newcommand{\bibinfo}[2]{#2}
    \newcommand{\bibfield}[2]{#2}
    \newcommand{\bibnamefont}[1]{#1}
    \newcommand{\bibfnamefont}[1]{#1}
    \newcommand{\citenamefont}[1]{#1}
    \newcommand{\bibnamedelima}{ }
    \newcommand{\bibnamedelimb}{ }
    \newcommand{\bibnamedelimi}{ }
    \newcommand{\bibinitperiod}{.}
    \newcommand{\bibrangedash}{–}
    \newcommand{\BibitemOpen}{}
    \newcommand{\BibitemShut}[1]{}
    \newcommand{\Eprint}[2]{\href{#1}{#2}}
    \newcommand{\showarticletitle}[1]{#1}
    \newcommand{\showURL}[1]{#1}
    \newcommand{\shownote}[1]{#1}
    \newcommand{\showeprint}[2][]{arXiv:#2}
    \newcommand{\showISBNx}[1]{}
    \newcommand{\showISBNxiii}[1]{}
    \newcommand{\showISSN}[1]{}
    \newcommand{\showLCCN}[1]{}
    \newcommand{\showCODEN}[1]{}
    \newcommand{\BIBentryALTinterwordspacing}{}
    \newcommand{\BIBentrySTDinterwordspacing}{}
    \newcommand{\BIBforeignlanguage}[2]{#2}
    """
)

_ITEM: Final = re.compile(r"\\bibitem(?![A-Za-z@])")
_LIST_END: Final = re.compile(r"\\end\s*\{thebibliography\}")
#: ACM 样式把网址先存进一个命令，再在下一行显示。
_STORED_URL: Final = re.compile(
    r"\\urldef\s*\\([A-Za-z]+)\s*(?:%\s*)?\\url\s*\{([^{}]*)\}"
)
#: natbib 标签「Radford et al.(2018)Radford, …」，或「Radford et al., 2018」。
_NAME_YEAR: Final = re.compile(
    r"(.*?)\s*[(,]\s*((?:19|20)\d\d[a-z]{0,2}|n\.d\.[a-z]?)(?![\w.])"
)
_ET_AL: Final = re.compile(r"(?:,| and)?\s*et al\.?$")

_ENTRY: Final = re.compile(
    r"\\entry\s*\{([^{}]*)\}\s*\{[^{}]*\}(.*?)\\endentry", re.DOTALL
)
_ENTRY_FIELD: Final = re.compile(r"\\field\s*\{(\w+)\}\s*(?=\{)")
_ENTRY_VERBATIM: Final = re.compile(r"\\verb\{(\w+)\}\s*\\verb (\S+)\s*\\endverb")
_ENTRY_NAMES: Final = re.compile(r"\\name\s*\{author\}\{\d+\}\{[^{}]*\}\s*(?=\{)")
_NAME_PART: Final = re.compile(r"\b(family|given)=\s*(?=\{)")
_MORE_NAMES: Final = re.compile(r"\\true\{more(?:label)?names\}")

_BIB_FIELD: Final = re.compile(r"([A-Za-z][\w-]*)\s*=\s*")
_BIB_WORD: Final = re.compile(r"[^\s,{}#\"]+")
_CITED: Final = re.compile(
    r"\\[A-Za-z]*cite[A-Za-z]*\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^{}]*)\}"
)


@dataclass(slots=True)
class _Work:
    """拆成字段的一条文献，来自 biblatex 或 ``.bib``。"""

    key: str
    #: （名，姓）；只有一个词的机构名放在姓里。
    authors: list[tuple[str, str]] = field(default_factory=list)
    others: bool = False
    fields: dict[str, str] = field(default_factory=dict)


def read_references(paper: Paper, archive: Path | None) -> list[Reference]:
    """按列表顺序读出全部参考文献；``archive`` 是已发布译本的源码包。

    每条写作 ``{"key", "number", "name", "year", "text"}``；作者简称分中英文，
    文献样式没有给出时为空。
    """
    source = paper.source
    reader = InlineReader({**paper.macros, **_STYLES})
    printed = _printed(source, archive)
    if printed is None:
        found = _cited_works(source, reader)
    elif _ITEM.search(printed):
        found = _items(printed, reader)
    else:
        found = (_compose(work, reader) for work in _entries(printed))
    out: dict[str, Reference] = {}
    for key, name, year, text in found:
        if key and key not in out:
            out[key] = {
                "key": key,
                "number": len(out) + 1,
                "name": {
                    "en": _ET_AL.sub(" et al.", name),
                    "zh": _ET_AL.sub(" 等", name).replace(" and ", " 与 "),
                },
                "year": year,
                "text": text,
            }
    return list(out.values())


#: natbib 的载入与改动引文样式的命令；第一组是选项或样式名。
_NATBIB: Final = re.compile(
    r"\\(?:usepackage|RequirePackage)\s*(?:\[([^\]]*)\])?\s*\{[^{}]*\bnatbib\b[^{}]*\}"
)
_NATBIB_OPTIONS: Final = re.compile(
    r"\\PassOptionsToPackage\s*\{([^{}]*)\}\s*\{natbib\}"
)
_NATBIB_STYLE: Final = re.compile(
    r"\\(?:set)?citestyle\s*\{([^{}]*)\}"
    r"|\\bibpunct\s*(?:\[[^\]]*\])?\s*(?:\{[^{}]*\}\s*){3}\{([ans])\}"
)
_NUMERIC: Final = re.compile(r"\b(?:numbers|super|nature|plain|n|s)\b")
_AUTHOR_YEAR: Final = re.compile(r"\b(?:authoryear|a)\b")


def cites_in_text(source: PaperSource) -> bool:
    r"""不带说明的 ``\cite`` 是否排成行文里的「某某 (2020)」：natbib 的作者年份模式如此。

    只有第一次载入 natbib 的选项起作用，后来的 ``\setcitestyle`` 一类可以再改。
    """
    text = f"{source.packages}\n{source.view[: source.body]}"
    loaded = _NATBIB.search(text)
    if loaded is None:
        return False
    options = " ".join([*_NATBIB_OPTIONS.findall(text), loaded[1] or ""])
    numeric = bool(_NUMERIC.search(options))
    for match in _NATBIB_STYLE.finditer(text):
        style = match[1] or match[2] or ""
        if _NUMERIC.search(style):
            numeric = True
        elif _AUTHOR_YEAR.search(style):
            numeric = False
    return not numeric


type _Found = tuple[str, str, str, list[Any]]


def _printed(source: PaperSource, archive: Path | None) -> str | None:
    """编译好的文献表。"""
    first = _ITEM.search(source.view, source.body)
    if first:
        return source.shown[first.start() : source.end]
    stem = Path(source.main).stem
    folder = (source.root / source.main).parent
    local = sorted(folder.glob("*.bbl"), key=lambda path: (path.stem != stem, path))
    for path in local:
        text = decode_tex(read_input_blob(str(path)))
        if _is_list(text):
            return text
    return _archived(archive, stem) if archive else None


def _is_list(text: str) -> bool:
    return bool(_ITEM.search(text) or _ENTRY.search(text))


def _archived(archive: Path, stem: str) -> str | None:
    """译本源码包里的 ``.bbl``，与主文件同名的优先。"""
    try:
        with zipfile.ZipFile(archive) as bundle:
            names = [name for name in bundle.namelist() if name.endswith(".bbl")]
            names.sort(key=lambda name: (PurePosixPath(name).stem != stem, name))
            for name in names:
                with bundle.open(name) as member:
                    blob = read_stream_bounded(member, _MAX_BYTES)
                text = decode_tex(blob) if blob else ""
                if _is_list(text):
                    return text
    except (OSError, zipfile.BadZipFile):
        return None
    return None


# ------------------------------------------------------------ \bibitem


def _items(tex: str, reader: InlineReader) -> Iterator[_Found]:
    end = _LIST_END.search(tex)
    tex = tex[: end.start()] if end else tex
    starts = [match.span() for match in _ITEM.finditer(tex)]
    stops = [*(start for start, _ in starts[1:]), len(tex)]
    for (_, start), stop in zip(starts, stops, strict=True):
        label, pos = "", ws_skip_arg(tex, start)
        if tex[pos : pos + 1] == "[" and (close := match_bracket(tex, pos)):
            label, pos = tex[pos + 1 : close - 1], ws_skip_arg(tex, close)
        close = match_brace(tex, pos)
        if close is None or close > stop:
            continue
        name, year = _name_year(label, reader)
        body = tex[close:stop]
        for match in _STORED_URL.finditer(body):
            shown = rf"\url{{{match[2]}}}"
            body = body.replace(match[0], "").replace(f"\\{match[1]}", shown)
        yield tex[pos + 1 : close - 1].strip(), name, year, reader.read(body)


def _name_year(label: str, reader: InlineReader) -> tuple[str, str]:
    """标签里的作者简称与年份；编号或缩写式的标签两者都没有。"""
    text = plain(reader.read(label.replace("()", "(n.d.)")))
    match = _NAME_YEAR.match(text)
    return (match[1], match[2]) if match else ("", "")


# ------------------------------------------------------------ biblatex


def _entries(tex: str) -> Iterator[_Work]:
    for match in _ENTRY.finditer(tex):
        body = match[2]
        work = _Work(match[1].strip(), others=bool(_MORE_NAMES.search(body)))
        for name, value in _grouped(_ENTRY_FIELD, body):
            work.fields.setdefault(name, value)
        work.fields |= dict(_ENTRY_VERBATIM.findall(body))
        for names in _ENTRY_NAMES.finditer(body):
            group = body[names.end() : match_brace(body, names.end())]
            for name, value in _grouped(_NAME_PART, group):
                if name == "family":
                    work.authors.append(("", value))
                elif work.authors:
                    work.authors[-1] = value, work.authors[-1][1]
        yield work


def _grouped(pattern: re.Pattern[str], text: str) -> Iterator[tuple[str, str]]:
    """``pattern`` 找到的名字与紧跟其后的花括号内容。"""
    for match in pattern.finditer(text):
        end = match_brace(text, match.end())
        if end:
            yield match[1], text[match.end() + 1 : end - 1]


# ------------------------------------------------------------ .bib


def _cited_works(source: PaperSource, reader: InlineReader) -> Iterator[_Found]:
    """正文引用过的 ``.bib`` 条目，按首次引用的先后。"""
    entries: dict[str, tuple[str, str]] = {}
    strings: dict[str, str] = {}
    folder = (source.root / source.main).parent
    for path in sorted(folder.rglob("*.bib")):
        found, named = parse_bib(decode_tex(read_input_blob(str(path))))
        entries = found | entries
        strings |= named
    values = {name: _string_value(raw) for name, raw in strings.items()}
    for group in _CITED.findall(source.view[source.body : source.end]):
        for key in map(str.strip, group.split(",")):
            if key in entries:
                yield _compose(_bib_work(key, entries[key][1], values), reader)


def _string_value(raw: str) -> str:
    return next((value for _, value in _bib_fields(f"{raw[:-1]},", {})), "")


def _bib_work(key: str, raw: str, strings: Mapping[str, str]) -> _Work:
    fields: dict[str, str] = {}
    for name, value in _bib_fields(raw[:-1], strings):
        fields.setdefault(name, value)
    work = _Work(key, fields=fields)
    for person in re.split(r"\s+and\s+", fields.get("author", "").strip()):
        if person == "others":
            work.others = True
        elif person:
            family, comma, given = person.partition(",")
            if not comma and not person.startswith("{"):
                given, _, family = person.rpartition(" ")
            work.authors.append((given.strip(), family.strip()))
    return work


def _bib_fields(raw: str, strings: Mapping[str, str]) -> Iterator[tuple[str, str]]:
    """逐个读出 ``名字 = 值``；用 ``#`` 拼接的几段接在一起。"""
    pos = 0
    while match := _BIB_FIELD.search(raw, pos):
        pos, value = match.end(), ""
        while pos < len(raw):
            piece, pos = _bib_value(raw, pos, strings)
            value += piece
            joined = re.compile(r"\s*#\s*").match(raw, pos)
            if joined is None:
                break
            pos = joined.end()
        yield match[1].lower(), re.sub(r"\s+", " ", value).strip()


def _bib_value(raw: str, pos: int, strings: Mapping[str, str]) -> tuple[str, int]:
    if raw[pos] == "{" and (end := match_brace(raw, pos)):
        return raw[pos + 1 : end - 1], end
    if raw[pos] == '"':
        end = pos + 1
        while end < len(raw) and raw[end] != '"':
            end = (match_brace(raw, end) if raw[end] == "{" else None) or end + 1
        return raw[pos + 1 : end], end + 1
    word = _BIB_WORD.match(raw, pos)
    if word is None:
        return "", pos + 1
    return strings.get(word[0].lower(), word[0]), word.end()


# ------------------------------------------------------------ 按字段排出一条


def _compose(work: _Work, reader: InlineReader) -> _Found:
    """作者、题名、出处与年份依次写出，题名带上能打开原文的链接。"""
    get = work.fields.get
    people = [f"{given} {family}".strip() for given, family in work.authors]
    if work.others:
        people.append("et al.")
    title = get("title", "")
    if link := _address(work.fields):
        title = rf"\href{{{link}}}{{{title}}}"
    venue = get("journaltitle") or get("journal") or get("booktitle")
    venue = venue or get("howpublished") or get("publisher") or ""
    year = get("year") or get("date", "")[:4]
    issue = ", ".join(filter(None, (rf"\emph{{{venue}}}" if venue else "", year)))
    sentences = (", ".join(people).removesuffix("."), title, issue)
    text = reader.read(" ".join(f"{part}." for part in sentences if part))
    families = [plain(reader.read(family)) for _, family in work.authors]
    return work.key, _short_name(families, others=work.others), year, text


def _address(fields: Mapping[str, str]) -> str:
    """能打开这篇文献的网址。"""
    if doi := fields.get("doi"):
        return f"https://doi.org/{doi.removeprefix('https://doi.org/')}"
    eprint = fields.get("eprint", "")
    if re.fullmatch(r"\d{4}\.\d{4,5}(?:v\d+)?", eprint):
        return f"https://arxiv.org/abs/{eprint}"
    return fields.get("url", "")


def _short_name(families: Iterable[str], *, others: bool) -> str:
    names = [name for name in families if name]
    if not names:
        return ""
    if len(names) > _BOTH or others:
        return f"{names[0]} et al."
    return " and ".join(names)
