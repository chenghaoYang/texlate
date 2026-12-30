"""「一个数字」的配图：只和同一张表、同一个单位、同一个量的数放在一起，每个数都指得回那一行。

表格照 ACL、NeurIPS、IEEE 双栏论文常见的排法编；配错一次比少配十次更糟，所以反例比正例多。
"""

from __future__ import annotations

import shutil
import time
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace
from typing import TYPE_CHECKING

import pytest
from plot_kit import (
    CLAIM,
    NAME,
    PAGE,
    drawn,
    plot,
    printed,
    story,
    table,
    tables_of,
    told,
    two_columns,
)
from story_kit import block_of, desk_of, text_of

from texlate.server.evidence import Pages, read_pages
from texlate.server.explore.edition import file, repage
from texlate.server.explore.numerals import numerals, stated
from texlate.server.explore.originals import Originals
from texlate.server.explore.stories import levels
from texlate.server.explore.stories.labels import readable_name
from texlate.server.explore.stories.measures import better, called
from texlate.server.explore.stories.plot import charted, plotted
from texlate.server.explore.stories.sheets import main_number
from texlate.server.explore.tables import Entry, Table
from texlate.server.schemas.blocks import BarsBlock, ProseBlock, Stat, iter_cites
from texlate.server.schemas.explore import TodayState

if TYPE_CHECKING:
    from texlate.server.explore.stories.desk import Draft

HEAD = r"Method & Acc. (\%) & Latency (ms)\\"
BODY = r"Alpha & 61.2 & 412\\ Beta & 70.4 & 388\\ TreeDraft (Ours) & 81.2 & 95\\"
PRINTED = """Table 1: Results.
 Method              Acc. (%)    Latency (ms)
 Alpha               61.2        412
 Beta                70.4        388
 TreeDraft (Ours)    81.2        95
"""
QUOTE = "TreeDraft (Ours) 81.2 95"


def shown(draft: Draft | None) -> list[tuple[str, str]]:
    assert draft is not None
    return [(value.label, value.shown) for value in draft.values]


def charts(draft: Draft | None) -> list[BarsBlock]:
    assert draft is not None
    return [block for block in draft.blocks if isinstance(block, BarsBlock)]


def bars(block: BarsBlock) -> list[tuple[str, float]]:
    return [(bar.label, bar.value) for bar in block.items]


# ---------- 画得出来的 ----------


def test_the_headline_number_stands_beside_its_rivals_from_the_same_column(
    tmp_path: Path,
) -> None:
    source = table(
        "lcc",
        r"Method & Acc.\ (\%)$\uparrow$ & Latency (ms)$\downarrow$\\",
        r"""Alpha~\citep{alpha} & 61.2$_{\pm 0.3}$ & 412\\
        Beta \cite{beta}$^\dagger$ & $50.4^{*}$ & 388\\
        Gamma$^\ddagger$ & \underline{79.5}$^{a}$ & 1,204\\
        \rowcolor{gray!20} \textbf{TreeDraft (Ours)} & \textbf{81.2} & \textbf{95}\\""",
    )
    page = """Table 1: Results.
 Method                Acc. (%)↑    Latency (ms)↓
 Alpha (Li et al., 2023)   61.2±0.3     412
 Beta [3]†             50.4*        388
 Gamma‡                79.5a        1,204
 TreeDraft (Ours)      81.2         95
"""
    claim = "准确率达到 81.2%，时延从 412 ms 降到 95 ms。"
    draft = plot(tmp_path, source, page, claim, QUOTE)
    assert shown(draft) == [
        ("Alpha", "61.2%"),
        ("Beta", "50.4%"),
        ("Gamma", "79.5%"),
        (NAME, "81.2%"),
    ]
    assert draft is not None
    assert [value.lead for value in draft.values] == [False, False, False, True]
    # 每一级都带着自己那一行，点开就是印着它的那一页。
    cites = [value.cite for value in draft.values]
    assert all(cite.found and cite.numbers and cite.page == PAGE for cite in cites)
    assert {cite.paper for cite in cites} == {"task:a"}
    assert cites[2].quote == "Gamma‡  79.5a  1,204"
    assert "Alpha是61.2%[1]，Beta是50.4%[2]，Gamma是79.5%[3]，都出自表1。" in (
        text_of(draft)
    )
    # 论点还说到时延的两个数，另画一张，越低越好。
    (latency,) = charts(draft)
    assert (latency.title, latency.unit, latency.better) == ("时延", "ms", "lower")
    assert bars(latency)[1:] == [("Beta", 388), ("Gamma", 1204), (NAME, 95)]
    assert "表1" in latency.note
    # 保留意见还在最后。
    assert "只测了一个模型" in str(draft.blocks[-1])


GAINS = table(
    "rcccc",
    r"""& \multicolumn{2}{c}{Cost gain} & \multicolumn{2}{c}{Latency gain}\\
    \cmidrule(lr){2-3}\cmidrule(lr){4-5}
    Rows & Online & Offline & Online & Offline\\""",
    r"""10,000 & 2$\times$ & 9$\times$ & 1.1$\times$ & 1.6$\times$\\
    100,000 & 2.5$\times$ & 81$\times$ & 2$\times$ & 30$\times$\\
    1,000,000 & 2.5$\times$ & 422$\times$ & 4$\times$ & 170$\times$\\
    10,000,000 & 2.5$\times$ & 728$\times$ & 5$\times$ & 320$\times$\\""",
)
GAINS_PAGE = """Table 1: Results.
                 Cost gain            Latency gain
 Rows          Online   Offline     Online   Offline
 10,000        2×       9×          1.1×     1.6×
 100,000       2.5×     81×         2×       30×
 1,000,000     2.5×     422×        4×       170×
 10,000,000    2.5×     728×        5×       320×
"""


def test_two_header_rows_tell_the_condition_apart_from_the_quantity(
    tmp_path: Path,
) -> None:
    claim = "离线时成本/时延增益从 1 万行的 9×/1.6× 升至 1000 万行的 728×/320×。"
    quote = "10,000,000 2.5× 728× 5× 320×"
    draft = plot(tmp_path, GAINS, GAINS_PAGE, claim, quote)
    assert shown(draft) == [
        ("1万行", "9×"),
        ("10万行", "81×"),
        ("100万行", "422×"),
        ("1000万行", "728×"),
    ]
    assert draft is not None
    # 同一个表头下的另一列是换了条件的同一个量，每个数都印在台阶那一行上。
    assert draft.beside is not None
    assert (draft.beside.label, draft.beside.shown) == ("Online", "2.5×")
    assert draft.beside.values == [2, 2.5, 2.5, 2.5]
    # 标题下面说过两头，正文只补中间两个。
    said = text_of(draft)
    assert "10万行时是81×[1]，100万行时是422×[2]，都出自表1。" in said
    assert "换成Online，1000万行时是2.5×[3]。" in said
    (latency,) = charts(draft)
    assert (latency.title, latency.unit) == ("时延增益", "×")
    assert [value for _, value in bars(latency)] == [1.6, 30, 170, 320]


@pytest.mark.parametrize(
    ("head", "cells", "caption"),
    [
        (r"Acc. (\%)", ("61.2", "70.4", "81.2"), "Results."),
        ("Acc.", (r"61.2\%", r"70.4\%", r"81.2\%"), "Results."),
        ("Test", ("61.2", "70.4", "81.2"), r"Accuracy (\%) on the test split."),
        ("Test", ("61.2", "70.4", "81.2"), "Accuracy in percent, three seeds."),
    ],
    ids=["header", "cell", "caption", "caption in words"],
)
def test_the_unit_may_stand_in_the_header_the_cell_or_the_caption(
    tmp_path: Path, head: str, cells: tuple[str, ...], caption: str
) -> None:
    names = ("Alpha", "Beta", "TreeDraft")
    body = " ".join(
        rf"{name} & {cell} & {cost}\\"
        for name, cell, cost in zip(names, cells, (11, 12, 9.5), strict=True)
    )
    source = table("lcc", rf"Method & {head} & Cost\\", body, caption)
    page = "Table 1\n" + "\n".join(
        f"  {name}    {cell.replace(chr(92), '')}    {cost}"
        for name, cell, cost in zip(names, cells, (11, 12, 9.5), strict=True)
    )
    claim = "准确率达到 81.2%，成本为 9.5。"
    draft = plot(tmp_path, source, page, claim, "TreeDraft 81.2 9.5")
    assert shown(draft) == [("Alpha", "61.2%"), ("Beta", "70.4%"), (NAME, "81.2%")]


@pytest.mark.parametrize("blank", ["--", "", "N/A", "OOM", r"$-$"])
def test_methods_without_the_number_are_left_out(tmp_path: Path, blank: str) -> None:
    source = table("lcc", HEAD, rf"Gamma & {blank} & 510\\ {BODY}")
    page = PRINTED + f" Gamma    {blank.strip('$')}    510\n"
    draft = plot(tmp_path, source, page, CLAIM, QUOTE)
    assert [label for label, _ in shown(draft)] == ["Alpha", "Beta", NAME]


