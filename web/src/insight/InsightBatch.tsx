// 批量精读：当前筛选的论文各写到哪一步，挑几篇或一次写完。
// 排队与并行归本机服务管，关掉窗口照常进行。

import { createMemo, createSignal, For, Show } from "solid-js";
import {
    api,
    errText,
    type InsightBatchRequest,
    type InsightBrief,
    type InsightIndex,
} from "../api/client";
import Icon from "../components/Icon";
import Segmented from "../components/Segmented";
import { createPolled, keepTrying } from "../explore/polled";
import { cardOf } from "../library/card";
import { titleOf, type Entry } from "../library/entries";
import PaperFace from "../paper/PaperFace";
import { navigate } from "../router";
import { assistantName, currentAssistant } from "../stores/assistants";
import { toast } from "../stores/toastStore";
import { provideCommands } from "../ui/commands";
import { Empty } from "../ui/controls";
import Sheet from "../ui/Sheet";
import SwitchAssistant from "../ui/SwitchAssistant";
import "./batch.css";
import InsightPanel from "./InsightPanel";
import { isLive } from "./reading";
import { s } from "./strings";

/** 与筛选条从左到右的次序一致 */
const PHASES = ["done", "active", "failed", "todo"] as const;
type Phase = (typeof PHASES)[number];
type View = Phase | "all";

/** 接口一次最多收这么多篇 */
const AT_ONCE = 500;

const phaseOf = (brief?: InsightBrief): Phase => {
    if (!brief) return "todo";
    if (isLive(brief)) return "active";
    return brief.status === "done" ? "done" : "failed";
};
const startable = (brief?: InsightBrief) =>
    phaseOf(brief) === "todo" || phaseOf(brief) === "failed";

/** 题目下面那一行：写好的给结论，没写好的说停在哪里 */
function noteOf(brief?: InsightBrief): string {
    const phase = phaseOf(brief);
    if (!brief || phase === "todo") return "";
    if (phase === "active")
        return brief.status === "queued"
            ? s.rowWaiting
            : s.rowRunning(brief.written);
    if (phase === "failed") return brief.error || s.rowStopped(brief.written);
    return brief.takeaway;
}

function Row(props: {
    entry: Entry;
    brief?: InsightBrief;
    picked: boolean;
    onPick(picked: boolean): void;
    onStart(): void;
    onOpen(from: Element): void;
}) {
    let row!: HTMLLIElement;
    const title = () => titleOf(props.entry);
    const fresh = () => !props.brief;
    const about = () => (
        <>
            <PaperFace paper={cardOf(props.entry)} />
            <span>
                <strong>{title()}</strong>
                <Show when={noteOf(props.brief)}>
                    {(note) => <small>{note()}</small>}
                </Show>
            </span>
        </>
    );
    return (
        <li
            ref={(el) => (row = el)}
            class="insight-row"
            data-phase={phaseOf(props.brief)}
        >
            <span class="insight-row-lead">
                <Show
                    when={startable(props.brief)}
                    fallback={
                        <Show when={phaseOf(props.brief) === "active"}>
                            <i
                                class="insight-pulse"
                                classList={{
                                    still: props.brief?.status === "queued",
                                }}
                                aria-hidden="true"
                            />
                        </Show>
                    }
                >
                    <input
                        id={`insight-pick-${props.entry.id}`}
                        type="checkbox"
                        aria-label={s.pickOne(title())}
                        checked={props.picked}
                        onChange={(e) => props.onPick(e.currentTarget.checked)}
                    />
                </Show>
            </span>
            <Show
                when={fresh()}
                fallback={
                    <button
                        type="button"
                        class="insight-row-about"
                        onClick={() => props.onOpen(row)}
                    >
                        {about()}
                    </button>
                }
            >
                <label
                    class="insight-row-about"
                    for={`insight-pick-${props.entry.id}`}
                >
                    {about()}
                </label>
            </Show>
            <button
                type="button"
                class="ui-pill"
                aria-label={`${startable(props.brief) ? s.startOne : s.open}：${title()}`}
                onClick={() =>
                    startable(props.brief) ? props.onStart() : props.onOpen(row)
                }
            >
                {!startable(props.brief)
                    ? s.open
                    : fresh()
                      ? s.startOne
                      : s.resume}
            </button>
        </li>
    );
}

