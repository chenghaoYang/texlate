"""围着选中的几篇问：只讲它们，每一问单独拿出来也读得懂。"""

from __future__ import annotations

from http import HTTPStatus
from typing import TYPE_CHECKING, Any

import pytest
from ask_kit import DRAFT, LITE, URL, Arxiv, shelve
from explore_library import NOW, Shelf, library, outside, paper, reading, reference

from texlate.server.explore.suggest import suggestions_about

if TYPE_CHECKING:
    from starlette.testclient import TestClient

    from texlate.server.explore.corpus import Corpus
    from texlate.server.schemas.explore import PaperCard

LEFT = ("批量改成1以后还快吗？", "Drafty在代码上也一样吗？")
MERGE = outside("2612.00001", "Mergey: Guess and Merge", "spec")
#: 前三篇都讲投机解码
TITLES = {
    "task:a": "Drafty: Cheap Drafts",
    "task:b": "Guessy: No Drafts",
    "task:c": "Phoney: Drafts on Phones",
    "task:d": "Birdy: Migration",
}


def _corpus() -> Corpus:
    cites = (reference(MERGE.title, MERGE.arxiv_id),)
    return library(
        paper(
            "a",
            TITLES["task:a"],
            "spec",
            reading=reading(followups=LEFT, limitations=()),
            opened=NOW,
        ),
        paper("b", TITLES["task:b"], "spec", opened=NOW),
        paper("c", TITLES["task:c"], "spec", refs=cites),
        paper("d", TITLES["task:d"], "bird"),
        groups={},
    )


def _cards(corpus: Corpus, *keys: str) -> list[PaperCard]:
    return [corpus.papers[key].card for key in keys]


def _name(title: str) -> str:
    return title.partition(":")[0]


def test_one_paper_starts_from_what_its_reading_left_open() -> None:
    """接着和最接近的比，最后才是谁都能问的；没提到论文的，把名字写在前面。"""
    corpus = _corpus()
    found = suggestions_about(corpus, _cards(corpus, "task:a"), ())
    first, second, *rest = [each.question for each in found]
    assert (first, second) == (f"Drafty：{LEFT[0]}", LEFT[1])
    pairs = [{*each.papers} for each in found if len(each.papers) > 1]
    assert pairs == [{"task:a", "task:b"}, {"task:a", "task:c"}]
    assert rest[-1] == "Drafty最重要的结论，靠哪个实验撑着？"
    assert all("Drafty" in question for question in rest)


def test_what_was_asked_or_read_side_by_side_is_not_offered_again() -> None:
    corpus = _corpus()
    chosen = _cards(corpus, "task:a")
    first = suggestions_about(corpus, chosen, ())[0].question
    read = frozenset({"task:a", "task:b"})
    found = suggestions_about(corpus, chosen, {first}, {read})
    assert first not in [each.question for each in found]
    assert [*read] not in [sorted(each.papers) for each in found]
    assert ["task:a", "task:c"] in [each.papers for each in found]


def test_a_paper_like_no_other_is_still_worth_a_question() -> None:
    """没有精读、也没有相近的，就问从哪读起、结论靠什么。"""
    corpus = _corpus()
    found = suggestions_about(corpus, _cards(corpus, "task:d"), ())
    assert [each.papers for each in found] == [["task:d"], ["task:d"]]
    assert all("Birdy" in each.question for each in found)


def test_a_paper_outside_is_compared_with_the_one_that_cites_it() -> None:
    """它自己只有摘要，就问摘要里有哪些依据，不问实验。"""
    corpus = _corpus()
    material = Shelf([MERGE]).material(corpus)
    found = suggestions_about(corpus, [MERGE], (), (), material)
    versus, alone, other = found
    assert versus.papers == [MERGE.key, "task:c"]
    assert alone.papers == [MERGE.key]
    assert "摘要" in alone.question
    assert other.papers[0] == MERGE.key
    assert all("Mergey" in each.question for each in found)
    assert not any("实验" in each.question for each in found)


def test_a_name_too_long_for_a_reason_does_not_hide_the_closest_paper() -> None:
    """英文题目常常长得写不进推荐理由，比的还是引用了它的那篇。"""
    long = "Careful Drafting Strategies for Every Decoder on Every Machine"
    cites = (reference(MERGE.title, MERGE.arxiv_id),)
    corpus = library(
        paper("near", "Guessy: No Drafts", "spec"),
        paper("cites", long, "spec", refs=cites),
        groups={},
        lang="en",
    )
    material = Shelf([MERGE]).material(corpus)
    first, *_ = suggestions_about(corpus, [MERGE], (), (), material)
    assert first.papers == [MERGE.key, "task:cites"]


