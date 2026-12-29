import {
    batch,
    createEffect,
    createMemo,
    createSignal,
    For,
    on,
    onCleanup,
    untrack,
    Show,
} from "solid-js";
import { createStore } from "solid-js/store";
import {
    api,
    type InsightState as State,
    type TaskSnapshot,
} from "../api/client";
import { navigate } from "../router";
import Dialog from "../components/Dialog";
import { paperLabel } from "../library";
import InsightPanel from "./InsightPanel";
import "../styles/insight-batch.css";

// 只限制同时在途的 HTTP 请求；解读的排队与并行度由后端控制。
const LANES = 5;
const NO_REASON = "没有返回具体原因";

type Entry = {
    state: State | null;
    sending: boolean;
    sendError: string;
    checkError: string;
};
type Phase =
    | "checking"
    | "unknown"
    | "unread"
    | "sending"
    | "queued"
    | "running"
    | "ready"
    | "failed";
type Group = "checking" | "unknown" | "todo" | "active" | "done" | "failed";
type View = "all" | "done" | "active" | "failed" | "todo";

const BLANK: Entry = {
    state: null,
    sending: false,
    sendError: "",
    checkError: "",
};

const GROUP_OF: Record<Phase, Group> = {
    checking: "checking",
    unknown: "unknown",
    unread: "todo",
    sending: "active",
    queued: "active",
    running: "active",
    ready: "done",
    failed: "failed",
};

// 图例顺序与进度条从左到右一致。
const VIEWS: readonly { id: View; label: string }[] = [
    { id: "all", label: "全部" },
    { id: "done", label: "已精读" },
    { id: "active", label: "进行中" },
    { id: "failed", label: "失败" },
    { id: "todo", label: "未精读" },
];
const BAR = ["done", "active", "failed"] as const;

const isLive = (state: State | null | undefined): boolean =>
    state?.status === "queued" || state?.status === "running";

function phaseOf(entry: Entry | undefined): Phase {
    if (entry?.sending) return "sending";
    const state = entry?.state;
    if (state?.result) return "ready";
    if (state?.status === "running") return "running";
    if (state?.status === "queued") return "queued";
    if (state?.status === "error" || entry?.sendError) return "failed";
    if (state) return "unread";
    return entry?.checkError ? "unknown" : "checking";
}

const canStart = (phase: Phase): boolean =>
    phase === "unread" || phase === "failed";

const sameIds = (a: string[], b: string[]): boolean =>
    a.length === b.length && a.every((id, index) => id === b[index]);

function reasonOf(error: unknown): string {
    const message =
        error instanceof Error
            ? error.message
            : typeof error === "string"
              ? error
              : "";
    if (error instanceof TypeError && /fetch|load|network/i.test(message)) {
        return "连不上本地服务，请确认 TeXlate 正在运行";
    }
    return message || NO_REASON;
}

function stateText(entry: Entry | undefined): string {
    const state = entry?.state;
    switch (phaseOf(entry)) {
        case "checking":
            return "正在读取状态";
        case "unknown":
            return "状态未知";
        case "unread":
            return "未精读";
        case "sending":
            return "正在提交";
        case "queued":
            return "排队中";
        case "running":
            return "正在精读原文";
        case "failed":
            return `失败：${entry?.sendError || state?.error || NO_REASON}`;
        case "ready": {
            if (isLive(state)) return "已精读，正在处理新的请求";
            if (state?.status === "error") return "已精读，上次请求没有完成";
            const findings = state?.result?.findings ?? [];
            return ["已精读", findings.length && `${findings.length} 条发现`]
                .filter(Boolean)
                .join("，");
        }
    }
}

/** 以固定路数跑完列表，返回失败数。run 自行处理异常，不抛出。 */
async function inLanes(
    list: readonly string[],
    run: (id: string) => Promise<boolean>,
): Promise<number> {
    const queue = list.values();
    let failed = 0;
    const lane = async () => {
        for (const id of queue) {
            const ok = await run(id);
            if (!ok) failed += 1;
        }
    };
    await Promise.all(
        Array.from({ length: Math.min(LANES, list.length) }, lane),
    );
    return failed;
}

