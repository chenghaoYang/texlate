// 没有论文可以显示时：从来没有、这一组是空的、被条件筛光了，或者没读出来，各说各的。

import { Match, Show, Switch } from "solid-js";
import { parseArxivId } from "../arxivId";
import Link from "../components/Link";
import Plaque from "../explore/today/Plaque";
import { listJoin } from "../i18n";
import { taskStore } from "../stores/tasks";
import { did } from "../stores/undo";
import { Empty } from "../ui/controls";
import { shelves } from "./cuts";
import type { Desk } from "./desk";
import { groupOf, REVIEW, UNFILED } from "./shelf";
import { s } from "./strings";

export default function Nothing(props: { desk: Desk }) {
    const { desk } = props;
    /** 搜的是一个编号，而整个论文库里都没有它：可以现在就译 */
    const wanted = () => {
        const id = parseArxivId(desk.query());
        return id && !taskStore.taskByArxiv(id) ? id : undefined;
    };
    const conditions = () =>
        listJoin([
            ...(desk.query().trim()
                ? [s.noMatchQuery(desk.query().trim())]
                : []),
            ...[...desk.tags()].map((tag) => s.tags[tag]),
        ]);
    const clear = () => {
        const restore = desk.clearFilters();
        did({
            key: "library:filters",
            label: s.filtersCleared,
            undo: restore,
            redo: () => void desk.clearFilters(),
        });
    };
    const back = () => (
        <Link class="btn-ghost" to={{ page: "tasks" }}>
            {s.toLibrary}
        </Link>
    );
    return (
        <Switch
            fallback={
                <Plaque
                    art={{ motif: "strata", hue: 85, seed: 11 }}
                    design={shelves}
                    title={s.empty}
                    text={
                        desk.outside().length
                            ? s.emptyKept(desk.outside().length)
                            : s.emptyText
                    }
                >
                    <Link
                        class="ui-pill solid lg"
                        to={{ page: "home", arxivId: wanted() }}
                    >
                        {wanted() ? s.translateId(wanted()!) : s.toTranslate}
                    </Link>
                    <Show
                        when={desk.outside().length}
                        fallback={
                            <Link class="ui-pill lg" to={{ page: "charts" }}>
                                {s.toCharts}
                            </Link>
                        }
                    >
                        <button
                            type="button"
                            class="ui-pill lg"
                            onClick={() => desk.toggleTag("saved")}
                        >
                            {s.toKept}
                        </button>
                    </Show>
                </Plaque>
            }
        >
            <Match when={taskStore.state.loadError && !desk.all().length}>
                <Empty
                    title={s.readFailed}
                    text={s.readFailedText(taskStore.state.loadError!)}
                >
                    <button
                        type="button"
                        class="btn-primary"
                        onClick={() => void taskStore.refresh()}
                    >
                        {s.retry}
                    </button>
                </Empty>
            </Match>
            <Match when={desk.inScope().length > 0}>
                <Empty
                    title={wanted() ? s.notInHere : s.noMatch}
                    text={s.noMatchText(conditions())}
                >
                    <Show when={wanted()}>
                        {(id) => (
                            <Link
                                class="btn-primary"
                                to={{ page: "home", arxivId: id() }}
                            >
                                {s.translateId(id())}
                            </Link>
                        )}
                    </Show>
                    <button
                        type="button"
                        class={wanted() ? "btn-ghost" : "btn-primary"}
                        onClick={clear}
                    >
                        {s.clearFilters}
                    </button>
                    <Show when={desk.scope() && desk.query().trim()}>
                        <Link
                            class="btn-ghost"
                            to={{ page: "tasks", query: desk.query().trim() }}
                        >
                            {s.searchAll}
                        </Link>
                    </Show>
                </Empty>
            </Match>
            <Match when={desk.scope() === UNFILED && desk.all().length}>
                <Empty title={s.emptyUnfiled}>{back()}</Empty>
            </Match>
            <Match when={desk.scope() === REVIEW && desk.all().length}>
                <Empty title={s.emptyReview}>{back()}</Empty>
            </Match>
            <Match when={groupOf(desk.scope())}>
                {(group) => (
                    <Empty
                        title={s.emptyGroup(group().name)}
                        text={s.emptyGroupText}
                    >
                        {back()}
                    </Empty>
                )}
            </Match>
        </Switch>
    );
}
