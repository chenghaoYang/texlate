"""探索各处给读者看的句子：中文旁边不手打空格，引号只用“”，书名用《》。"""

from __future__ import annotations

import ast
import re
from pathlib import Path
from typing import TYPE_CHECKING

import pytest

import texlate.server
from texlate.server.explore.excerpt import tight

if TYPE_CHECKING:
    from collections.abc import Iterator

_SERVER = Path(texlate.server.__file__).parent
#: 写给助手看的提示词，不出现在界面上
_PROMPTS = {
    _SERVER / "explore" / name
    for name in (
        *("atlas_brief.py", "blockio.py", "brief.py", "extract.py", "plan.py"),
        *("editor/lineup.py", "editor/menu.py", "editor/prompt.py"),
    )
}
_MODULES = [
    *(p for p in _SERVER.glob("explore/**/*.py") if p not in _PROMPTS),
    _SERVER / "routers/explore.py",
    _SERVER / "local_agents.py",
    _SERVER / "agent_programs.py",
]
#: 汉字或中文标点的旁边有空格；``{`` 与 ``}`` 是填进去的内容
_TYPED = re.compile(
    r"[一-鿿] +[\w{《“（]|[\w}》”）] +[一-鿿]|[，。；：、！？（《「] | [，。；：、！？）》」]"
)
#: 用直角引号括住了什么；只是把标点列出来的不算
_CORNERED = re.compile(r"[「『][^「」『』]")
#: 挨着汉字的半角标点
_HALF = re.compile(r"[一-鿿][,:;]|[,:;]\s*[一-鿿]")
#: 匹配规则、要去掉的字符和日志，读者看不到
_UNSEEN = {"compile", "rstrip", "debug", "info", "warning", "error", "exception"}


def _called(node: ast.Call) -> str:
    return node.func.attr if isinstance(node.func, ast.Attribute) else ""


def _sentences(module: Path) -> Iterator[tuple[int, str]]:
    """模块里的字符串，说明文字、日志和正则除外；``f""`` 里填的内容写成 ``{}``。"""
    tree = ast.parse(module.read_text(encoding="utf-8"))
    skipped: set[ast.AST] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant):
            skipped.add(node.value)
        elif isinstance(node, ast.JoinedStr):
            skipped.update(node.values)
        elif isinstance(node, ast.Call) and _called(node) in _UNSEEN:
            skipped.update(x for arg in node.args for x in ast.walk(arg))
    for node in ast.walk(tree):
        if node in skipped:
            continue
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            yield node.lineno, node.value
        elif isinstance(node, ast.JoinedStr):
            parts = (
                x.value if isinstance(x, ast.Constant) else "{}" for x in node.values
            )
            yield node.lineno, "".join(map(str, parts))


@pytest.mark.parametrize("module", _MODULES, ids=lambda p: p.stem)
def test_sentences_leave_the_gaps_between_scripts_to_the_page(module: Path) -> None:
    typed = [found for found in _sentences(module) if _TYPED.search(found[1])]
    assert typed == []


@pytest.mark.parametrize("module", _MODULES, ids=lambda p: p.stem)
def test_sentences_quote_with_curly_marks(module: Path) -> None:
    """和界面别处一样；「」只在注释和提示词里用。"""
    found = [found for found in _sentences(module) if _CORNERED.search(found[1])]
    assert found == []


@pytest.mark.parametrize("module", sorted(_PROMPTS), ids=lambda p: p.stem)
def test_prompts_are_punctuated_the_way_answers_should_be(module: Path) -> None:
    """助手照着说明的样子写：说明里用半角逗号，回答里也就是半角。"""
    assert [each for each in _sentences(module) if _HALF.search(each[1])] == []


@pytest.mark.parametrize(("typed", "clean"), [
    ("看看 1.66 倍 这个数字", "看看1.66倍这个数字"),
    ("《TreeDraft》 正文 12 次提到它", "《TreeDraft》正文12次提到它"),
    ("只多花 14.5 ms，换来 “更快”。", "只多花14.5 ms，换来“更快”。"),
    ("Tree Drafts for Speculative Decoding", "Tree Drafts for Speculative Decoding"),
])  # fmt: skip
def test_only_the_spaces_beside_chinese_are_taken_out(typed: str, clean: str) -> None:
    assert tight(typed) == clean
