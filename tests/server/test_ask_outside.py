"""提问用到的库外论文：读者自己带来的和查 arXiv 找来的，都只看摘要。"""

from __future__ import annotations

from functools import partial
from http import HTTPStatus
from typing import TYPE_CHECKING, Any

import pytest
from ask_kit import (
    DRAFT,
    ENDING,
    LITE,
    URL,
    Arxiv,
    Assistant,
    ask,
    plan_line,
    post,
    read,
    settle,
    shelve,
)
from conftest import store_call

if TYPE_CHECKING:
    from starlette.testclient import TestClient

MERGE = ("2612.00001", "Token Merging for Long Videos", "2026-12-01")
PAPERS = (MERGE, ("2605.00000", LITE, "2026-05-01"))
ABOUT = "Merging tokens before the encoder halves the latency of long videos."
OUTSIDE = "arxiv:2612.00001"
SAYS_SO = {"type": "prose", "text": "论文1 称时延减半。[E1]"}


@pytest.fixture
def assistant(monkeypatch: pytest.MonkeyPatch) -> Assistant:
    return Assistant(monkeypatch)


@pytest.fixture
def keys(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    return shelve(client, monkeypatch)


def _labels(turn: dict[str, Any]) -> list[tuple[str, str]]:
    return [(step["label"], step["state"]) for step in turn["steps"]]


class TestBroughtByTheReader:
    def test_it_is_answered_from_its_abstract_and_says_so(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        arxiv = Arxiv(client, MERGE, about=ABOUT)
        assistant.plan = [plan_line()]
        assistant.blocks = [SAYS_SO, ENDING]
        thread = ask(client, "它为什么能减半？", scope=[f"{OUTSIDE}v2"])
        assert thread["scope"] == [OUTSIDE]
        turn = settle(client, thread["id"])
        assert (turn["status"], turn["missing"]) == ("done", [])
        assert _labels(turn)[0] == ("1篇库外论文只看了摘要", "done")
        assert turn["steps"][0]["detail"] == "《Token Merging for Long Videos》"
        (cite,) = turn["blocks"][0]["cites"]
        assert (cite["paper"], cite["page"], cite["quote"]) == (OUTSIDE, None, ABOUT)
        assert read(client, thread["id"])["papers"].keys() == {OUTSIDE}
        # 只限定了库外论文时，不拿库里的论文来凑。
        (planning,), (writing,) = assistant.heard("plan"), assistant.heard("write")
        assert not any(title in planning for title in keys)
        assert "库外，只有摘要" in planning
        assert "只有摘要，是读者选的库外论文" in writing
        assert assistant.heard("read") == []
        # 发出去的只有编号。
        (query,) = arxiv.queries
        assert "id_list=2612.00001" in query
        assert "减半" not in query

    def test_typesetting_commands_are_left_out_of_what_is_quoted(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        about = (
            r"FastVID \emph{prunes} $\textbf{90.3%}$ of the tokens at $8\times$ speed."
        )
        Arxiv(client, MERGE, about=about)
        assistant.plan = [plan_line()]
        assistant.blocks = [{"type": "prose", "text": "剪掉90.3%。[E1]"}, ENDING]
        thread = ask(client, "剪掉多少？", scope=[OUTSIDE])["id"]
        (cite,) = settle(client, thread)["blocks"][0]["cites"]
        assert cite["quote"] == "FastVID prunes 90.3% of the tokens at 8× speed."

    def test_it_stands_beside_the_papers_of_the_library(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        Arxiv(client, MERGE, about=ABOUT)
        assistant.plan = [plan_line(DRAFT)]
        thread = ask(client, "两篇差在哪？", scope=[OUTSIDE, keys[DRAFT]])
        turn = settle(client, thread["id"])
        assert ("按你选的2篇回答", "done") in _labels(turn)
        assert read(client, thread["id"])["scope"] == [OUTSIDE, keys[DRAFT]]
        (reading,) = assistant.heard("read")
        assert f"标题：{DRAFT}" in reading
        (writing,) = assistant.heard("write")
        assert ABOUT in writing
        assert "Acceptance rises" in writing
        assert LITE not in writing

    def test_one_that_is_in_the_library_after_all_is_read_in_full(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        arxiv = Arxiv(client, *PAPERS)
        thread = ask(client, "它快多少？", scope=["arxiv:2605.00000"])
        assert thread["scope"] == [keys[LITE]]
        settle(client, thread["id"])
        assert len(assistant.heard("read")) == 1
        assert arxiv.queries == []

    def test_one_that_cannot_be_fetched_is_named_and_the_rest_is_used(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        Arxiv(client, reachable=False)
        scope = [OUTSIDE, keys[DRAFT], "task:gone"]
        thread = ask(client, "两篇差在哪？", scope=scope)
        assert thread["turns"][0]["missing"] == ["task:gone"]
        turn = settle(client, thread["id"])
        assert turn["status"] == "done"
        assert turn["missing"] == ["task:gone", OUTSIDE]
        first = turn["steps"][0]
        assert first["state"] == "error"
        assert first["detail"] == "没取到arXiv:2612.00001，这次没有用上"
        assert ("按你选的1篇回答", "done") in _labels(turn)
        assert LITE not in assistant.heard("write")[0]

    def test_without_a_single_abstract_it_waits_for_a_connection(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        Arxiv(client, reachable=False)
        assistant.plan = [plan_line()]
        assistant.blocks = [SAYS_SO, ENDING]
        thread = ask(client, "它为什么能减半？", scope=[OUTSIDE])["id"]
        turn = settle(client, thread)
        assert (turn["status"], turn["missing"]) == ("error", [OUTSIDE])
        assert "联网后可以接着答" in turn["error"]
        assert assistant.prompts == []
        Arxiv(client, MERGE, about=ABOUT)
        post(client, f"/{thread}/resume")
        turn = settle(client, thread)
        assert (turn["status"], turn["missing"]) == ("done", [])

    def test_a_key_that_names_no_paper_is_refused(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys, assistant
        body = {"question": "它有多快？", "scope": ["arxiv:not-a-paper"]}
        assert client.post(URL, json=body).status_code == HTTPStatus.BAD_REQUEST

    def test_it_stays_at_hand_while_the_talk_is_about_it(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        arxiv = Arxiv(client, MERGE, about=ABOUT)
        assistant.plan = [plan_line()]
        assistant.blocks = [SAYS_SO, ENDING]
        thread = ask(client, "它为什么能减半？", scope=[OUTSIDE])["id"]
        settle(client, thread)
        assistant.plan = [plan_line(LITE)]
        told = []
        for question, answer in (
            ("和我库里的比呢？", "库外那篇也减半。[E2]"),
            ("那准确率呢？", "库里的更准。[E1]"),
            ("训练要多少卡？", "没有提到。"),
        ):
            assistant.blocks = [{"type": "prose", "text": answer}, ENDING]
            ask(client, question, thread_id=thread)
            assert settle(client, thread)["status"] == "done"
            told.append(ABOUT in assistant.heard("write")[-1])
        assert told == [True, True, False]
        assert len(arxiv.queries) == 1


class TestSearching:
    def test_new_papers_speak_only_from_their_abstracts(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        arxiv = Arxiv(client, *PAPERS, about=ABOUT)
        assistant.plan = [plan_line(LITE, search=("video token compression",))]
        assistant.blocks = [{"type": "prose", "text": "论文2 也这么做。[E2]"}]
        thread = ask(client, "还有谁让视频编码更快？")["id"]
        turn = settle(client, thread)
        (block,) = turn["blocks"]
        (cite,) = block["cites"]
        assert (cite["paper"], cite["page"]) == ("arxiv:2612.00001", None)
        assert cite["quote"] == ABOUT
        assert "论文2" not in block["text"]
        assert "只有摘要" in assistant.heard("write")[0]
        assert "arxiv:2605.00000" not in assistant.heard("write")[0]
        papers = read(client, thread)["papers"]
        assert papers.keys() == {keys[LITE], "arxiv:2612.00001"}
        assert len(arxiv.queries) == 1

    def test_nothing_private_goes_out_with_the_search(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        store, task = client.app.state.store, keys[LITE].removeprefix("task:")
        store_call(
            client,
            partial(store.tasks.update_fields, task, source_name="kestrel-draft.pdf"),
        )
        store_call(
            client, partial(store.library.create, "local", "Orion 项目", [keys[LITE]])
        )
        arxiv = Arxiv(client, *PAPERS, about=ABOUT)
        assistant.plan = [plan_line(LITE)]
        question = "Does FrameLite help our falcon product ship long videos sooner?"
        thread = ask(client, question)["id"]
        settle(client, thread)
        leaks = [
            "FrameLite latency",
            "faster video encoding framelite",
            "kestrel video draft",
            "orion video encoder",
            "falcon video product",
            "ship long videos sooner",
        ]
        assistant.plan = [plan_line(LITE, search=(*leaks, "video token compression"))]
        ask(client, "还有别的办法吗？", thread_id=thread)
        settle(client, thread)
        (query,) = (query.lower() for query in arxiv.queries)
        assert "video token compression" in query
        private = (
            "framelite kestrel orion falcon product ship sooner second drafts 项目"
        )
        assert [word for word in private.split() if word in query] == []

    def test_ordinary_words_of_records_fetched_before_may_go_out(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        arxiv = Arxiv(client, *PAPERS, about=ABOUT)
        assistant.plan = [plan_line(LITE, search=("encoder latency",))]
        settle(client, ask(client, "它为什么快？")["id"])
        assert arxiv.queries == []
        settle(client, ask(client, "这篇呢？", scope=[OUTSIDE], web=False)["id"])
        settle(client, ask(client, "它为什么快？")["id"])
        assert "encoder latency" in arxiv.queries[-1]

    def test_no_connection_still_gives_an_answer_from_the_library(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        Arxiv(client, reachable=False)
        assistant.plan = [plan_line(LITE, search=("video token compression",))]
        turn = settle(client, ask(client, "还有谁更快？")["id"])
        assert turn["status"] == "done"
        (failed,) = [step for step in turn["steps"] if step["state"] == "error"]
        assert failed["detail"] == "没有查成，只用库里的论文回答"

    def test_it_is_not_asked_when_the_reader_turned_it_off(
        self, client: TestClient, keys: dict[str, str], assistant: Assistant
    ) -> None:
        del keys
        arxiv = Arxiv(client, *PAPERS)
        assistant.plan = [plan_line(LITE, search=("video token compression",))]
        settle(client, ask(client, "还有谁更快？", web=False)["id"])
        assert arxiv.queries == []

    def test_an_empty_library_is_answered_from_new_papers_alone(
        self, client: TestClient, assistant: Assistant
    ) -> None:
        Arxiv(client, MERGE, about=ABOUT)
        assistant.plan = [plan_line(search=("video token compression",))]
        turn = settle(client, ask(client, "怎么让视频编码更快？")["id"])
        assert turn["status"] == "done"
        assert turn["steps"][0]["label"] == "论文库还是空的，到arXiv上找"
        assert turn["blocks"][0]["cites"][0]["paper"] == "arxiv:2612.00001"

    def test_an_empty_library_without_a_search_says_what_to_do(
        self, client: TestClient, assistant: Assistant
    ) -> None:
        turn = settle(client, ask(client, "怎么更快？", web=False)["id"])
        assert turn["status"] == "error"
        assert "论文库还是空的" in turn["error"]
        assert assistant.prompts == []