function Row(props: {
    title: string;
    entry: Entry | undefined;
    picked: boolean;
    onPick: (checked: boolean) => void;
    onStart: () => void;
    onOpen: (from: HTMLElement) => void;
}) {
    let row!: HTMLLIElement;
    const phase = createMemo(() => phaseOf(props.entry));
    const startable = () => canStart(phase());
    const openable = () =>
        ["queued", "running", "ready", "failed"].includes(phase());
    const openLabel = () => (phase() === "ready" ? "阅读" : "查看");
    const startLabel = () => (phase() === "failed" ? "重试" : "精读");
    const hint = () =>
        props.entry?.checkError ||
        props.entry?.sendError ||
        props.entry?.state?.error ||
        undefined;

    // 提交后按钮会消失，把键盘焦点留在这一行。
    function start() {
        const held = row.contains(document.activeElement);
        props.onStart();
        if (held) row.focus({ preventScroll: true });
    }

    return (
        <li
            ref={(el) => {
                row = el;
            }}
            class="ib-row"
            data-phase={phase()}
            tabindex={-1}
        >
            <label class="ib-main">
                <span class="ib-lead">
                    <Show
                        when={startable()}
                        fallback={<i class="ib-glyph" aria-hidden="true" />}
                    >
                        <input
                            type="checkbox"
                            checked={props.picked}
                            onChange={(event) =>
                                props.onPick(event.currentTarget.checked)
                            }
                        />
                    </Show>
                </span>
                <span class="ib-text">
                    <span class="ib-title">{props.title}</span>
                    <Show when={props.entry?.state?.result?.takeaway}>
                        {(takeaway) => (
                            <span class="ib-takeaway">{takeaway()}</span>
                        )}
                    </Show>
                    <span class="ib-state" title={hint()}>
                        {stateText(props.entry)}
                    </span>
                </span>
            </label>
            <span class="ib-acts">
                <Show when={openable()}>
                    <button
                        type="button"
                        class={
                            phase() === "ready"
                                ? "ib-act is-read"
                                : "ib-act is-quiet"
                        }
                        aria-label={`${openLabel()}：${props.title}`}
                        onClick={(event) => props.onOpen(event.currentTarget)}
                    >
                        {openLabel()}
                    </button>
                </Show>
                <Show when={startable()}>
                    <button
                        type="button"
                        class="ib-act"
                        aria-label={`${startLabel()}：${props.title}`}
                        onClick={start}
                    >
                        {startLabel()}
                    </button>
                </Show>
            </span>
        </li>
    );
}