def test_a_second_chart_admits_whom_it_does_not_show(tmp_path: Path) -> None:
    source = table("lcc", HEAD, rf"Gamma & -- & 60\\ {BODY}")
    claim = "准确率达到 81.2%，时延从 412 ms 降到 95 ms。"
    draft = plot(tmp_path, source, PRINTED, claim, QUOTE)
    (latency,) = charts(draft)
    assert "Gamma" not in dict(bars(latency))
    assert "只画了上面那几个，表1里还有1个。" in latency.note


def test_methods_may_run_across_the_table(tmp_path: Path) -> None:
    source = table(
        "lcccc",
        r"Metric & Alpha & Beta & Gamma & \textbf{Ours}\\",
        r"""Accuracy (\%) & 61.2 & 70.4 & 66.0 & \textbf{81.2}\\
        Latency (ms) & 412 & 388 & 1204 & 95\\""",
    )
    page = """  Metric    Alpha    Beta    Gamma    Ours
  Accuracy (%)    61.2    70.4    66.0    81.2
  Latency (ms)    412     388     1204    95
"""
    draft = plot(tmp_path, source, page, CLAIM, "Accuracy (%) 61.2 70.4 66.0 81.2")
    assert [label for label, _ in shown(draft)] == ["Alpha", "Beta", "Gamma", NAME]
    assert draft is not None
    assert len({value.cite.quote for value in draft.values}) == 1
    # 几个数都印在同一行，角标只写一次。
    assert "Alpha是61.2%，Beta是70.4%，Gamma是66.0%[1]，都出自表1。" in text_of(draft)


def test_merged_cells_are_expected_only_where_they_are_printed(tmp_path: Path) -> None:
    source = table(
        "llcc",
        r"Family & Method & Batch & Acc. (\%)\\",
        r"""\multicolumn{4}{l}{\textit{Trained on 512 images}}\\
        \multirow{4}{*}{Draft} & Alpha & \multirow{4}{*}{128} & 61.2\\
        & Beta & & 70.4\\ & Gamma & & 66.0\\ & Ours & & 81.2\\""",
    )
    page = """Table 1
  Family    Method    Batch    Acc. (%)
            Alpha              61.2
            Beta               70.4
  Draft     Gamma     128      66.0
            Ours               81.2
"""
    claim = "准确率达到 81.2%，基线只有 61.2%。"
    draft = plot(tmp_path, source, page, claim, "from 61.2 to 81.2")
    assert [label for label, _ in shown(draft)] == ["Alpha", "Beta", "Gamma", NAME]


def test_close_values_and_long_names_become_bars_in_the_text(tmp_path: Path) -> None:
    close = table(
        "lcc",
        r"Method & Dev & Test\\",
        r"Alpha & 80.9 & 80.2\\ Beta & 79.7 & 79.9\\ TreeDraft & 82.0 & 81.2\\",
        r"Accuracy (\%).",
    )
    page = "  Alpha  80.9  80.2\n  Beta  79.7  79.9\n  TreeDraft  82.0  81.2"
    claim = "准确率在测试集上达到 81.2%，开发集上是 82.0%。"
    draft = plot(tmp_path / "close", close, page, claim, "TreeDraft 82.0 81.2")
    assert shown(draft) == []
    (chart,) = charts(draft)
    assert bars(chart) == [("Alpha", 80.2), ("Beta", 79.9), (NAME, 81.2)]
    assert chart.note == "数取自表1的“Test”。"
    assert all(bar.cite and bar.cite.numbers for bar in chart.items)

    name = "Hierarchical Speculative Decoding with Rejection"
    long = table("lcc", HEAD, BODY.replace("Alpha", name))
    draft = plot(tmp_path / "long", long, PRINTED.replace("Alpha", name), CLAIM, QUOTE)
    assert shown(draft) == []
    assert bars(charts(draft)[0])[0] == (name, 61.2)


SPEED = Stat(value="95.5", unit="ms", label="端到端时延", note="准确率 81.2%")


def _timed(folder: Path, head: str, times: tuple[str, ...]) -> Draft | None:
    names = ("Alpha", "Beta", "Gamma", NAME)
    scores = (61.2, 70.4, 66.0, 81.2)
    rows = [*zip(names, times, scores, strict=True)]
    body = " ".join(rf"{name} & {time} & {score}\\" for name, time, score in rows)
    page = "\n".join(f"  {name}   {time}   {score}" for name, time, score in rows)
    source = table("lcc", rf"Method & {head} & Acc. (\%)\\", body)
    return plot(folder, source, page, SPEED, f"{NAME} {times[-1]} 81.2")


def test_a_quantity_that_should_be_low_is_drawn_to_scale_all_the_same(
    tmp_path: Path,
) -> None:
    draft = _timed(tmp_path / "head", "Latency (ms)", ("412", "388", "1,204", "95.5"))
    assert shown(draft)[2:] == [("Gamma", "1,204 ms"), (NAME, "95.5 ms")]
    draft = _timed(tmp_path / "near", "Latency (ms)", ("99.5", "98.2", "97", "95.5"))
    (chart,) = charts(draft)
    assert (chart.title, chart.unit, chart.better) == ("端到端时延", "ms", "lower")


@pytest.mark.parametrize(
    ("head", "times"),
    [
        ("Latency", ("1.2 s", "412 ms", "388 ms", "95.5 ms")),
        ("Latency (s)", ("412", "388", "1,204", "95.5")),
        (r"Cost (\$)", ("412", "388", "1,204", "95.5")),
        ("Latency (ms)", ("412*2", "388", "1,204", "95.5")),
    ],
    ids=["seconds among milliseconds", "seconds", "dollars", "a product"],
)
def test_a_column_in_another_unit_is_not_drawn(
    tmp_path: Path, head: str, times: tuple[str, ...]
) -> None:
    assert _timed(tmp_path, head, times) is None


def _many(
    tmp_path: Path, head: str, values: list[float], claim: str | Stat
) -> Draft | None:
    names = [f"Method{chr(65 + n)}" for n in range(len(values) - 1)] + [NAME]
    rows = [*zip(names, values, range(200, 200 + len(values)), strict=True)]
    body = " ".join(rf"{name} & {value} & {size}\\" for name, value, size in rows)
    page = "\n".join(f"  {name}   {value}   {size}" for name, value, size in rows)
    source = table("lcc", rf"Method & {head} & Params (M)\\", body)
    name, value, size = rows[-1]
    return plot(tmp_path, source, page, claim, f"{name} {value} {size}")


def test_the_best_of_many_are_drawn_and_the_rest_are_counted(tmp_path: Path) -> None:
    accuracy = [61.2, 50.4, 70.1, 44.0, 62.3, 40.2, 55.5, 81.2]
    claim = "准确率达到 81.2%，参数量为 207M。"
    draft = _many(tmp_path / "high", r"Acc. (\%)", accuracy, claim)
    assert [value for _, value in shown(draft)] == [
        *("61.2%", "50.4%", "70.1%", "62.3%", "55.5%", "81.2%"),
    ]
    assert draft is not None
    assert "表1里有这个数的一共8个，这里画的是最高的6个。" in text_of(draft)
    # 越低越好的，留下最低的几个；标题说的那个不在其中也要画，并说明白。
    error = [21.2, 20.4, 30.1, 34.0, 22.3, 20.2, 25.5, 39.5]
    claim = "字错误率降到 39.5%，参数量为 207M。"
    draft = _many(tmp_path / "low", r"WER (\%)$\downarrow$", error, claim)
    assert [value for _, value in shown(draft)] == [
        *("21.2%", "20.4%", "22.3%", "20.2%", "25.5%", "39.5%"),
    ]
    assert draft is not None
    assert "这里画的是最低的5个，和标题说的这个。" in text_of(draft)


def test_a_tie_is_told_about_the_papers_own_method(tmp_path: Path) -> None:
    tied = BODY.replace("70.4", "81.2")
    draft = plot(
        tmp_path / "ours",
        table("lcc", HEAD, tied),
        PRINTED.replace("70.4", "81.2"),
        "准确率达到 81.2%，另一项是 61.2%。",
        "81.2 and 61.2",
    )
    assert draft is not None
    assert [value.label for value in draft.values if value.lead] == [NAME]
    nobody = tied.replace("TreeDraft (Ours)", "Gamma")
    page = PRINTED.replace("70.4", "81.2").replace("TreeDraft (Ours)", "Gamma")
    assert (
        plot(
            tmp_path / "nobody",
            table("lcc", HEAD, nobody),
            page,
            "准确率达到 81.2%，另一项是 61.2%。",
            "81.2 and 61.2",
        )
        is None
    )


