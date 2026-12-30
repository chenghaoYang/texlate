"""实测值点得回原文：引文差一句时放宽，漏了出处时补上，找不到或配反时不硬配。"""

from __future__ import annotations

import pytest

from texlate.server.evidence import TABLES, Pages
from texlate.server.explore.blockio import Sources, check_block
from texlate.server.explore.numerals import measured
from texlate.server.schemas.blocks import Block, Cite, iter_cites

DRAFT, VIDEO = "task:draft", "task:video"
WARM = "Text-only warm-up gains 1.07% over the baseline."
BOTH = "Warming up with images too adds 3.05% in total."
ROW = "32  64K  0.710  0.983"
PAGE = f"""Table 4 compares the
variants. {WARM} {BOTH} We keep it.

      51.2% union    35.5% union    16.0% union
  B     L     dense    sparse
  {ROW}
  32  128K  1.398  1.830
"""
FAR = "The run took 9.5 days."
TEACHER, STUDENT = "Teacher  4.3  61.2", "Student (ours)  0.3  65.7"
RESULTS = f"""Table 2 lists the results.
Method  Latency  FID
{TEACHER}
{STUDENT}
Both run on the same machine.
"""
SPEED = "The student encodes 256 frames in 204.0 ms."


def numbered(**evidence: tuple[str, int, str]) -> Sources:
    cites = {
        code: Cite(paper=paper, page=page, quote=quote, found=True)
        for code, (paper, page, quote) in evidence.items()
    }
    filler = "Nothing to see in this sentence at all. " * 20
    pages = Pages({4: PAGE, 5: f"{WARM} {filler}{FAR}"})
    return Sources(papers={DRAFT: pages}, evidence=cites, strict=True)


SOURCES = numbered(
    E1=(DRAFT, 4, WARM),
    E2=(DRAFT, 4, ROW),
    E3=(DRAFT, 5, WARM),
    E4=(VIDEO, 8, SPEED),
    E5=(DRAFT, 6, "Training costs 128.2 GPU hours."),
)


def written(sources: Sources = SOURCES, **record: object) -> Block:
    found = check_block(record, sources).block
    assert found is not None
    return found


def prose(text: str, sources: Sources = SOURCES) -> tuple[str, list[Cite]]:
    block = written(sources, type="prose", text=text)
    return block.text, block.cites


def test_a_quote_grows_to_the_next_sentence_that_has_the_number() -> None:
    """放宽到句末为止，原来那句还在，仍然是这一页上的原文。"""
    text, [cite] = prose("图文一起预热多 3.05%[E1]。")
    assert text == "图文一起预热多 3.05%[1]。"
    assert cite.quote == f"{WARM} {BOTH}"
    assert (cite.page, cite.numbers) == (4, True)
    assert Pages({4: PAGE}).locate(cite.quote, cite.page) == cite.page


def test_a_table_row_grows_up_to_the_header_that_has_the_number() -> None:
    [cite] = iter_cites(
        written(type="papers", items=[
            {"paper": DRAFT, "reason": "稀疏到 35.5% 时更慢", "cite": "E2"},
        ])
    )  # fmt: skip
    assert cite.quote.startswith("51.2% union 35.5% union")
    assert cite.quote.endswith("0.710 0.983")
    assert cite.numbers


def test_a_chart_value_moves_to_the_passage_that_states_it() -> None:
    """图里的数只能有一处出处：配错了页，就换成同一篇里写着它的那一处。"""
    warm = {"label": "预热", "value": 1.07, "cite": "E1"}
    cost = {"label": "训练", "value": 128.2, "cite": "E1"}
    block = written(type="bars", title="代价", items=[warm, cost])
    assert [item.value for item in block.items] == [1.07, 128.2]
    assert [cite.page for cite in iter_cites(block)] == [4, 6]


def test_a_source_that_states_part_of_the_text_is_not_given_up_for_another() -> None:
    """换过去只会丢掉原来写着的那个数，不换。"""
    pick = {"paper": DRAFT, "reason": "多 1.07%，要 128.2 GPU 时", "cite": "E1"}
    [cite] = iter_cites(written(type="papers", items=[pick]))
    assert (cite.page, cite.quote, cite.numbers) == (4, WARM, False)


