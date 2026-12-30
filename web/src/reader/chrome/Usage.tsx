// 这次翻译花了多少：词元、请求次数、时间，以及各步各用了多少。

import { For, Show } from "solid-js";
import type { StageUsage } from "../../api/client";
import {
    fmtCachePct,
    fmtInt,
    fmtThroughput,
    orderedStageUsage,
    type ResultStats,
} from "../../taskStats";
import { fmtElapsed } from "../logic/paneUtils";
import { u } from "./usageStrings";

/** 一行：名字和值，没有值的不列 */
export type Row = [name: string, value: string | false | null | undefined];

export function Rows(props: { rows: Row[] }) {
    return (
        <dl class="rd-rows">
            <For each={props.rows.filter(([, value]) => value)}>
                {([name, value]) => (
                    <div>
                        <dt>{name}</dt>
                        <dd>{value}</dd>
                    </div>
                )}
            </For>
        </dl>
    );
}

const count = (n: number | undefined) => n !== undefined && fmtInt(n);
const some = (n: number | undefined) => !!n && fmtInt(n);
const time = (seconds: number | undefined) =>
    seconds !== undefined && fmtElapsed(seconds);
const calls = (n: number | undefined) =>
    n !== undefined && u.ofCalls(fmtInt(n));
const share = (part: number | undefined, rate: number | undefined) =>
    part !== undefined &&
    (rate ? `${fmtInt(part)} · ${fmtCachePct(rate, 1)}` : fmtInt(part));

function totals(stats: ResultStats): Row[] {
    return [
        [u.tokens, count(stats.tokens)],
        [u.prompt, count(stats.prompt)],
        [u.cached, share(stats.cached, stats.cacheHitRate)],
        [u.cacheWrite, some(stats.cacheWrite)],
        [u.completion, count(stats.completion)],
        [u.reasoning, some(stats.reasoning)],
        [u.calls, calls(stats.calls)],
        [u.truncated, !!stats.truncated && calls(stats.truncated)],
        [u.latency, time(stats.latency)],
        [u.throughput, !!stats.throughput && fmtThroughput(stats.throughput)],
        [u.seconds, time(stats.seconds)],
    ];
}

/** 各步的用量列成一张表；哪一列谁都没有，就不列 */
const COLUMNS: [string, (use: StageUsage) => string | false][] = [
    [u.calls, (use) => some(use.calls)],
    [u.prompt, (use) => some(use.prompt_tokens)],
    [
        u.cached,
        (use) =>
            !!use.cached_tokens &&
            share(
                use.cached_tokens,
                use.prompt_tokens && use.cached_tokens / use.prompt_tokens,
            ),
    ],
    [u.completion, (use) => some(use.completion_tokens)],
    [u.reasoning, (use) => some(use.reasoning_tokens)],
    [u.truncated, (use) => some(use.truncated_calls)],
    [u.latency, (use) => !!use.latency_s && fmtElapsed(use.latency_s)],
];

function Stages(props: { of: ResultStats["byStage"] }) {
    const rows = () => orderedStageUsage(props.of);
    const columns = () =>
        COLUMNS.filter(([, value]) => rows().some(([, use]) => value(use)));
    return (
        <Show when={rows().length}>
            <div class="rd-stages">
                <table>
                    <thead>
                        <tr>
                            <td />
                            <For each={columns()}>
                                {([name]) => <th scope="col">{name}</th>}
                            </For>
                        </tr>
                    </thead>
                    <tbody>
                        <For each={rows()}>
                            {([stage, use]) => (
                                <tr>
                                    <th scope="row">
                                        {u.stages[stage] ?? stage}
                                    </th>
                                    <For each={columns()}>
                                        {([, value]) => (
                                            <td>{value(use) || "—"}</td>
                                        )}
                                    </For>
                                </tr>
                            )}
                        </For>
                    </tbody>
                </table>
            </div>
        </Show>
    );
}

function rest({ stageSeconds, fixloop, logfix }: ResultStats): Row[] {
    return [
        ...Object.entries(stageSeconds ?? {}).map(([step, spent]): Row => [
            u.steps[step] ?? step,
            time(spent),
        ]),
        [u.fixloop, fixloop],
        [
            u.logfix,
            logfix &&
                (logfix.enabled === false
                    ? u.off
                    : u.checked(
                          logfix.errors ?? 0,
                          logfix.retranslated ?? 0,
                          logfix.fallback ?? 0,
                      )),
        ],
    ];
}

export default function Usage(props: { stats: ResultStats }) {
    const more = () => rest(props.stats).filter(([, value]) => value);
    return (
        <>
            <Rows rows={totals(props.stats)} />
            <Show
                when={
                    more().length ||
                    Object.keys(props.stats.byStage ?? {}).length
                }
            >
                <details class="rd-more">
                    <summary>{u.byStage}</summary>
                    <Stages of={props.stats.byStage} />
                    <Rows rows={more()} />
                </details>
            </Show>
        </>
    );
}