def test_the_before_and_after_chart_gives_way_to_the_whole_column(
    tmp_path: Path,
) -> None:
    source = table("lcc", HEAD, BODY)
    claim, quote = "准确率从 61.2% 升至 81.2%，时延为 95 ms。", "61.2% to 81.2%, 95"
    before = story(claim, quote)
    assert bars(charts(before)[0]) == [("之前", 61.2), ("之后", 81.2)]
    draft = plot(tmp_path, source, PRINTED, claim, quote)
    assert [value for _, value in shown(draft)] == ["61.2%", "70.4%", "81.2%"]
    assert charts(draft) == []


# ---------- 常见的排法 ----------


@dataclass(frozen=True)
class Ordinary:
    """一张常见的表、说到它的论点和引文，和该画出来的样子。

    ``bars`` 是各项的名字和值，``lead`` 是突出的那一项，``line`` 是印着它的那一行。
    """

    source: str
    claim: str | Stat
    quote: str
    bars: dict[str, float]
    lead: str
    line: str
    title: str
    unit: str = ""
    better: str = ""
    where: str = ""


ORDINARY: dict[str, Ordinary] = {
    "acl translation": Ordinary(
        table(
            "lccc",
            r"\textbf{System} & \textbf{BLEU}$\uparrow$ & \textbf{chrF}$\uparrow$"
            r" & \textbf{COMET}$\uparrow$\\",
            r"""Transformer \citep{vaswani} & 27.3 & 51.2 & 80.1\\
            NLLB-54B & 31.4 & 55.0 & 83.9\\ \midrule
            TreeDraft & \textbf{34.8} & \textbf{58.1} & \textbf{86.2}\\""",
        ),
        Stat(value="34.8", label="BLEU", note="COMET 为 86.2"),
        "TreeDraft 34.8 58.1 86.2",
        {"Transformer": 27.3, "NLLB-54B": 31.4, NAME: 34.8},
        NAME,
        "TreeDraft  34.8  58.1  86.2",
        "BLEU",
        better="higher",
    ),
    "acl tagging": Ordinary(
        table(
            "lccc",
            r"Model & P & R & F1\\",
            r"BERT-CRF & 71.1 & 70.0 & 70.5\\ FLERT & 80.3 & 79.0 & 79.6\\"
            r" \textsc{Ours} & \textbf{94.2} & \textbf{93.3} & \textbf{93.7}\\",
        ),
        "F1 达到 93.7%，精确率为 94.2%。",
        "Ours 94.2 93.3 93.7",
        {"BERT-CRF": 70.5, "FLERT": 79.6, NAME: 93.7},
        NAME,
        "Ours  94.2  93.3  93.7",
        "F1",
        "%",
        "higher",
    ),
    "neurips ablation": Ordinary(
        table(
            "lcc",
            r"Variant & Acc. (\%) & Latency (ms)\\",
            r"Full model (ours) & \textbf{81.2} & 95\\ \quad w/o tree & 62.0 & 101\\"
            r" \quad w/o cache & 74.5 & 180\\",
        ),
        CLAIM,
        "Full model (ours) 81.2 95",
        {"Full model": 81.2, "w/o tree": 62.0, "w/o cache": 74.5},
        "Full model",
        "Full model (ours)  81.2  95",
        "准确率",
        "%",
        "higher",
    ),
    "neurips mean and deviation": Ordinary(
        table(
            "lcc",
            HEAD,
            r"Alpha & 61.2 $\pm$ 0.3 & 412 $\pm$ 5\\ Beta & 70.4$_{\pm 0.4}$ & 388\\"
            r" Ours & \textbf{81.2} (0.2) & \textbf{95} $\pm$ 2\\",
        ),
        CLAIM,
        "81.2 (0.2) 95 ± 2",
        {"Alpha": 61.2, "Beta": 70.4, NAME: 81.2},
        NAME,
        "Ours  81.2 (0.2)  95 ± 2",
        "准确率",
        "%",
        "higher",
    ),
    "cvpr detection with venues": Ordinary(
        table(
            "llcccc",
            r"Method & Venue & Backbone & AP & AP$_{50}$ & AP$_{75}$\\",
            r"""Faster R-CNN \cite{ren} & NeurIPS'15 & R50 & 37.4 & 58.1 & 40.4\\
            DETR \cite{carion} & ECCV'20 & R50 & 42.0 & 62.4 & 44.2\\
            \rowcolor{gray!20} TreeDraft & -- & R50 & \textbf{53.1} & 70.7 & 57.9\\""",
            "Object detection on COCO.",
        ),
        Stat(value="53.1", label="AP", note="AP50 为 70.7"),
        "TreeDraft R50 53.1 70.7 57.9",
        {"Faster R-CNN": 37.4, "DETR": 42.0, NAME: 53.1},
        NAME,
        "TreeDraft  –  R50  53.1  70.7  57.9",
        "AP",
    ),
    "cvpr error rates": Ordinary(
        table(
            "lccc",
            r"Method & \#Params & FLOPs & Top-1 err. (\%)\\",
            r"ResNet-50 & 25.6M & 4.1G & 24.7\\ DeiT-S & 22.1M & 4.6G & 20.2\\"
            r" Swin-T & 28.3M & 4.5G & 18.7\\ TreeDraft-T & 27.0M & 4.2G & 12.4\\",
        ),
        Stat(value="12.4", unit="%", label="Top-1 错误率", note="参数量 27.0M"),
        "TreeDraft-T 27.0M 4.2G 12.4",
        {"ResNet-50": 24.7, "DeiT-S": 20.2, "Swin-T": 18.7, "TreeDraft-T": 12.4},
        "TreeDraft-T",
        "TreeDraft-T  27.0M  4.2G  12.4",
        "Top-1 错误率",
        "%",
        "lower",
    ),
    "iclr generation": Ordinary(
        table(
            "lccc",
            r"Model & FID$\downarrow$ & IS$\uparrow$ & NFE\\",
            r"ADM & 10.94 & 101.0 & 250\\ DiT-XL/2 & 9.62 & 121.5 & 250\\"
            r" TreeDraft & 4.31 & 180.2 & 50\\",
        ),
        Stat(value="4.31", label="FID", note="IS 达到 180.2"),
        "TreeDraft 4.31 180.2 50",
        {"ADM": 10.94, "DiT-XL/2": 9.62, NAME: 4.31},
        NAME,
        "TreeDraft  4.31  180.2  50",
        "FID",
        better="lower",
    ),
    "ieee ruled lines": Ordinary(
        table(
            "|l|c|c|",
            r"\hline Method & RMSE & Time (s)\\ \hline",
            r"LSTM & 0.412 & 12.5\\ \hline GRU & 0.398 & 11.9\\ \hline"
            r" TreeDraft & 0.214 & 3.3\\ \hline",
        ),
        Stat(value="0.214", label="RMSE", note="耗时 3.3 秒"),
        "TreeDraft 0.214 3.3",
        {"LSTM": 0.412, "GRU": 0.398, NAME: 0.214},
        NAME,
        "TreeDraft  0.214  3.3",
        "RMSE",
        better="lower",
    ),
    "mlsys speedups": Ordinary(
        table(
            "lcc",
            r"Method & Speedup & Accepted tokens\\",
            r"Autoregressive & 1.00$\times$ & 1.00\\ Medusa & 1.92$\times$ & 1.80\\"
            r" \textbf{Ours} & \textbf{3.42}$\times$ & \textbf{4.25}\\",
        ),
        "加速比达到 3.42×，平均接受长度为 4.25。",
        "3.42× 4.25",
        {"Autoregressive": 1.0, "Medusa": 1.92, NAME: 3.42},
        NAME,
        "Ours  3.42×  4.25",
        "加速比",
        "×",
        "higher",
    ),
    "sizes of one method": Ordinary(
        table(
            "lcc",
            r"Model & Acc. (\%) & Latency (ms)\\",
            r"TreeDraft-1B & 55.5 & 21\\ TreeDraft-7B & 70.4 & 48\\"
            r" TreeDraft-70B & 81.2 & 95\\",
        ),
        "TreeDraft-70B 的准确率达到 81.2%，时延为 95 ms。",
        "TreeDraft-70B 81.2 95",
        {"TreeDraft-1B": 55.5, "TreeDraft-7B": 70.4, "TreeDraft-70B": 81.2},
        "TreeDraft-70B",
        "TreeDraft-70B  81.2  95",
        "准确率",
        "%",
        "higher",
    ),
    "fractions throughout": Ordinary(
        table(
            "lcc",
            r"Method & Accuracy & F1\\",
            r"Alpha & .612 & .601\\ Beta & .704 & .699\\ TreeDraft & .812 & .803\\",
        ),
        Stat(value="0.812", label="准确率", note="F1 为 0.803"),
        "TreeDraft .812 .803",
        {"Alpha": 0.612, "Beta": 0.704, NAME: 0.812},
        NAME,
        "TreeDraft  .812  .803",
        "准确率",
        better="higher",
    ),
}