def test_a_number_too_far_from_the_quote_is_left_unconfirmed() -> None:
    """同一页却隔着大半页，不算这句话的依据。"""
    _, [cite] = prose("训练 9.52 天[E3]。")
    assert (cite.quote, cite.numbers) == (WARM, False)


def test_a_quote_never_runs_into_the_list_of_table_rows() -> None:
    """分栏的页在页末另列表格各行，前面那行说明不是原文。"""
    page = f"{WARM}\n{TABLES}\n{ROW}"
    cite = Cite(paper=DRAFT, page=4, quote=WARM, found=True)
    sources = Sources({DRAFT: Pages({4: page})}, evidence={"E1": cite}, strict=True)
    _, [cite] = prose("稠密时要 0.983 秒[E1]。", sources)
    assert (cite.quote, cite.numbers) == (WARM, False)


@pytest.fixture(params=["  ", " ", "\n"], ids=["分列", "空一格", "一格一行"])
def results(request: pytest.FixtureRequest) -> Sources:
    """一张两行的表，提取出来有三种样子；E1 是教师那行，E2 是学生那行。"""
    cites = {
        code: Cite(paper=DRAFT, page=2, quote=" ".join(row.split()), found=True)
        for code, row in (("E1", TEACHER), ("E2", STUDENT))
    }
    page = RESULTS.replace("  ", request.param)
    return Sources({DRAFT: Pages({2: page})}, evidence=cites, strict=True)


def test_a_row_is_not_backed_by_another_row(results: Sources) -> None:
    """学生配了教师的数，多半是写错了：不把教师那行包进引文，也不换过去。"""
    text, [cite] = prose("学生的 FID 是 61.2[E2]。", results)
    assert text == "学生的 FID 是 61.2[1]。"
    assert (cite.quote, cite.numbers) == ("Student (ours) 0.3 65.7", False)
    student = {"label": "学生", "value": 61.2, "cite": "E2"}
    teacher = {"label": "教师", "value": 65.7, "cite": "E1"}
    block = written(results, type="bars", title="FID", items=[student, teacher])
    assert [item.value for item in block.items] == [61.2, 65.7]
    assert [(cite.quote, cite.numbers) for cite in iter_cites(block)] == [
        ("Student (ours) 0.3 65.7", False),
        ("Teacher 4.3 61.2", False),
    ]


@pytest.mark.parametrize("quoted", [("E1", "E2"), ("E2", "E1")], ids=["对", "反"])
def test_a_bar_that_quotes_the_row_of_another_bar_is_not_confirmed(
    results: Sources, quoted: tuple[str, str]
) -> None:
    """数写在引文里，对象却是反的；两行都在图里，看得出来。"""
    values = {"E1": 61.2, "E2": 65.7}
    bars = [
        {"label": label, "value": values[code], "cite": code}
        for label, code in zip(("Teacher", "Student"), quoted, strict=True)
    ]
    block = written(results, type="bars", title="FID", items=bars)
    right = quoted == ("E1", "E2")
    assert [cite.numbers for cite in iter_cites(block)] == [right, right]


def test_another_passage_of_the_same_paper_is_added_when_it_has_the_number() -> None:
    """两处合起来写全了这句话里的数，都算核对过。"""
    text, cites = prose("只用文字多 1.07%，训练要 128.2 GPU 时[E1]。")
    assert text == "只用文字多 1.07%，训练要 128.2 GPU 时[1][2]。"
    assert [(cite.page, cite.numbers) for cite in cites] == [(4, True), (6, True)]


def test_a_measured_value_without_a_source_gets_the_only_passage_that_has_it() -> None:
    text, [cite] = prose("编码只要 204.0 ms。这样更省。")
    assert text == "编码只要 204.0 ms[1]。这样更省。"
    assert (cite.paper, cite.numbers) == (VIDEO, True)