@pytest.mark.parametrize(
    ("keys", "words"),
    [
        (("task:a", "task:b"), "都谈到投机解码，做法差在哪"),
        (("task:a", "task:b", "task:c"), "都谈到投机解码，做法差在哪"),
        (("task:a", "task:d"), "有什么关系"),
    ],
    ids=["两篇", "三篇", "不相干的两篇"],
)
def test_several_papers_are_asked_about_together(
    keys: tuple[str, ...], words: str
) -> None:
    """特意选在一起的，以前一起读过也照样给；不相干的不问哪种更好。"""
    corpus = _corpus()
    found = suggestions_about(corpus, _cards(corpus, *keys), (), {frozenset(keys)})
    assert found[0].papers == [*keys]
    assert words in found[0].question
    for each in found:
        assert len(each.papers) > 1
        assert {*each.papers} <= {*keys}
        assert all(_name(TITLES[key]) in each.question for key in each.papers)
    asked = {each.question for each in found}
    again = suggestions_about(corpus, _cards(corpus, *keys), asked)
    assert not asked & {each.question for each in again}


def test_numbers_are_compared_only_where_the_tables_are_at_hand() -> None:
    """库外的只有摘要，不请人拿它的数去比。"""
    corpus = _corpus()
    [inside] = _cards(corpus, "task:a")
    both = suggestions_about(corpus, [inside, *_cards(corpus, "task:b")], ())
    mixed = suggestions_about(corpus, [inside, MERGE], ())
    assert any("报告的数" in each.question for each in both)
    assert mixed
    assert not any("报告的数" in each.question for each in mixed)


class TestOverHttp:
    """接口怎么认出选的是哪几篇，又带回哪些名片。"""

    @pytest.fixture
    def keys(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> dict[str, str]:
        return shelve(client, monkeypatch)

    def _ideas(self, client: TestClient, *scope: str) -> dict[str, Any]:
        response = client.get(f"{URL}/suggestions", params={"scope": [*scope]})
        assert response.status_code == HTTPStatus.OK, response.text
        return response.json()

    def test_every_paper_named_comes_with_its_card(
        self, client: TestClient, keys: dict[str, str]
    ) -> None:
        """库外的用已经存下的名片，不再联网；认不出的键跳过。"""
        arxiv = Arxiv(client, (MERGE.arxiv_id, MERGE.title, "2026-12-01"), about="Ha.")
        client.portal.call(client.app.state.explore_sources.lookup, [MERGE.key])
        asked = len(arxiv.queries)
        found = self._ideas(client, f"{MERGE.key}v2", "task:gone", "nonsense")
        assert found["suggestions"]
        assert all(MERGE.key in each["papers"] for each in found["suggestions"])
        named = {key for each in found["suggestions"] for key in each["papers"]}
        assert found["papers"].keys() == named
        both = self._ideas(client, MERGE.key, keys[LITE])
        assert both["papers"].keys() == {MERGE.key, keys[LITE]}
        assert len(arxiv.queries) == asked

    def test_one_already_in_the_library_is_that_paper(
        self, client: TestClient, keys: dict[str, str]
    ) -> None:
        found = self._ideas(client, "arxiv:2605.00001")
        assert found == self._ideas(client, keys[DRAFT])
        assert found["suggestions"][0]["papers"][0] == keys[DRAFT]

    def test_papers_nobody_knows_leave_nothing_to_ask(
        self, client: TestClient, keys: dict[str, str]
    ) -> None:
        del keys
        Arxiv(client, reachable=False)
        assert self._ideas(client, "task:gone", MERGE.key) == {
            "suggestions": [],
            "papers": {},
        }

    def test_without_a_choice_it_is_about_the_whole_library(
        self, client: TestClient, keys: dict[str, str]
    ) -> None:
        del keys
        everything = client.get(URL).json()
        found = self._ideas(client)
        assert found["suggestions"]
        assert found == {key: everything[key] for key in found}

    def test_no_more_papers_than_a_question_takes(self, client: TestClient) -> None:
        scope = [f"task:{number}" for number in range(13)]
        response = client.get(f"{URL}/suggestions", params={"scope": scope})
        assert response.status_code == HTTPStatus.BAD_REQUEST