@pytest.mark.parametrize("wanted", ORDINARY.values(), ids=ORDINARY.keys())
def test_an_ordinary_table_is_drawn_exactly_as_it_is_printed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, wanted: Ordinary
) -> None:
    source, claim, quote = wanted.source, wanted.claim, wanted.quote
    cover = drawn(tmp_path / "cover", source, claim, quote)
    assert cover is not None
    assert {value.label: value.value for value in cover.values} == wanted.bars
    (lead,) = [value for value in cover.values if value.lead]
    assert (lead.label, lead.shown) == (wanted.lead, cover.title)
    assert (lead.cite.page, lead.cite.quote) == (PAGE, wanted.line)
    # 在哪个数据集、哪一栏，封面和正文都说。
    assert ("都属于" in text_of(cover)) == bool(wanted.where)
    if wanted.where:
        assert wanted.where in cover.dek
        assert f"这几个数在表里都属于“{wanted.where}”。" in text_of(cover)
    # 画成柱时另外写着单位和越高还是越低好。
    monkeypatch.setattr(levels.Group, "steep", property(lambda _: False))
    chart = charts(drawn(tmp_path / "bars", source, claim, quote))[0]
    assert (chart.title, chart.unit) == (wanted.title, wanted.unit)
    assert chart.better == wanted.better
    assert dict(bars(chart)) == wanted.bars
    assert [bar.label for bar in chart.items if bar.highlight] == [wanted.lead]
    assert all(bar.cite and bar.cite.page == PAGE for bar in chart.items)


# ---------- 不该画的 ----------


@pytest.mark.parametrize(
    ("head", "body", "claim", "quote"),
    [
        (
            HEAD,
            (
                r"Alpha & 0.61 & 412\\ Beta & 70.4\% & 388\\ Gamma & 66.0\% & 300\\"
                r" TreeDraft & 81.2\% & 95\\"
            ),
            CLAIM,
            QUOTE,
        ),
        (
            HEAD,
            (
                r"Alpha & 61.2 & 412\\ Beta & 70.4 & 388\\ Gamma & 82--84 & 300\\"
                r" TreeDraft & 81.2 & 95\\"
            ),
            CLAIM,
            QUOTE,
        ),
        (HEAD, r"Alpha & 61.2 & 412\\ TreeDraft & 81.2 & 95\\", CLAIM, QUOTE),
        (
            HEAD,
            r"Alpha & 61.2 & 412\\ Beta & -- & 388\\ TreeDraft & 81.2 & 95\\",
            CLAIM,
            QUOTE,
        ),
        (
            r"Setup & Value & Seeds\\",
            (
                r"Baseline acc. (\%) & 61.2 & 3\\ Baseline latency (ms) & 70.4 & 5\\"
                r" Ours & 81.2 & 95\\"
            ),
            CLAIM,
            QUOTE,
        ),
        (
            r"Method & Sparsity (\%) & Acc.\\",
            r"Alpha & 30.5 & 61.2\\ Beta & 20.5 & 70.4\\ TreeDraft & 45.5 & 81.2\\",
            "吞吐提高 45.5%，准确率 81.2。",
            "TreeDraft 45.5 81.2",
        ),
        (
            r"Method & Epochs & Acc.\\",
            r"Alpha & 10 & 61.2\\ Beta & 20 & 70.4\\ TreeDraft & 45 & 81.2\\",
            "完成度达到 45%，准确率 81.2。",
            "45% done, 81.2",
        ),
        (
            r"Method & Error (\%) & Acc. (\%)\\",
            r"Alpha & 12.2 & 61.2\\ Beta & 13.9 & 70.4\\ TreeDraft & 10.1 & 81.2\\",
            "准确率比基线提高 10.1 个百分点，达到 81.2。",
            "10.1 points, 81.2",
        ),
        (
            r"Method & Latency (ms) & Acc. (\%)\\",
            r"Alpha & 95.5 & 61.2\\ Beta & 70.4 & 70.4\\ TreeDraft & 45.5 & 81.2\\",
            "时延降低 45.5%，准确率 81.2。",
            "45.5% lower, 81.2",
        ),
        (
            r"Method & Latency & Acc. (\%)\\",
            r"Alpha & 95.5 & 61.2\\ Beta & 70.4 & 70.4\\ TreeDraft & 45.5 & 81.2\\",
            "时延降至 45.5%，准确率 81.2。",
            "45.5% of the baseline, 81.2",
        ),
    ],
    ids=[
        "a fraction among percentages",
        "a range that cannot be read",
        "only one rival",
        "only one rival left",
        "rows that measure different things",
        "another quantity",
        "a setting that happens to match",
        "points gained are not an error rate",
        "a drop in percent is not a time",
        "a share of the baseline is not a time",
    ],
)
def test_numbers_that_do_not_compare_are_not_drawn(
    tmp_path: Path, head: str, body: str, claim: str, quote: str
) -> None:
    rows = body.replace(r"\%", "%").replace("--", "–").split(r"\\")
    page = "\n".join("  ".join(x.strip() for x in row.split("&")) for row in rows)
    assert plot(tmp_path, table("lcc", head, body), page, claim, quote) is None


@pytest.mark.parametrize(
    "page",
    [
        PRINTED.replace("70.4", "70.9"),
        PRINTED.replace(" Beta                70.4        388\n", ""),
        PRINTED.replace("388", "").replace("95", ""),
        "Alpha scores 61.2 at 412 ms, Beta 70.4 at 388 ms, and TreeDraft 81.2 at 95 ms.",
    ],
    ids=["another value", "a missing row", "a missing column", "only in a sentence"],
)
def test_one_number_that_is_not_printed_drops_the_whole_group(
    tmp_path: Path, page: str
) -> None:
    source = table("lcc", HEAD, BODY)
    assert plot(tmp_path / "good", source, PRINTED, CLAIM, QUOTE) is not None
    assert plot(tmp_path / "bad", source, page, CLAIM, QUOTE) is None


def test_rows_of_one_table_are_not_looked_up_on_two_pages(tmp_path: Path) -> None:
    lines = PRINTED.splitlines(keepends=True)
    apart = Pages({PAGE: "".join(lines[:4]).join(lines[4:])})
    tables = tables_of(tmp_path, table("lcc", HEAD, BODY))
    draft = story(CLAIM, QUOTE)
    assert plotted(draft, tables, apart, NAME) is None
    # 论点引的是摘要那一页时，仍到印着整张表的那一页去找。
    whole = Pages({1: "TreeDraft reaches 81.2% accuracy at 95 ms.", 7: PRINTED})
    found = plotted(story(CLAIM, QUOTE, page=1), tables, whole, NAME)
    assert found is not None
    assert {value.cite.page for value in found.values} == {7}


def test_numbers_of_two_tables_are_never_put_together(tmp_path: Path) -> None:
    ablation = table(
        "lcc",
        HEAD,
        r"w/o tree & 33.3 & 101\\ w/o cache & 44.4 & 99\\ TreeDraft & 81.2 & 95\\",
        "Ablation.",
    )
    page = (
        PRINTED
        + """Table 2: Ablation.
 w/o tree     33.3    101
 w/o cache    44.4    99
 TreeDraft    81.2    95
"""
    )
    both = (table("lcc", HEAD, BODY), ablation)
    # 两张表里都有这一行，论点又没说是和谁比：分不清是哪一组。
    assert plot(tmp_path / "vague", both, page, CLAIM, QUOTE) is None
    claim = "准确率达到 81.2%，去掉缓存只有 44.4%。"
    draft = plot(tmp_path / "clear", both, page, claim, "TreeDraft 81.2 95")
    assert [label for label, _ in shown(draft)] == ["w/o tree", "w/o cache", NAME]
    assert draft is not None
    assert "w/o tree是33.3%[1]，出自表2。" in text_of(draft)


def test_a_claim_without_a_table_behind_it_keeps_its_words(tmp_path: Path) -> None:
    source = table("lcc", HEAD, BODY)
    claim = "加速比达到 3.3 倍。"
    assert plot(tmp_path, source, PRINTED, claim, "3.3x faster decoding") is None


# ---------- 每个数都印着，放在一起却没有意思的 ----------

ROWS = r"Alpha & 61.2 & 412\\ Beta & 70.4 & 388\\ TreeDraft & 81.2 & 95\\"
MORE = r"Gamma & 51.2 & 512\\ Zeta & 60.4 & 488\\ Eta & 71.2 & 195\\"
SCORES = "准确率达到 81.2%，另一处是 95.9%。"
PERCENT = r"Accuracy (\%)."
MS = Stat(value="95.5", unit="ms", label="端到端时延", note="准确率 81.2%")


def rows(*lines: str) -> str:
    return "".join(rf"{line}\\ " for line in lines)


