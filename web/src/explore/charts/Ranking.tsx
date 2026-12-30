// 一张榜：前三名用大封面，其余一行一篇，看到末尾时接着往后取。取不到、没有上榜的、
// 没有和自己有关的，各说清楚原因和能做什么。

import {
    createEffect,
    createMemo,
    For,
    Match,
    onCleanup,
    Show,
    Switch,
} from "solid-js";
import type { PaperCard } from "../../api/client";
import { ago } from "../../library/when";
import { Empty } from "../../ui/controls";
import Title from "../../ui/Title";
import {
    choice,
    choose,
    current,
    currentSpan,
    isRanked,
    isStale,
    more,
    onlyMine,
    ranks,
    related,
    reload,
    seek,
    setOnlyMine,
    shown,
    turning,
    wantsMore,
    type Listing,
} from "./chart";
import Entry from "./Entry";
import { lastRead } from "./mine";
import { s } from "./strings";

/** 前几名用大封面 */
const PODIUM = 3;
/** 离末尾还有这么远就接着取 */
const AHEAD = "600px";

function Waiting() {
    return (
        <div class="charts-waiting" role="status" aria-label={s.waiting}>
            <div class="charts-top">
                <For each={Array.from({ length: PODIUM })}>{() => <i />}</For>
            </div>
            <div class="charts-rows">
                <For each={Array.from({ length: 8 })}>{() => <i />}</For>
            </div>
        </div>
    );
}

/** 一张榜都没有取到过 */
function Down() {
    return (
        <Empty title={s.downTitle} text={s.downText}>
            <button type="button" class="ui-pill solid lg" onClick={reload}>
                {s.retry}
            </button>
        </Empty>
    );
}

/** 时间还能不能放宽。新近的不看时间范围 */
const canWiden = () => currentSpan() !== "All time";
const picked = () => choice().topics.length > 0;

/** 所选的方向在这段时间里没有上榜的 */
function Nothing() {
    return (
        <Empty
            title={s.emptyTitle(canWiden())}
            text={s.emptyText(picked(), canWiden())}
        >
            <Show when={/^[37] /.test(currentSpan())}>
                <button
                    type="button"
                    class="ui-pill lg"
                    onClick={() => choose({ span: "30 Days" })}
                >
                    {s.widen}
                </button>
            </Show>
            <Show when={picked()}>
                <button
                    type="button"
                    class="ui-pill lg"
                    onClick={() => choose({ topics: [] })}
                >
                    {s.clearTopics}
                </button>
            </Show>
        </Empty>
    );
}

/** 找过的这些里没有和自己有关的，写明是拿什么比的 */
function NotMine(props: { chart: Listing }) {
    const ranked = () => isRanked(props.chart.sort);
    return (
        <Empty
            title={s.noneTitle(props.chart.papers.length, ranked())}
            text={
                (current().failed === "next" ? s.moreFailed : "") +
                s.noneText(props.chart.themes, lastRead(), picked(), canWiden())
            }
        >
            <Show when={!props.chart.end}>
                <button type="button" class="ui-pill lg" onClick={seek}>
                    {s.seek}
                </button>
            </Show>
            <button
                type="button"
                class="ui-pill lg"
                onClick={() => setOnlyMine(false)}
            >
                {s.showAll}
            </button>
        </Empty>
    );
}

/** 榜的末尾：后面的没取到、找到这里为止，或到头了 */
function Foot(props: { chart: Listing }) {
    let foot!: HTMLDivElement;
    const ranked = () => isRanked(props.chart.sort);
    const total = () => props.chart.papers.length;
    createEffect(() => {
        if (!wantsMore() || typeof IntersectionObserver !== "function") return;
        const watch = new IntersectionObserver(
            ([entry]) => entry.isIntersecting && more(),
            { root: foot.closest("main"), rootMargin: AHEAD },
        );
        watch.observe(foot);
        onCleanup(() => watch.disconnect());
    });
    return (
        <div class="charts-foot" ref={(el) => (foot = el)}>
            <Switch>
                <Match when={current().failed === "next"}>
                    <p>
                        {s.moreFailed}
                        <button type="button" class="ui-link" onClick={more}>
                            {s.retry}
                        </button>
                    </p>
                </Match>
                <Match when={current().busy}>
                    <p class="charts-late">{s.fetching}</p>
                </Match>
                <Match when={props.chart.end}>
                    <p>
                        <Title text={s.until(total(), ranked()) + s.source} />
                    </p>
                </Match>
                <Match when={onlyMine() && !wantsMore()}>
                    <p>
                        <Title text={s.until(total(), ranked())} />
                        <button type="button" class="ui-link" onClick={seek}>
                            {s.seek}
                        </button>
                    </p>
                </Match>
            </Switch>
        </div>
    );
}

function List(props: { chart: Listing }) {
    const papers = () => (onlyMine() ? related() : props.chart.papers);
    const top = createMemo(() => papers().slice(0, PODIUM));
    const rest = createMemo(() => papers().slice(PODIUM));
    const rankOf = (paper: PaperCard) =>
        isRanked(props.chart.sort) ? ranks().get(paper.key) : undefined;
    return (
        <div
            class="charts-list"
            classList={{ turning: turning() }}
            inert={turning()}
            aria-busy={turning()}
        >
            <Show when={isStale(props.chart) || current().failed === "first"}>
                <p class="charts-note" role="status">
                    <Title text={s.stale(ago(props.chart.at))} />
                    <button type="button" class="ui-link" onClick={reload}>
                        {s.retry}
                    </button>
                </p>
            </Show>
            <div class="charts-top">
                <For each={top()}>
                    {(paper) => (
                        <Entry
                            paper={paper}
                            chart={props.chart}
                            rank={rankOf(paper)}
                            large
                        />
                    )}
                </For>
            </div>
            <div class="charts-rows">
                <For each={rest()}>
                    {(paper) => (
                        <Entry
                            paper={paper}
                            chart={props.chart}
                            rank={rankOf(paper)}
                        />
                    )}
                </For>
            </div>
            <Foot chart={props.chart} />
        </div>
    );
}

export default function Ranking() {
    /** 只看有关的，而取到的这些里一篇都没有 */
    const none = () => onlyMine() && !related().length;
    const searching = () => turning() || wantsMore() || !!current().busy;
    createEffect(() => {
        if (none() && wantsMore()) more();
    });
    return (
        <Switch fallback={<Waiting />}>
            <Match when={current().failed && !shown()}>
                <Down />
            </Match>
            <Match when={shown() && !shown()!.papers.length}>
                <Nothing />
            </Match>
            <Match when={none() && shown()}>
                {(chart) => (
                    <Show when={!searching()} fallback={<Waiting />}>
                        <NotMine chart={chart()} />
                    </Show>
                )}
            </Match>
            <Match when={shown()}>{(chart) => <List chart={chart()} />}</Match>
        </Switch>
    );
}