function Batch(props: { papers: Entry[] }) {
    const polled = createPolled<InsightIndex>(api.insights, (index) =>
        Object.values(index.papers).some(isLive),
    );
    void polled.refresh();
    keepTrying(polled);
    const [view, setView] = createSignal<View>("all");
    const [picked, setPicked] = createSignal<ReadonlySet<string>>(new Set());
    const [shown, setShown] = createSignal<{ entry: Entry; from: Element }>();

    const briefOf = ({ task }: Entry) => polled.data()?.papers[task.task_id];
    const rows = createMemo(() =>
        view() === "all"
            ? props.papers
            : props.papers.filter(
                  (entry) => phaseOf(briefOf(entry)) === view(),
              ),
    );
    const count = (phase: Phase) =>
        props.papers.filter((entry) => phaseOf(briefOf(entry)) === phase)
            .length;
    const live = (status: string) =>
        props.papers.filter((entry) => briefOf(entry)?.status === status)
            .length;
    const views = () => [
        { value: "all" as View, label: `${s.all} ${props.papers.length}` },
        ...PHASES.filter((phase) => count(phase) || view() === phase).map(
            (phase) => ({
                value: phase as View,
                label: `${s[phase]} ${count(phase)}`,
            }),
        ),
    ];

    /** 眼前这些里还没写好的 */
    const waiting = createMemo(() =>
        rows().filter((entry) => startable(briefOf(entry))),
    );
    const chosen = createMemo(() =>
        waiting().filter((entry) => picked().has(entry.id)),
    );
    const early = createMemo(() =>
        rows().filter((entry) => {
            const brief = briefOf(entry);
            return brief?.legacy && phaseOf(brief) === "done";
        }),
    );
    const restText = (rest: Entry[]) => {
        const n = rest.length;
        if (rest.every((entry) => briefOf(entry))) return s.resumeAll(n);
        return n === props.papers.length ? s.startAll(n) : s.startRest(n);
    };
    /** 主按钮做什么：先写完没写好的，都写好了才提换掉早期的文字版 */
    const job = createMemo(() => {
        const [some, rest, old] = [chosen(), waiting(), early()];
        if (some.length)
            return { papers: some, text: s.startPicked(some.length) };
        if (rest.length) return { papers: rest, text: restText(rest) };
        if (old.length)
            return { papers: old, text: s.renewAll(old.length), renew: true };
        return undefined;
    });
    /** 最近一次没写成的：怪助手的话，可以换一个接着写 */
    const trouble = createMemo(() =>
        job()
            ?.papers.flatMap((entry) => briefOf(entry) ?? [])
            .filter((brief) => brief.error)
            .sort((a, b) => (b.finished_at ?? 0) - (a.finished_at ?? 0))
            .at(0),
    );
    /** 写完这么多篇大约要多久；没有用所选助手写过就不猜 */
    const timeFor = (n: number): string => {
        const index = polled.data();
        return index?.pace
            ? s.batchTime(Math.ceil(n / index.abreast) * index.pace.whole)
            : "";
    };
    const summary = () => {
        const n = props.papers.length;
        if (polled.error()) return s.offline;
        if (count("active"))
            return s.batchBusy(
                live("running"),
                live("queued"),
                timeFor(count("active")),
            );
        if (count("done") < n)
            return s.batchPitch(n, assistantName(currentAssistant()));
        return s.batchDone(n) + (early().length ? s.renewCost : "");
    };

    const send = async (
        action: InsightBatchRequest["action"],
        papers: Entry[],
    ) => {
        const ids = papers.map(({ task }) => task.task_id);
        try {
            for (let at = 0; at < ids.length; at += AT_ONCE)
                polled.accept(
                    await api.batchInsights({
                        action,
                        tasks: ids.slice(at, at + AT_ONCE),
                    }),
                );
            setPicked(new Set<string>());
        } catch (cause) {
            toast.err(errText(cause), { key: "insight:batch" });
        }
    };
    const pick = (id: string, on: boolean) =>
        setPicked((old) => {
            const next = new Set(old);
            if (on) next.add(id);
            else next.delete(id);
            return next;
        });

    /** 上下方向键换行，停在同一类控件上 */
    const walk = (e: KeyboardEvent & { currentTarget: HTMLElement }) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        const from = document.activeElement?.closest(".insight-row");
        if (!step || !from) return;
        e.preventDefault();
        const next =
            step > 0 ? from.nextElementSibling : from.previousElementSibling;
        const kind = document.activeElement!.matches(".ui-pill")
            ? ".ui-pill"
            : "input, .insight-row-about";
        next?.querySelector<HTMLElement>(kind)?.focus();
    };

    return (
        <div class="insight-batch">
            <h2>{s.batchTitle}</h2>
            <Show
                when={props.papers.length}
                fallback={<Empty title={s.batchNone} text={s.batchNoneText} />}
            >
                <Show
                    when={polled.data()}
                    fallback={
                        <Show when={polled.error()}>
                            <div class="insight-halted" role="alert">
                                <p>
                                    {s.loadFailed}
                                    <small>{polled.error()}</small>
                                </p>
                                <button
                                    type="button"
                                    class="ui-pill"
                                    onClick={() => void polled.refresh()}
                                >
                                    {s.retry}
                                </button>
                            </div>
                        </Show>
                    }
                >
                    <p role="status">{summary()}</p>
                    <Segmented
                        ariaLabel={s.batchViews}
                        options={views()}
                        value={view()}
                        onChange={setView}
                    />
                    <ul aria-label={s.batchList} onKeyDown={walk}>
                        <For each={rows()}>
                            {(entry) => (
                                <Row
                                    entry={entry}
                                    brief={briefOf(entry)}
                                    picked={picked().has(entry.id)}
                                    onPick={(on) => pick(entry.id, on)}
                                    onStart={() =>
                                        void send("analyze", [entry])
                                    }
                                    onOpen={(from) => setShown({ entry, from })}
                                />
                            )}
                        </For>
                    </ul>
                    <footer>
                        <Show when={chosen().length}>
                            <button
                                type="button"
                                class="ui-link"
                                onClick={() => setPicked(new Set<string>())}
                            >
                                {s.unpick}
                            </button>
                        </Show>
                        <Show when={count("active")}>
                            <button
                                type="button"
                                class="ui-pill lg"
                                onClick={() =>
                                    void send(
                                        "stop",
                                        props.papers.filter((entry) =>
                                            isLive(briefOf(entry)),
                                        ),
                                    )
                                }
                            >
                                {s.stopAll}
                            </button>
                        </Show>
                        <Show when={job()}>
                            {(job) => (
                                <>
                                    <Show when={!count("active") && trouble()}>
                                        {(brief) => (
                                            <SwitchAssistant
                                                reason={brief().error}
                                                agent={brief().agent}
                                                onRetry={() =>
                                                    send(
                                                        "analyze",
                                                        job().papers,
                                                    )
                                                }
                                                large
                                            />
                                        )}
                                    </Show>
                                    <small id="insight-time">
                                        {timeFor(job().papers.length)}
                                    </small>
                                    <button
                                        type="button"
                                        class="ui-pill lg"
                                        classList={{ solid: !job().renew }}
                                        aria-describedby="insight-time"
                                        onClick={() =>
                                            void send(
                                                job().renew
                                                    ? "refresh"
                                                    : "analyze",
                                                job().papers,
                                            )
                                        }
                                    >
                                        {job().text}
                                    </button>
                                </>
                            )}
                        </Show>
                    </footer>
                </Show>
            </Show>
            <Show when={shown()} keyed>
                {({ entry, from }) => (
                    <InsightPanel
                        id={entry.task.task_id}
                        title={titleOf(entry)}
                        origin={() => from.querySelector(".paper-face")}
                        onClose={() => {
                            setShown(undefined);
                            void polled.refresh();
                        }}
                        onPage={(originalPage) =>
                            navigate({
                                page: "reader",
                                taskId: entry.task.task_id,
                                originalPage,
                            })
                        }
                    />
                )}
            </Show>
        </div>
    );
}

export default function InsightBatch(props: { papers: Entry[] }) {
    const [open, setOpen] = createSignal(false);
    let button!: HTMLButtonElement;
    provideCommands(() => ({
        commands: [
            {
                id: "insight.batch",
                label: s.batchOpen,
                icon: "sparkle",
                menu: "file",
                run: () => void setOpen(true),
            },
        ],
    }));
    return (
        <>
            <div class="ui-tools">
                <button
                    ref={(el) => (button = el)}
                    type="button"
                    class="ui-icon"
                    aria-label={s.batchOpen}
                    title={s.batchOpen}
                    aria-haspopup="dialog"
                    onClick={() => setOpen(true)}
                >
                    <Icon name="sparkle" size={18} />
                </button>
            </div>
            <Sheet
                open={open()}
                class="insight-sheet"
                label={s.batchTitle}
                origin={() => button}
                onClose={() => setOpen(false)}
            >
                <Batch papers={props.papers} />
            </Sheet>
        </>
    );
}