HOSTILE: dict[str, tuple[str, str | Stat, str]] = {
    # 写的是变了多少
    "drops marked by arrows among values": (
        table(
            "lcc",
            HEAD,
            rows(
                "TreeDraft & 81.2 & 95",
                r"w/o tree & $\downarrow$3.2 & 101",
                r"w/o cache & $\downarrow$5.1 & 99",
            ),
        ),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    "drops with the arrow behind": (
        table(
            "lcc",
            HEAD,
            rows(
                "TreeDraft & 81.2 & 95",
                r"w/o tree & 3.2$\downarrow$ & 101",
                r"w/o cache & 5.1$\downarrow$ & 99",
            ),
        ),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    "a gain with a plus sign": (
        table("lcc", HEAD, ROWS + r"Gamma & +9.2 & 300\\"),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    "drops in parentheses": (
        table(
            "lcc",
            HEAD,
            rows(
                "TreeDraft & 81.2 & 95",
                r"w/o tree & ($-$3.2) & 101",
                r"w/o cache & ($-$5.1) & 99",
            ),
        ),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    "drops with the value in parentheses": (
        table(
            "lcc",
            HEAD,
            rows(
                "TreeDraft & 81.2 & 95",
                "w/o tree & 3.2 (78.0) & 101",
                "w/o cache & 5.1 (76.1) & 99",
            ),
        ),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    "a column of improvements told as accuracy": (
        table("lcc", r"Method & Acc. improvement (\%) & Latency (ms)\\", ROWS),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    # 可能是方法，也可能是算出来的
    "a strong rival named like a statistic": (
        table("lcc", HEAD, ROWS + r"GAIN & 90.4 & 288\\"),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    "a mean that is not the mean of the rows": (
        table("lcc", HEAD, ROWS + r"Mean & 77.7 & 200\\"),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    "a rank below the scores": (
        table("lcc", HEAD, ROWS + r"Our rank & 1 & 1\\"),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    # 各行不是一类东西
    "a breakdown of time with its total": (
        table(
            "lcc",
            r"Stage & Time (ms) & Acc. (\%)\\",
            rows(
                "Drafting & 20.5 & 61.2",
                "Verification & 95.5 & 81.2",
                "Sampling & 4.5 & 70.4",
                "Total & 120.5 & 81.3",
            ),
        ),
        MS,
        "Verification 95.5 81.2",
    ),
    "a breakdown of time without a total": (
        table(
            "lcc",
            r"Stage & Time (ms) & Acc. (\%)\\",
            rows(
                "Drafting & 20.5 & 61.2",
                "Verification & 95.5 & 81.2",
                "Sampling & 4.5 & 70.4",
            ),
        ),
        MS,
        "Verification 95.5 81.2",
    ),
    "wins, ties and losses": (
        table(
            "lcc",
            r"Outcome & Share (\%) & Pairs\\",
            rows(
                "Ours better & 55.2 & 552",
                "Tie & 20.1 & 201",
                "Baseline better & 24.7 & 247",
            ),
        ),
        "胜率达到 55.2%，一共是 552 对。",
        "Ours better 55.2 552",
    ),
    "win rates against each rival": (
        table(
            "lcc",
            r"Baseline & Win (\%) & Pairs\\",
            rows("Alpha & 81.2 & 95", "Beta & 70.4 & 388", "Gamma & 60.3 & 412"),
        ),
        "对 Alpha 的胜率达到 81.2%，一共是 95 对。",
        "Alpha 81.2 95",
    ),
    "percentiles of one method": (
        table(
            "lcc",
            r"Percentile & Latency (ms) & Load\\",
            rows("p50 & 40.5 & 11", "p90 & 70.4 & 12", "p99 & 95.5 & 13"),
        ),
        Stat(value="95.5", unit="ms", label="p99 时延", note="p50 是 40.5 ms"),
        "p99 95.5",
    ),
    "top-1, top-5 and top-10": (
        table(
            "lcc",
            r"Metric & Alpha & TreeDraft\\",
            rows("Top-1 & 61.2 & 81.2", "Top-5 & 80.4 & 95.0", "Top-10 & 88.8 & 97.0"),
            PERCENT,
        ),
        "Top-1 准确率达到 81.2%，Alpha 只有 61.2%。",
        "Top-1 61.2 81.2",
    ),
    "datasets numbered in their names": (
        table(
            "lcc",
            r"Data & Acc. (\%) & Epochs\\",
            rows(
                "CIFAR-10 & 96.1 & 90",
                "CIFAR-100 & 81.2 & 95",
                "CIFAR-1000 & 70.4 & 99",
            ),
        ),
        "CIFAR-100 上准确率达到 81.2%，训练了 95 轮。",
        "CIFAR-100 81.2 95",
    ),
    "seeds": (
        table(
            "lcc",
            r"Seed & Acc. (\%) & Latency (ms)\\",
            rows("1 & 79.8 & 97", "2 & 80.4 & 96", "3 & 81.2 & 95"),
        ),
        "第 3 个种子的准确率达到 81.2%，时延为 95 ms。",
        "3 81.2 95",
    ),
    "one method on three datasets": (
        table(
            "lcc",
            r"& Acc. (\%) & Latency (ms)\\",
            rows(
                "TreeDraft on MMLU & 61.2 & 412",
                "TreeDraft on ARC & 70.4 & 388",
                "TreeDraft on GSM8K & 81.2 & 95",
            ),
        ),
        CLAIM,
        "TreeDraft on GSM8K 81.2 95",
    ),
    "one method on three splits": (
        table(
            "lcc",
            r"& Acc. (\%) & Latency (ms)\\",
            rows(
                "TreeDraft (train) & 95.1 & 412",
                "TreeDraft (dev) & 85.0 & 388",
                "TreeDraft (test) & 81.2 & 95",
            ),
        ),
        CLAIM,
        "TreeDraft (test) 81.2 95",
    ),
    "each method on its own dataset": (
        table(
            "llcc",
            r"Method & Dataset & Acc. (\%) & Latency (ms)\\",
            rows(
                "Alpha & MMLU & 61.2 & 412",
                "Beta & GSM8K & 70.4 & 388",
                "TreeDraft & ARC & 81.2 & 95",
            ),
        ),
        CLAIM,
        "TreeDraft ARC 81.2 95",
    ),
    "a second name column that says nothing": (
        table(
            "llcc",
            r"Method & & Acc. (\%) & Latency (ms)\\",
            rows(
                "Alpha & MMLU & 61.2 & 412",
                "Beta & GSM8K & 70.4 & 388",
                "TreeDraft & ARC & 81.2 & 95",
            ),
        ),
        CLAIM,
        "TreeDraft ARC 81.2 95",
    ),
    "one class at a time": (
        table(
            "lccc",
            r"Class & P & R & F1\\",
            rows(
                "Cat & 91.1 & 90.0 & 90.5",
                "Dog & 85.0 & 88.0 & 86.5",
                "Macro avg. & 88.1 & 89.0 & 88.5",
            ),
        ),
        "F1 达到 90.5%，精确率为 91.1%。",
        "Cat 91.1 90.0 90.5",
    ),
    "the paper's own training sets": (
        table(
            "lcc",
            r"Training set & Acc. (\%) & Size\\",
            rows(
                "TreeDraft-Easy & 61.2 & 1204",
                "TreeDraft-Hard & 70.4 & 2210",
                "TreeDraft-All & 81.2 & 3414",
            ),
        ),
        "准确率达到 81.2%，用了 3414 条数据。",
        "TreeDraft-All 81.2 3414",
    ),
    "how often the method is preferred": (
        table(
            "lcc",
            r"Method & Preferred over & Pairs\\",
            rows(r"Alpha & 81.2\% & 95", r"Beta & 70.4\% & 88", r"Gamma & 66.0\% & 77"),
        ),
        "对 Alpha 的偏好率达到 81.2%，一共是 95 对。",
        "Alpha 81.2% 95",
    ),
    # 评测集论文
    "a benchmark among the datasets, side by side": (
        table(
            "lccc",
            r"Model & MMLU & GSM8K & TreeDraft\\",
            rows("GPT-9 & 90.1 & 95.3 & 31.2", "Claude-9 & 91.4 & 96.0 & 33.8"),
            PERCENT,
        ),
        "准确率从 MMLU 的 90.1% 降到 31.2%。",
        "GPT-9 90.1 95.3 31.2",
    ),
    "a benchmark called ours": (
        table(
            "lccc",
            r"Model & MMLU & GSM8K & Ours\\",
            rows("GPT-9 & 90.1 & 95.3 & 31.2", "Claude-9 & 91.4 & 96.0 & 33.8"),
            PERCENT,
        ),
        "准确率从 MMLU 的 90.1% 降到 31.2%。",
        "GPT-9 90.1 95.3 31.2",
    ),
    "a benchmark among the datasets, top to bottom": (
        table(
            "lcc",
            r"& GPT-9 & Claude-9\\",
            rows(
                "MMLU & 90.1 & 91.4", "GSM8K & 95.3 & 96.0", "TreeDraft & 31.2 & 33.8"
            ),
            PERCENT,
        ),
        "准确率从 90.1% 降到 31.2%。",
        "90.1 31.2",
    ),
    "a caption that calls the name a benchmark": (
        table("lcc", r"& Acc. (\%) & Latency (ms)\\", ROWS, "Results on TreeDraft."),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    # 说的不是这一格
    "the claim matches a rival's number": (
        table(
            "lcc",
            HEAD,
            rows("Alpha & 61.2 & 412", "Beta & 81.2 & 95", "TreeDraft & 83.0 & 99"),
        ),
        CLAIM,
        "81.2 95",
    ),
    "the claim matches the row without the method": (
        table(
            "lcc",
            HEAD,
            rows("Alpha & 61.2 & 412", "w/o TreeDraft & 81.2 & 95", "Ours & 84.4 & 99"),
        ),
        CLAIM,
        "81.2 95",
    ),
    "nobody says whose number it is": (
        table("lcc", HEAD, ROWS.replace(NAME, "Gamma")),
        CLAIM,
        "81.2 95",
    ),
    "a name inside another name": (
        table(
            "lcc", r"& Acc. (\%) & Latency (ms)\\", ROWS.replace(NAME, "RoTreeDrafta")
        ),
        CLAIM,
        "81.2 95",
    ),
    "the claim names another dataset": (
        table(
            "lcc",
            r"Method & MMLU & ARC\\",
            rows(
                "Alpha & 61.2 & 41.2", "Beta & 70.4 & 38.8", "TreeDraft & 81.2 & 95.9"
            ),
            PERCENT,
        ),
        "ARC 上准确率达到 81.2%，另一处是 95.9%。",
        "TreeDraft 81.2 95.9",
    ),
    "two columns with the same head": (
        table(
            "lcccc",
            r"Method & Acc. & F1 & Acc. & F1\\",
            rows(
                "Alpha & 61.2 & 60.1 & 41.2 & 40.0",
                "Beta & 70.4 & 69.9 & 50.4 & 49.3",
                "TreeDraft & 81.2 & 80.3 & 60.7 & 59.1",
            ),
            r"Results (\%).",
        ),
        "准确率达到 81.2%，F1 为 80.3%。",
        "TreeDraft 81.2 80.3",
    ),
    "a cell shared by two datasets": (
        table(
            "lcc",
            r"Method & Dev & Test\\",
            rows(
                "Alpha & 61.2 & 60.2",
                r"Beta & \multicolumn{2}{c}{70.4}",
                "Gamma & 66.0 & 65.0",
                "TreeDraft & 81.2 & 95.9",
            ),
            PERCENT,
        ),
        SCORES,
        "TreeDraft 81.2 95.9",
    ),
    # 量的是另一回事
    "latency said by the heading above": (
        table(
            "lcc",
            r"Method & Dev & Test\\",
            r"\multicolumn{3}{l}{\textit{Latency (ms)}}\\"
            r" Alpha & 61.2 & 412\\ Beta & 70.4 & 388\\ TreeDraft & 81.2 & 95.9\\",
        ),
        SCORES,
        "TreeDraft 81.2 95.9",
    ),
    "latency said by the column on the left": (
        table(
            "llcc",
            r"Metric & Method & Dev & Test\\",
            r"\multirow{3}{*}{Latency (ms)} & Alpha & 61.2 & 412\\ & Beta & 70.4 & 388\\"
            r" & TreeDraft & 81.2 & 95.9\\",
        ),
        SCORES,
        "TreeDraft 81.2 95.9",
    ),
    "the F1 of a method told as accuracy": (
        table(
            "lcccccc",
            r"& \multicolumn{2}{c}{Alpha} & \multicolumn{2}{c}{Beta}"
            r" & \multicolumn{2}{c}{TreeDraft}\\"
            r" Dataset & F1 & Acc. & F1 & Acc. & F1 & Acc.\\",
            rows(
                "MMLU & 61.2 & 60.1 & 70.4 & 69.9 & 81.2 & 80.2",
                "ARC & 51.2 & 50.1 & 60.4 & 59.9 & 71.2 & 95.9",
            ),
            r"Results (\%).",
        ),
        SCORES,
        "81.2 95.9",
    ),
    "the F1 of the caption told as accuracy": (
        table(
            "lcc",
            r"Method & MMLU & ARC\\",
            ROWS.replace("95", "95.9"),
            r"Macro F1 (\%).",
        ),
        SCORES,
        "TreeDraft 81.2 95.9",
    ),
    "BLEU told as accuracy": (
        table("lcc", r"Method & BLEU (\%) & Latency (ms)\\", ROWS),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    "an error rate told as accuracy": (
        table("lcc", r"Method & Top-1 err. (\%) & Latency (ms)\\", ROWS),
        "Top-1 准确率达到 81.2%，时延为 95 ms。",
        "TreeDraft 81.2 95",
    ),
    # 单位和写法
    "seconds in the caption": (
        table(
            "lcc",
            r"Method & Latency & Acc.\\",
            rows(
                "Alpha & 412.5 & 61.2", "Beta & 388.1 & 70.4", "TreeDraft & 95.5 & 81.2"
            ),
            r"Latency (s) and accuracy (\%).",
        ),
        MS,
        "TreeDraft 95.5 81.2",
    ),
    "seconds in the words of the caption": (
        table(
            "lcc",
            r"Method & Latency & Acc.\\",
            rows(
                "Alpha & 412.5 & 61.2", "Beta & 388.1 & 70.4", "TreeDraft & 95.5 & 81.2"
            ),
            "Latency in seconds, and accuracy.",
        ),
        MS,
        "TreeDraft 95.5 81.2",
    ),
    "a column multiplied by a hundred": (
        table("lcc", r"Method & Acc. ($\times 10^{-2}$) & Latency (ms)\\", ROWS),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    "more than a hundred percent": (
        table("lcc", HEAD, ROWS + r"Zeta & 512 & 511\\"),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    "a fraction without its percent sign": (
        table("lcc", HEAD, ROWS + r"Zeta & 0.612 & 511\\"),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    "a footnote number set as text": (
        table("lcc", HEAD, ROWS.replace("61.2", r"61.2\textsuperscript{1}")),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    "a rival known only roughly": (
        table("lcc", HEAD, ROWS.replace("61.2", r"$\sim$61.2")),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    # 半路换了表头
    "a header repeated half way with other metrics": (
        table(
            "lcc",
            HEAD,
            MORE + r"\midrule Method & Recall & Memory\\ \midrule " + ROWS,
        ),
        CLAIM,
        "TreeDraft 81.2 95",
    ),
    "a row that may be a header": (
        table(
            "lcc",
            r"Method & ARC & PIQA\\",
            ROWS.replace("95", "95.9") + r"Llama & SIQA & BoolQ\\" + MORE,
            PERCENT,
        ),
        SCORES,
        "TreeDraft 81.2 95.9",
    ),
}


@pytest.mark.parametrize(
    ("source", "claim", "quote"), HOSTILE.values(), ids=HOSTILE.keys()
)
def test_what_cannot_be_compared_is_not_drawn(
    tmp_path: Path, source: str, claim: str | Stat, quote: str
) -> None:
    # 每个数都印在页上，论点也说得到：不画只会是因为看出了不该画。
    page = numerals(printed(tables_of(tmp_path / "page", source)))
    assert stated(numerals(story(claim, quote).title), page)
    assert drawn(tmp_path, source, claim, quote) is None


@pytest.mark.parametrize(
    "extra",
    [
        r"Relative improvement & 15.3 & 75\\",
        r"Rel. change & 32.7 & 77\\",
        r"Ours vs.\ Beta & 10.8 & 293\\",
        r"Improvement over SOTA & 9.9 & 200\\",
        r"$\Delta$ (Ours $-$ Beta) & 10.8 & 293\\",
        r"Gain w.r.t. Beta & 10.8 & 293\\",
        r"\midrule Improvement & +10.8 & $-$293\\",
        r"Std.\ dev. & 1.2 & 9\\",
        r"$p$-value & 0.01 & 0.02\\",
        r"\#Samples & 512 & 512\\",
        r"No.\ of runs & 5 & 5\\",
        r"Average & 70.9 & 298\\",
        r"Overall & 70.9 & 298\\",
        r"Gap & 10.8 & 293\\",
        r"\multicolumn{3}{l}{\footnotesize * Reported by Li et al.}\\",
    ],
)
def test_a_row_worked_out_from_the_others_is_not_a_rival(
    tmp_path: Path, extra: str
) -> None:
    draft = drawn(tmp_path, table("lcc", HEAD, ROWS + extra))
    assert shown(draft) == [("Alpha", "61.2%"), ("Beta", "70.4%"), (NAME, "81.2%")]


@pytest.mark.parametrize("extra", ["vs.\\ best", r"$\Delta$", r"Rel.\ gain", "Speedup"])
def test_a_column_worked_out_from_the_others_is_not_a_rival(
    tmp_path: Path, extra: str
) -> None:
    ratio = extra == "Speedup"
    source = table(
        "lcccc",
        rf"Dataset & Alpha & Beta & TreeDraft & {extra}\\",
        rows(
            f"MMLU & 61.2 & 70.4 & 81.2 & {1.15 if ratio else 10.8}",
            f"GSM8K & 41.2 & 50.4 & 60.7 & {1.20 if ratio else 10.3}",
        ),
        PERCENT,
    )
    claim = "准确率达到 81.2%，GSM8K 上是 60.7%。"
    draft = drawn(tmp_path, source, claim, "81.2 60.7")
    assert [label for label, _ in shown(draft)] == ["Alpha", "Beta", NAME]


@pytest.mark.parametrize(
    "names",
    [
        ("Mean Teacher", "Rank loss"),
        ("Mean pooling", "Max pooling"),
        ("w/o mean", "w/o rank loss"),
        ("Improved DDPM", "DeltaNet"),
        ("Human", "Random"),
        ("Alpha (our reproduction)", "Our baseline"),
    ],
    ids=" and ".join,
)
def test_a_method_may_be_named_after_a_statistic(
    tmp_path: Path, names: tuple[str, str]
) -> None:
    body = ROWS.replace("Alpha", names[0]).replace("Beta", names[1])
    source = table("lcc", HEAD, body)
    draft = drawn(tmp_path, source)
    assert draft is not None
    labels = [label for label, _ in shown(draft)]
    assert labels == [*names, NAME]


def test_the_papers_own_method_may_be_called_gain(tmp_path: Path) -> None:
    source = table("lcc", HEAD, ROWS.replace(NAME, "GAIN (Ours)"))
    draft = drawn(tmp_path, source, CLAIM, "GAIN (Ours) 81.2 95", name="GAIN")
    assert [label for label, _ in shown(draft)] == ["Alpha", "Beta", "GAIN"]


@pytest.mark.parametrize(
    "extra",
    [r"Gamma & OOM & Timeout\\", r"Gamma & -- & --\\", r"& & \\", r"& (0.2) & (5)\\"],
    ids=["failed runs", "dashes", "a spacer", "errors beneath"],
)
def test_a_row_without_results_does_not_cut_the_table_in_two(
    tmp_path: Path, extra: str
) -> None:
    alpha, rest = ROWS.split(r"\\", 1)
    draft = drawn(tmp_path, table("lcc", HEAD, rf"{alpha}\\ {extra} {rest}"))
    assert [label for label, _ in shown(draft)] == ["Alpha", "Beta", NAME]


def test_every_row_of_a_rival_is_drawn(tmp_path: Path) -> None:
    source = table(
        "llcc",
        r"Method & Backbone & Acc. (\%) & Latency (ms)\\",
        rows(
            "Alpha & RN50 & 61.2 & 412",
            "& ViT-L & 88.8 & 500",
            "Beta & RN101 & 70.4 & 388",
            "TreeDraft & RN50 & 81.2 & 95",
        ),
    )
    draft = drawn(tmp_path, source, CLAIM, "TreeDraft RN50 81.2 95")
    # Alpha 更强的那一行没有写名字，也不能悄悄丢掉。
    assert shown(draft) == [
        *(("Alpha (RN50)", "61.2%"), ("Alpha (ViT-L)", "88.8%")),
        *(("Beta", "70.4%"), (NAME, "81.2%")),
    ]


def test_a_gain_noted_beside_the_value_does_not_hide_the_value(tmp_path: Path) -> None:
    source = table(
        "lcc",
        HEAD,
        r"Alpha & 61.2 & 412\\ Beta & 70.4 ($\uparrow$9.2) & 388\\"
        r" TreeDraft & 81.2 (+20.0) & 95\\",
    )
    draft = drawn(tmp_path, source, CLAIM, "TreeDraft 81.2 (+20.0) 95")
    assert [value for _, value in shown(draft)] == ["61.2%", "70.4%", "81.2%"]


def test_two_tables_side_by_side_are_quoted_separately(tmp_path: Path) -> None:
    tables = tables_of(tmp_path, table("lcc", HEAD, ROWS))
    page = (
        "Table 1: Results.\n"
        "  Alpha      61.2  412    Alpha      51.2  402\n"
        "  Beta       70.4  388    Beta       60.4  378\n"
        "  TreeDraft  81.2  95     TreeDraft  71.2  91\n"
    )
    quote = "TreeDraft 81.2 95"
    left = plotted(story(CLAIM, quote), tables, Pages({PAGE: page}), NAME)
    assert left is not None
    assert [value.cite.quote for value in left.values] == [
        *("Alpha  61.2  412", "Beta  70.4  388", "TreeDraft  81.2  95"),
    ]
    swapped = "\n".join(
        "  ".join((line[26:].strip(), line[2:24].strip()))
        for line in page.splitlines()[1:]
    )
    right = plotted(story(CLAIM, quote), tables, Pages({PAGE: swapped}), NAME)
    assert right is not None
    assert right.values[0].cite.quote == "Alpha  61.2  412"
    # 名字和数分属两张表时，这一行不是出处。
    mixed = page.replace(
        "Alpha      61.2  412    Alpha", "Alpha      55.5  402    Beta"
    )
    mixed = mixed.replace("Beta      51.2  402", "Beta      61.2  412")
    assert "Alpha      55.5  402    Beta      61.2  412" in mixed
    assert plotted(story(CLAIM, quote), tables, Pages({PAGE: mixed}), NAME) is None


def test_without_a_direction_the_nearest_are_kept_and_nothing_is_called_best(
    tmp_path: Path,
) -> None:
    values = [912.5, 990.4, 1066.1, 1101.3, 755.5, 1277.7, 1300.1, 1181.2]
    claim = Stat(value="1181.2", label="竞技场得分", note="参数量 207M")
    draft = _many(tmp_path / "unknown", "Arena points", values, claim)
    assert [value for _, value in shown(draft)] == [
        *("990.4", "1066.1", "1101.3", "1277.7", "1300.1", "1181.2"),
    ]
    assert draft is not None
    assert "一共8个，这里画的是和标题说的这个最接近的5个。" in text_of(draft)
    assert "最高" not in text_of(draft)
    # 没有箭头，也认得错误率、FID 越低越好。
    values = [21.2, 20.4, 30.1, 34.0, 22.3, 20.2, 25.5, 19.9]
    claim = Stat(value="19.9", unit="%", label="词错误率", note="参数量 207M")
    draft = _many(tmp_path / "errors", r"WER (\%)", values, claim)
    assert [value for _, value in shown(draft)] == [
        *("21.2%", "20.4%", "22.3%", "20.2%", "25.5%", "19.9%"),
    ]


def test_a_number_written_without_its_zero_has_no_unit(tmp_path: Path) -> None:
    source = table(
        "lcc",
        r"Method & Acc. (\%) & AUC\\",
        r"Alpha & 61.2 & .512\\ Beta & 70.4 & .601\\ TreeDraft & 81.2 & .745\\",
    )
    claim = "准确率达到 81.2%，AUC 从 0.512 升到 0.745。"
    (auc,) = charts(drawn(tmp_path, source, claim, "TreeDraft 81.2 .745 .512"))
    assert (auc.title, auc.unit) == ("AUC", "")
    assert bars(auc) == [("Alpha", 0.512), ("Beta", 0.601), (NAME, 0.745)]


@pytest.mark.parametrize(
    ("rows_", "columns", "same"), [(400, 12, True), (1200, 20, True), (900, 12, False)]
)
def test_a_huge_table_is_given_up_in_time(
    rows_: int, columns: int, *, same: bool
) -> None:
    def cell(row: int) -> str:
        return "81.2" if same else f"{40 + row % 400 / 10:.1f}"

    heads = (Entry("Method"), *(Entry(f"Acc. {n} (%)") for n in range(columns)))
    names = [
        f"Rival {chr(97 + n // 26 % 26)}{chr(97 + n % 26)}{n}" for n in range(rows_)
    ]
    body = [
        (Entry(name), *(Entry(cell(n)) for _ in range(columns)))
        for n, name in enumerate(names)
    ]
    body.append((Entry(NAME), Entry("81.2"), *[Entry("33.3")] * (columns - 1)))
    found = Table("1", (heads,), tuple(body), "Results.")
    pages = Pages({page: printed([found]) for page in range(1, 9)})
    start = time.perf_counter()
    plotted(story(CLAIM, "TreeDraft 81.2 33.3"), [found], pages, NAME)
    assert time.perf_counter() - start < 5  # noqa: PLR2004 -- 留足慢机器的余量，原来要半分钟


@pytest.mark.parametrize("blank", [" ", "\u00a0", "\t"])
def test_a_cell_full_of_blanks_is_read_in_time(blank: str) -> None:
    start = time.perf_counter()
    assert main_number(f"61.2{blank * 5000}x") is None
    found = main_number(f"61.2{blank * 50}(0.3)")
    assert found is not None
    assert found.value == 61.2  # noqa: PLR2004 -- 就是写着的那个数
    assert time.perf_counter() - start < 1


# ---------- 读表 ----------


def test_averages_and_differences_are_not_methods_but_diffusion_models_are(
    tmp_path: Path,
) -> None:
    source = table(
        "lcc",
        HEAD,
        r"DiffusionDraft & 61.2 & 412\\ Improved Draft & 70.4 & 388\\"
        r" TreeDraft & 81.2 & 95\\ \midrule Average & 70.9 & 298\\"
        r" Improvement & 10.8 & 293\\",
    )
    page = (
        "  DiffusionDraft  61.2  412\n  Improved Draft  70.4  388\n"
        "  TreeDraft  81.2  95\n  Average  70.9  298\n  Improvement  10.8  293"
    )
    draft = plot(tmp_path, source, page, CLAIM, "TreeDraft 81.2 95")
    assert [label for label, _ in shown(draft)] == [
        *("DiffusionDraft", "Improved Draft", NAME),
    ]


@pytest.mark.parametrize(
    ("name", "head", "kind", "side"),
    [
        ("准确率", "Acc.", "percent", "higher"),
        ("时延", "Latency (ms)", "time", "lower"),
        ("吞吐量", "tok/s", "", "higher"),
        ("", "WER (%) ↓", "percent", "lower"),
        ("成本增益", "Cost gain", "times", "higher"),
        ("成本", "Cost (%)", "percent", ""),
        ("", "Top-1 err. (%)", "percent", "lower"),
        ("错误率", "Top-1 error (%)", "percent", "lower"),
        ("", "Word error rate (%)", "percent", "lower"),
        ("", "FID", "", "lower"),
        ("", "Speed (ms)", "time", "lower"),
        ("", "Inference speed (s/iter)", "", "lower"),
        ("", "Speed (tok/s)", "", "higher"),
        ("", "Speedup", "times", "higher"),
        ("", "Attack success rate (%)", "percent", ""),
        ("攻击成功率", "ASR", "percent", ""),
        ("", "Accuracy loss", "", ""),
        ("", "Accuracy drop (%)", "percent", ""),
        ("", "Error reduction (%)", "percent", ""),
        ("", "Error detection F1", "", ""),
        ("", "Win/Loss", "", ""),
        ("", "Time saved (h)", "time", ""),
        ("", "Precision (bits)", "", ""),
        ("时延", "Latency reduction", "", ""),
        ("", "Score A", "", ""),
        ("", "Quality ↑ / Cost ↓", "", ""),
    ],
)
def test_which_side_is_better_is_said_only_when_it_is_written(
    name: str, head: str, kind: str, side: str
) -> None:
    assert better(name, head, kind) == side


@pytest.mark.parametrize(
    ("text", "name"),
    [
        ("Ours", NAME),
        ("Ours (w/ tree)", f"{NAME} (w/ tree)"),
        ("Ours-7B", f"{NAME}-7B"),
        ("Our method", NAME),
        ("TreeDraft (Ours)", NAME),
        ("Ours: TreeDraft", NAME),
        ("Alpha (our reproduction)", "Alpha (our reproduction)"),
        ("Our baseline", "Our baseline"),
        ("Beta (our impl.)", "Beta (our impl.)"),
        ("Parkour", "Parkour"),
    ],
)
def test_only_a_standalone_ours_becomes_the_name_of_the_method(
    text: str, name: str
) -> None:
    assert readable_name(Entry(text), NAME) == name


@pytest.mark.parametrize(
    ("claim", "number", "name"),
    [
        ("准确率为 81.2%，成本为 9.2。", "81.2%", "准确率"),
        ("成本从 11.5 降到 9.2，降低 20.1%。", "9.2", "成本"),
        ("时延降低 67%。", "67%", "时延降低"),
        ("成本从 11.5 降到 9.2，降低 20.1%。", "20.1%", ""),
        ("准确率不变，快 3.3 倍。", "3.3 倍", ""),
        ("准确率不变。提高 45%。", "45%", ""),
    ],
    ids=["own", "from to", "a change", "a change of", "another", "another sentence"],
)
def test_a_quantity_goes_by_the_name_the_claim_gives_it(
    claim: str, number: str, name: str
) -> None:
    assert called(claim, numerals(number)[0]) == name


# ---------- 真的 PDF、真的编排 ----------

_LEFT = [
    "We evaluate every method on the same held-out split and",
    "report the mean over three seeds. The proposed selector",
    "keeps the drafter small and still improves the accuracy",
    "of the target on long inputs, which is where most of the",
    "time is spent. Removing it costs several points and does",
    "not make decoding any faster on the hardware we tested.",
    "The remaining gap comes from prompts with rare tokens.",
]
_RIGHT = [
    "Our analysis follows the protocol of earlier studies, but",
    "uses a stricter split so that no document is seen twice.",
    "Table 1 shows that the selector helps on both measures.",
    "We also vary the number of drafts from one to sixteen and",
    "find that the gains level off after eight drafts, because",
    "the verifier rejects most of the later ones. The appendix",
    "lists every setting together with the prompts we used, and",
    "the scripts that reproduce each figure from the raw logs.",
]


@pytest.mark.integration
@pytest.mark.skipif(not shutil.which("pdftotext"), reason="没有装 pdftotext")
@pytest.mark.asyncio
async def test_a_table_in_one_of_two_columns_is_found_row_by_row(
    tmp_path: Path,
) -> None:
    rows = [
        ("Method", "Acc. (%)", "Latency (ms)"),
        ("Alpha [12]", "61.2", "412"),
        ("Beta [3]", "70.4", "388"),
        ("TreeDraft (Ours)", "81.2", "95"),
    ]
    pdf = tmp_path / "paper.pdf"
    pdf.write_bytes(two_columns(rows, _LEFT, _RIGHT))
    pages, _ = await read_pages(pdf)
    tables = tables_of(tmp_path, table("lcc", HEAD, BODY))
    draft = plotted(story(CLAIM, QUOTE, page=1), tables, Pages(pages), NAME)
    assert shown(draft) == [("Alpha", "61.2%"), ("Beta", "70.4%"), (NAME, "81.2%")]
    assert draft is not None
    assert draft.values[0].cite.quote == "Alpha [12]  61.2  412"


@pytest.mark.asyncio
async def test_a_story_goes_out_even_when_its_chart_cannot_be_made(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    desk = desk_of(told(CLAIM, QUOTE))
    draft, pages = story(CLAIM, QUOTE), {"task:a": Pages({PAGE: PRINTED})}
    originals = Originals(None)  # ty: ignore[invalid-argument-type] -- 表格由替身给出
    found = tables_of(tmp_path, table("lcc", HEAD, BODY))

    async def tables(*_args: object) -> object:
        return found

    async def broken(*_args: object) -> object:
        msg = "secret words of the paper"
        raise RuntimeError(msg)

    monkeypatch.setattr(Originals, "tables", tables)
    good = await charted(originals, desk, draft, pages)
    assert [value.shown for value in good.values] == ["61.2%", "70.4%", "81.2%"]
    # 原来那则没有被改动。
    assert (draft.values, len(iter_cites(draft.blocks))) == ([], 1)
    assert await charted(originals, desk, draft, {}) is draft

    monkeypatch.setattr(Originals, "tables", broken)
    assert await charted(originals, desk, draft, pages) is draft
    assert "RuntimeError" in caplog.text
    assert "secret" not in caplog.text


def test_cover_quotes_follow_their_page_when_a_paper_is_typeset_again(
    tmp_path: Path,
) -> None:
    desk = desk_of(told(CLAIM, QUOTE))
    draft = plot(tmp_path, table("lcc", HEAD, BODY), PRINTED, CLAIM, QUOTE)
    assert draft is not None
    filed = file(desk, draft)
    issue = SimpleNamespace(stories=[filed])
    repage(issue, desk.corpus, {"task:a": Pages({9: PRINTED})})  # ty: ignore[invalid-argument-type] -- 只用到故事
    assert {value.cite.page for value in filed.values} == {9}


def test_what_the_chart_adds_to_the_text_is_backed_by_its_quotes(
    tmp_path: Path,
) -> None:
    draft = plot(tmp_path, table("lcc", HEAD, BODY), PRINTED, CLAIM, QUOTE)
    assert draft is not None
    added = draft.blocks[1]
    assert isinstance(added, ProseBlock)
    for cite in added.cites:
        assert numerals(cite.quote)
        assert cite.numbers
    assert block_of(draft, ProseBlock) is draft.blocks[0]


def test_the_sample_issue_draws_its_number_as_the_server_would() -> None:
    path = Path(__file__).parents[2] / "web/fixtures/explore/today.json"
    issue = TodayState.model_validate_json(path.read_text(encoding="utf-8")).edition
    assert issue is not None
    (sample,) = (story for story in issue.stories if story.format == "number")
    assert [value.shown for value in sample.values if value.lead] == [sample.title]
    assert sample.beside is not None
    assert len(sample.beside.values) == len(sample.values)
    assert all(
        cite.found and cite.numbers and cite.page
        for cite in iter_cites([*sample.values, *sample.blocks])
    )