export default function InsightBatch(props: { tasks: TaskSnapshot[] }) {
    const [open, setOpen] = createSignal(false);
    const [view, setView] = createSignal<View>("all");
    const [picked, setPicked] = createSignal<ReadonlySet<string>>(
        new Set<string>(),
    );
    const [stalled, setStalled] = createSignal(false);
    const [reading, setReading] = createSignal<{
        id: string;
        title: string;
    } | null>(null);
    const [entries, setEntries] = createStore<
        Record<string, Entry | undefined>
    >({});

    let closeButton!: HTMLButtonElement;
    let returnTo: HTMLElement | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polling = false;
    // 每次提交都让更早发出的查询作废，避免旧的“未精读”盖掉新的“排队中”。
    const stamps = new Map<string, number>();

    // 父组件可能反复换新的快照对象；以 id 为键，行、焦点和勾选不会被重建。
    const ids = createMemo(
        () => props.tasks.map((task) => task.task_id),
        [] as string[],
        {
            equals: sameIds,
        },
    );
    const byId = createMemo(
        () => new Map(props.tasks.map((task) => [task.task_id, task] as const)),
    );
    const titleOf = (id: string): string => {
        const task = byId().get(id);
        return task ? paperLabel(task) : id;
    };

    const groups = createMemo(() => {
        const next: Record<Group, string[]> = {
            checking: [],
            unknown: [],
            todo: [],
            active: [],
            done: [],
            failed: [],
        };
        for (const id of ids()) next[GROUP_OF[phaseOf(entries[id])]].push(id);
        return next;
    });
    const countOf = (item: View): number =>
        item === "all" ? ids().length : groups()[item].length;
    const share = (item: View): string =>
        `${(countOf(item) / ids().length) * 100}%`;

    const shown = createMemo(() => {
        const current = view();
        return current === "all" ? ids() : groups()[current];
    });
    const missing = createMemo(() =>
        ids().filter((id) => canStart(phaseOf(entries[id]))),
    );
    // 主按钮优先作用于眼前的列表；当前视图没有缺失项时，回到整个筛选范围。
    const offer = createMemo(() => {
        const here = shown().filter((id) => canStart(phaseOf(entries[id])));
        return here.length ? here : missing();
    });
    const chosen = createMemo(() => offer().filter((id) => picked().has(id)));
    const goal = () => (chosen().length ? chosen() : offer());
    const pending = () => missing().length + groups().checking.length > 0;

    const goLabel = () => {
        if (groups().checking.length) return "正在读取状态";
        const count = goal().length;
        if (chosen().length) return `精读所选 ${count} 篇`;
        if (goal().every((id) => phaseOf(entries[id]) === "failed"))
            return `重试 ${count} 篇`;
        if (count === 1) return "精读 1 篇";
        return count === ids().length
            ? `精读全部 ${count} 篇`
            : `精读其余 ${count} 篇`;
    };

    const summary = () => {
        const total = ids().length;
        const { checking, active, done } = groups();
        if (!total)
            return "通读原文，提炼问题、方法、发现与局限，并标注原文页码。";
        if (checking.length) return `正在读取 ${total} 篇论文的状态…`;
        if (active.length) {
            const running = active.filter(
                (id) => phaseOf(entries[id]) === "running",
            ).length;
            const waiting = active.length - running;
            const progress = [
                running && `正在精读 ${running} 篇`,
                waiting && `${waiting} 篇在排队`,
            ]
                .filter(Boolean)
                .join("，");
            return `${progress}。关闭窗口后会在后台继续。`;
        }
        if (done.length === total) {
            return `当前筛选的 ${total} 篇${total > 1 ? "都" : ""}已精读，可以随时阅读和追问。`;
        }
        return `为当前筛选的 ${total} 篇论文通读原文，提炼问题、方法、发现与局限，并标注原文页码。`;
    };

    const trouble = () => {
        const unread = groups().unknown;
        const first = unread[0];
        if (first)
            return `${unread.length} 篇的状态没有读到：${entries[first]?.checkError || NO_REASON}`;
        return stalled() ? "没能刷新状态，下面是上次读到的结果。" : "";
    };

    const put = (id: string, patch: Partial<Entry>) =>
        setEntries(id, (prev) => ({ ...BLANK, ...prev, ...patch }));
    const stampOf = (id: string): number => stamps.get(id) ?? 0;
    const touch = (id: string) => stamps.set(id, stampOf(id) + 1);
    const liveIds = () => ids().filter((id) => isLive(entries[id]?.state));

    async function check(id: string): Promise<boolean> {
        if (!untrack(open)) return true;
        const stamp = stampOf(id);
        try {
            const state = await api.getInsight(id);
            if (stampOf(id) === stamp) {
                put(id, {
                    state,
                    checkError: "",
                    sendError:
                        state.status === "empty"
                            ? (entries[id]?.sendError ?? "")
                            : "",
                });
            }
            return true;
        } catch (error) {
            if (stampOf(id) === stamp && !entries[id]?.state)
                put(id, { checkError: reasonOf(error) });
            return false;
        }
    }

    // 不带 force：后端对已有结果直接跳过，不会重复消耗额度。
    async function send(id: string): Promise<boolean> {
        try {
            const state = await api.requestInsight(id, { action: "analyze" });
            touch(id);
            put(id, { state, sending: false });
            wake();
            return true;
        } catch (error) {
            touch(id);
            put(id, { sending: false, sendError: reasonOf(error) });
            // 请求报错时后端也可能已经收下，以它的状态为准。
            await check(id);
            wake();
            return false;
        }
    }

    function submit(list: readonly string[]) {
        const targets = list.filter((id) => canStart(phaseOf(entries[id])));
        const sent = new Set(targets);
        batch(() => {
            for (const id of targets) {
                touch(id);
                put(id, { sending: true, sendError: "" });
            }
            setPicked(
                (prev) => new Set([...prev].filter((id) => !sent.has(id))),
            );
        });
        // 关闭窗口不会中断提交。
        void inLanes(targets, send);
    }

    async function refresh(list: readonly string[]) {
        if (!list.length) return;
        const failed = await inLanes(list, check);
        setStalled(failed === list.length);
        wake();
    }

    function recheck(list: readonly string[]) {
        batch(() => {
            setStalled(false);
            for (const id of list)
                if (entries[id]?.checkError) put(id, { checkError: "" });
        });
        void refresh(list);
    }

    // 只在窗口打开且有任务进行时轮询；任务越多，间隔越长。
    function wake() {
        const live = liveIds().length;
        if (!live || !open() || polling || timer !== undefined) return;
        timer = setTimeout(
            async () => {
                timer = undefined;
                polling = true;
                await refresh(liveIds());
                polling = false;
                wake();
            },
            Math.min(2000 + live * 60, 8000),
        );
    }

    function launch() {
        batch(() => {
            setOpen(true);
            setView("all");
            setPicked(new Set<string>());
        });
        recheck(ids());
    }

    function dismiss() {
        if (reading()) return;
        setOpen(false);
        clearTimeout(timer);
        timer = undefined;
    }

    function read(id: string, from: HTMLElement) {
        returnTo = from;
        setReading({ id, title: titleOf(id) });
    }

    function leave() {
        const paper = reading();
        setReading(null);
        // 单篇窗口里可能重新解读或追问过，回来时同步这一篇。
        if (paper) void refresh([paper.id]);
        requestAnimationFrame(() => {
            if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
        });
    }

    function pick(id: string, checked: boolean) {
        setPicked((prev) => {
            const next = new Set(prev);
            if (checked) next.add(id);
            else next.delete(id);
            return next;
        });
    }

    function go(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
        const held = document.activeElement === event.currentTarget;
        submit(goal());
        if (held && !missing().length) closeButton.focus();
    }

    // 上下方向键在各行之间移动，停留在同一类控件上。
    function walk(event: KeyboardEvent & { currentTarget: HTMLUListElement }) {
        const step =
            event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        const rows = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(".ib-row"),
        );
        const at = rows.findIndex((row) =>
            row.contains(document.activeElement),
        );
        const next = at < 0 ? undefined : rows[at + step];
        if (!next) return;
        event.preventDefault();
        const control = document.activeElement?.matches("button")
            ? "button"
            : "input, button";
        (next.querySelector<HTMLElement>(control) ?? next).focus();
    }

    createEffect(
        on(
            ids,
            (list) => {
                if (open()) void refresh(list.filter((id) => !entries[id]));
            },
            { defer: true },
        ),
    );

    createEffect(() => {
        const current = view();
        if (current !== "all" && !groups()[current].length) setView("all");
    });

    onCleanup(() => {
        setOpen(false);
        clearTimeout(timer);
    });

    return (
        <>
            <button
                type="button"
                class="ib-open"
                aria-haspopup="dialog"
                onClick={launch}
            >
                AI 精读
            </button>

            <Dialog
                open={open()}
                onClose={dismiss}
                ariaLabel="AI 精读"
                class={reading() ? "insight-batch is-under" : "insight-batch"}
            >
                <div
                    class="ib-sheet"
                    classList={{ "is-tall": ids().length > 5 }}
                >
                    <header class="ib-head">
                        <h2>AI 精读</h2>
                        <p class="ib-summary" aria-live="polite">
                            {summary()}
                        </p>
                        <Show when={ids().length > 0}>
                            <div class="ib-bar" aria-hidden="true">
                                <For each={BAR}>
                                    {(part) => (
                                        <span
                                            data-tone={part}
                                            style={{ width: share(part) }}
                                        />
                                    )}
                                </For>
                            </div>
                            <div class="ib-tools">
                                <div
                                    class="ib-views"
                                    role="group"
                                    aria-label="按状态查看"
                                >
                                    <For each={VIEWS}>
                                        {(item) => (
                                            <Show when={countOf(item.id) > 0}>
                                                <button
                                                    type="button"
                                                    class="ib-view"
                                                    data-tone={item.id}
                                                    aria-pressed={
                                                        view() === item.id
                                                    }
                                                    onClick={() =>
                                                        setView(item.id)
                                                    }
                                                >
                                                    {item.label}{" "}
                                                    <b>{countOf(item.id)}</b>
                                                </button>
                                            </Show>
                                        )}
                                    </For>
                                </div>
                                <Show when={chosen().length > 0}>
                                    <button
                                        type="button"
                                        class="ib-link"
                                        onClick={() =>
                                            setPicked(new Set<string>())
                                        }
                                    >
                                        取消选择
                                    </button>
                                </Show>
                            </div>
                        </Show>
                        <Show when={trouble()}>
                            {(text) => (
                                <div class="ib-notice" role="status">
                                    <span>{text()}</span>
                                    <button
                                        type="button"
                                        class="ib-link"
                                        onClick={() =>
                                            recheck(
                                                groups().unknown.length
                                                    ? groups().unknown
                                                    : ids(),
                                            )
                                        }
                                    >
                                        重新读取
                                    </button>
                                </div>
                            )}
                        </Show>
                    </header>

                    <Show
                        when={ids().length > 0}
                        fallback={
                            <div class="ib-empty">
                                <strong>当前筛选里没有可以精读的论文</strong>
                                <p>
                                    处理完成的论文会出现在这里，换个筛选条件再打开看看。
                                </p>
                            </div>
                        }
                    >
                        <ul
                            class="ib-list"
                            role="list"
                            aria-label="当前筛选的论文"
                            aria-busy={groups().checking.length > 0}
                            onKeyDown={walk}
                        >
                            <For each={shown()}>
                                {(id) => (
                                    <Row
                                        title={titleOf(id)}
                                        entry={entries[id]}
                                        picked={picked().has(id)}
                                        onPick={(checked) => pick(id, checked)}
                                        onStart={() => submit([id])}
                                        onOpen={(from) => read(id, from)}
                                    />
                                )}
                            </For>
                        </ul>
                    </Show>

                    <footer class="ib-foot">
                        <Show when={pending()}>
                            <p class="ib-cost">
                                通过本机已登录的 Claude Code
                                处理。论文内容会发送到云端模型，并消耗该账号的额度；已精读的会跳过，不重复消耗。
                            </p>
                        </Show>
                        <div class="ib-foot-acts">
                            <button
                                type="button"
                                class="ib-btn"
                                ref={(el) => {
                                    closeButton = el;
                                }}
                                onClick={dismiss}
                            >
                                关闭
                            </button>
                            <Show when={pending()}>
                                <button
                                    type="button"
                                    class="ib-btn is-primary"
                                    disabled={groups().checking.length > 0}
                                    onClick={go}
                                >
                                    {goLabel()}
                                </button>
                            </Show>
                        </div>
                    </footer>
                </div>
            </Dialog>

            <Show when={reading()} keyed>
                {(paper) => (
                    <InsightPanel
                        id={paper.id}
                        title={paper.title}
                        onClose={leave}
                        onPage={(originalPage) =>
                            navigate({
                                page: "reader",
                                taskId: paper.id,
                                originalPage,
                            })
                        }
                    />
                )}
            </Show>
        </>
    );
}