def test_values_from_two_passages_of_one_paper_bring_both() -> None:
    """两处合起来写全了才算；长度 2048 这样的条件常印在别处，不强求。"""
    text, cites = prose("长度 2048 时多 1.07%，要 128.2 GPU 时。")
    assert text == "长度 2048 时多 1.07%，要 128.2 GPU 时[1][2]。"
    assert [(cite.page, cite.quote) for cite in cites] == [
        (4, WARM),
        (6, "Training costs 128.2 GPU hours."),
    ]


@pytest.mark.parametrize("text", ["另一篇报告了 77.7 ms", "多 1.07%，要 77.7 天"])
def test_a_result_nobody_wrote_is_marked_as_not_found(text: str) -> None:
    """不让读者以为它有依据，也不悄悄删掉这句话。"""
    marked, cites = prose(f"{text}。还有 88.8 分的。")
    assert marked == f"{text}[1]。还有 88.8 分的[1]。"
    assert cites == [Cite()]


@pytest.mark.parametrize(
    "text",
    [
        "要扩到 256 帧就选它。",
        "推断：204.0 ms 主要花在编码上。",
        "由此推算各步的贡献：去掉预热掉 2.85 分，去掉图文掉 1.98 分。",
    ],
)
def test_a_common_number_or_a_guess_gets_no_source(text: str) -> None:
    """孤零零一个 256 说不出是哪一处；助手自己推算的本来就没有出处。"""
    assert prose(text) == (text, [])


def test_only_the_rest_of_the_sentence_counts_as_worked_out() -> None:
    """“推算”管到这一句完，中间隔着角标也一样；下一句照旧要有出处。"""
    text, cites = prose(
        "推算下来多 1.07%[E1]，合 77.7 ms；另加 6.66 天。其余 88.8 分。"
    )
    assert text == "推算下来多 1.07%[1]，合 77.7 ms；另加 6.66 天。其余 88.8 分[2]。"
    assert [cite.found for cite in cites] == [True, False]


def test_two_papers_with_the_same_number_leave_the_sentence_without_a_source() -> None:
    """说不准是哪一篇，就不替助手选；紧挨着的一句引了其中一处，说的就是它。"""
    sources = numbered(E1=(DRAFT, 4, SPEED), E2=(VIDEO, 8, SPEED))
    assert prose("编码只要 204.0 ms。", sources) == ("编码只要 204.0 ms。", [])
    text, [cite] = prose("编码只要 204.0 ms。这样更省[E2]。", sources)
    assert text == "编码只要 204.0 ms[1]。这样更省[1]。"
    assert cite.paper == VIDEO


FALLS = "Recurring everywhere drops the speedup from 2.05x to 1.90x."
RISES = "Recurring only where it hesitates lifts the speedup to 2.26x."
CHANCE = "Drafts of 2.05 tokens are accepted at 1.90 tokens per step."


@pytest.mark.parametrize("marks", ["[E2][E3]", "[E3][E2]"])
def test_a_sentence_without_a_source_first_looks_at_what_its_neighbours_cite(
    marks: str,
) -> None:
    """几句的出处一起写在最后，前一句用的就在里面；更早的摘录里有同样的数，多半是碰巧。"""
    sources = numbered(
        E1=(DRAFT, 2, CHANCE), E2=(DRAFT, 9, FALLS), E3=(DRAFT, 9, RISES)
    )
    first, second = "处处再算，2.05× 掉到 1.90×", "只在犹豫处再算，升到 2.26×"
    text, cites = prose(f"{first}。{second}{marks}。", sources)
    place = 1 if marks == "[E2][E3]" else 2
    assert text == f"{first}[{place}]。{second}[1][2]。"
    assert {cite.quote for cite in cites} == {FALLS, RISES}


@pytest.mark.parametrize(
    ("text", "values"),
    [
        ("高 3.05%", [3.05]),
        ("从 1,536 个减到 85.0 个", [1536, 85]),
        ("快 7.9 分，省 35%", []),
        ("2026 年训了 1000 步", []),
        ("EAGLE-3.12 和 Qwen2.55", []),
    ],
)
def test_only_precise_values_count_as_measured(text: str, values: list[float]) -> None:
    assert [number.value for number in measured(text)] == values
