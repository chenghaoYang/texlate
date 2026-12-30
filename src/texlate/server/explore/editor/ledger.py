"""助手写的一句话里，每个数从哪来：写在它引的原文里，印在那一页上，还是程序数出来的。

论文里到处是数，随便改错一个也常能在别的页上碰见，所以只看引文那一页。没有配出处的一句，
读者没有地方可点，里面的结果要写在这一则引过的某句原文里。
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Final

from texlate.server.evidence import squash
from texlate.server.explore.numerals import (
    claimed,
    numerals,
    on_page,
    printed,
    rounded,
    stated,
    telling,
)
from texlate.server.explore.stories.sentences import lang_of, sentences
from texlate.server.paper_insight import plain

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Sequence

    from texlate.server.explore.numerals import Numeral
    from texlate.server.schemas.blocks import Cite

#: 不是论文数据的数：图表与章节的编号、年月
_LABELS: Final = re.compile(
    r"(?:图|表|式|附录|第|Figure|Fig\.|Table|Section|Sec\.|Appendix|Eq\.)\s?[A-Z]?\.?\d+"
    r"(?:\.\d+)*|\d+(?:\.\d+)+\s?节|(?:19|20)\d\d\s?年(?:\s?\d{1,2}\s?月)?(?:\s?\d{1,2}\s?日)?"
    r"|(?<!\d)\d{1,2}\s?月(?:\s?\d{1,2}\s?日)?"
)
#: 和界面认公式的办法一样：美元符号内侧不留空格，「$5 和 $6」是价钱
_FORMULA: Final = re.compile(r"\$(?!\s)(?:\\.|[^$\\])+?(?<!\s)\$(?!\d)")
#: 自己说明了是算出来的那半句，读者不会当成论文写的
_COMPUTED: Final = re.compile(
    r"[^。；;]*(?:推算|估算|换算|折算|estimated|extrapolated)[^。；;]*", re.IGNORECASE
)
#: 提到一篇论文的题目：中文用书名号，英文用引号
_TITLED: Final = re.compile(r"《([^》]+)》|“([^”]+)”")
#: 一位的百分数和倍数也是结果；100% 只是“全部”
_RATIOS: Final = {"percent", "times"}
_WHOLE: Final = 100.0


class Ledger:
    """一则的账；``quoted`` 是这一则引过的全部原文，``dropped`` 是查不到去掉了几处。"""

    def __init__(
        self,
        around: Callable[[Cite], str],
        facts: Iterable[str],
        titles: Iterable[str] = (),
    ) -> None:
        """``around`` 给出引文那一页的文字；``facts`` 是程序数的，里面的数不用出处。

        ``titles`` 是这几篇论文的题目和称呼，它们里面的数不是助手说的，不查。
        """
        self.quoted: Sequence[Cite] = ()
        self.dropped = 0
        self._around = around
        self._titles = [squash(title) for title in titles]
        self._facts = [each for fact in facts for each in numerals(fact)]

    def holds(
        self,
        text: str,
        cites: Sequence[Cite] = (),
        *,
        chart: bool = False,
        own: bool = False,
    ) -> bool:
        """一句话里的数是不是都查得到；公式里的只看写得很细的。

        ``cites`` 是这句自己的出处，没有时看整则引过的。``chart`` 表示写在图表上，说明了
        是推算的不查；``own`` 表示是助手自己的推断或建议，没有出处的只查里面的结果。
        """
        words = _LABELS.sub(" ", _TITLED.sub(self._untitled, plain(text)))
        if chart:
            words = _COMPUTED.sub(" ", words)
        formulas = telling(" ".join(_FORMULA.findall(words)))
        claims = [*claimed(_FORMULA.sub(" ", words)), *formulas]
        if own and not cites:
            claims = [claim for claim in claims if _is_result(claim)]
        return all(self._known(claim, cites) for claim in claims)

    def proven(
        self,
        text: str,
        cites: Sequence[Cite] = (),
        *,
        chart: bool = False,
        own: bool = False,
    ) -> str:
        """去掉写着查不到的数的句子；几个参数同 ``holds``。"""
        said = sentences(text)
        kept = [x for x in said if self.holds(x, cites, chart=chart, own=own)]
        if len(kept) == len(said):
            return text
        self.dropped += len(said) - len(kept)
        return ("" if lang_of(text) == "zh" else " ").join(kept)

    def _untitled(self, name: re.Match[str]) -> str:
        """去掉一篇论文的题目，可以只写了开头一截；对不上题目的留下来照查。"""
        said = squash(name[1] or name[2])
        known = any(title.startswith(said) for title in self._titles)
        return " " if known else name[0]

    def _known(self, claim: Numeral, cites: Sequence[Cite]) -> bool:
        beside = cites or self.quoted
        quoted = [each for cite in beside for each in numerals(cite.quote)]
        if stated([claim], [*quoted, *self._facts]) or rounded(claim, quoted):
            return True
        pages = (on_page(self._around(cite)) for cite in beside)
        if _is_result(claim):
            return bool(cites) and any(printed(claim, page) for page in pages)
        return any(stated([claim], page) for page in pages)


def _is_result(claim: Numeral) -> bool:
    """像是一个结果，不是“32 帧”“6 个基准”这样的条件。"""
    ratio = claim.kind in _RATIOS and claim.value != _WHOLE
    return claim.telling or ratio


__all__ = ["Ledger"]
