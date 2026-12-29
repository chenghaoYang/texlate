// 搜论文：先列自己库里的，再列 alphaXiv 上的。

import {
    batch,
    createEffect,
    createMemo,
    createSignal,
    For,
    Match,
    onCleanup,
    Show,
    Switch,
} from "solid-js";
import type { PaperCard } from "../../api/client";
import { canonArxivKey, parseArxivId } from "../../arxivId";
import { createDebouncedAxSearch } from "../../arxivSearch";
import { searchWords } from "../../library";
import { cardOf } from "../../library/card";
import { entriesOf } from "../../library/entries";
import { matchesText, textOf } from "../../library/filters";
import { groupOf, paperOf } from "../../library/shelf";
import PaperLockup from "../../paper/PaperLockup";
import { navigate } from "../../router";
import { taskStore } from "../../stores/tasks";
import { ui } from "../../ui/strings";
import Title from "../../ui/Title";
import { query } from "./chart";
import { Tail } from "./Entry";
import { dayOf, s } from "./strings";

/** 自己库里的最多列这么多，再多就把别处的挤到看不见的地方 */
const MOST_OWN = 4;
const CHINESE = /[\u3000-\u9fff\uff00-\uffef]+/g;

/**
 * 拿去别处搜的词。那边的题目都是英文，用中文搜出来的不相干，所以中英混着写时只取英文；
 * 只有中文，或只有一个字母时为空
 */
export function termsOf(typed: string): string {
    const words = typed.replace(CHINESE, " ").trim();
    const enough = /[a-z]/i.test(words) && /[a-z\d]{2}/i.test(words);
    return enough || parseArxivId(words) ? words : "";
}

function List(props: { title: string; papers: PaperCard[]; all?: () => void }) {
    return (
        <section class="charts-found">
            <header class="ui-shelf-head">
                <h2>{props.title}</h2>
                <Show when={props.all}>
                    <button
                        type="button"
                        class="ui-link"
                        onClick={() => props.all?.()}
                    >
                        {ui.all}
                    </button>
                </Show>
            </header>
            <div class="charts-rows">
                <For each={props.papers}>
                    {(paper) => (
                        <PaperLockup
                            class="charts-entry"
                            paper={paper}
                            end={
                                <Tail
                                    paper={paper}
                                    fact={dayOf(paper.published)}
                                />
                            }
                        />
                    )}
                </For>
            </div>
        </section>
    );
}

export default function Results() {
    const terms = createMemo(() => termsOf(query()));
    const [hits, setHits] = createSignal<PaperCard[]>();
    const [failed, setFailed] = createSignal(false);
    /** 新的结果到之前，上一次的先留着 */
    const settle = (found?: PaperCard[], lost = false) =>
        batch(() => {
            setHits(found);
            setFailed(lost);
        });
    const search = createDebouncedAxSearch({
        onClear: () => settle(),
        onResult: (found) => settle(found.flatMap(({ card }) => card ?? [])),
        onError: () => settle(undefined, true),
    });
    const ask = () => {
        setFailed(false);
        search.feed(terms());
    };
    createEffect(ask);
    onCleanup(search.cancel);

    const own = createMemo(() => {
        const words = searchWords(query());
        return entriesOf(taskStore.state.tasks, paperOf)
            .filter((entry) =>
                matchesText(
                    entry,
                    words,
                    textOf(entry, groupOf(entry.paper?.group_id)?.name),
                ),
            )
            .map(cardOf);
    });
    /** 已经列在上面的不再列一次 */
    const others = createMemo(() => {
        const listed = new Set(
            own().map(({ arxiv_id }) => canonArxivKey(arxiv_id)),
        );
        return hits()?.filter(
            ({ arxiv_id }) => !arxiv_id || !listed.has(canonArxivKey(arxiv_id)),
        );
    });
    const everyOwn = () => navigate({ page: "tasks", query: query().trim() });
    return (
        <>
            <p class="sr-only" role="status">
                <Show when={others()}>
                    {(list) => s.found(own().length + list().length)}
                </Show>
            </p>
            <Show when={own().length}>
                <List
                    title={s.inLibrary}
                    papers={own().slice(0, MOST_OWN)}
                    all={own().length > MOST_OWN ? everyOwn : undefined}
                />
            </Show>
            <Switch>
                <Match when={others()?.length}>
                    <List title={s.elsewhere} papers={others()!} />
                </Match>
                <Match when={failed()}>
                    <p class="charts-note" role="status">
                        {s.searchFailed}
                        <button type="button" class="ui-link" onClick={ask}>
                            {s.retry}
                        </button>
                    </p>
                </Match>
                <Match when={!terms()}>
                    <p class="charts-note">{s.needEnglish}</p>
                </Match>
                <Match when={!hits()}>
                    <div
                        class="charts-waiting"
                        role="status"
                        aria-label={s.searching}
                    >
                        <div class="charts-rows">
                            <For each={Array.from({ length: 8 })}>
                                {() => <i />}
                            </For>
                        </div>
                    </div>
                </Match>
                <Match when={!others()?.length}>
                    <p class="charts-note">
                        <Title
                            text={own().length ? s.noOthers : s.noHits(terms())}
                        />
                    </p>
                </Match>
            </Switch>
        </>
    );
}
