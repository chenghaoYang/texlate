// 一篇精读的状态：眼前该显示哪一版、正在做哪一步、能做哪些操作。

import {
    batch,
    createEffect,
    createMemo,
    createSignal,
    on,
    onCleanup,
} from "solid-js";
import { unwrap } from "solid-js/store";
import {
    api,
    errText,
    type AskTurn,
    type InsightKept,
    type InsightPace,
    type InsightReading,
    type InsightRequest,
    type InsightSection,
    type InsightState,
    type PaperCard,
} from "../api/client";
import { createPolled, keepTrying } from "../explore/polled";
import { assistantName } from "../stores/assistants";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { did, perform, type Step } from "../stores/undo";
import { s } from "./strings";

export const isLive = (item?: { status: string } | null): boolean =>
    item?.status === "queued" || item?.status === "running";

/** 一次生成里没能留下的：没通过核对去掉的，和写得不合格式、显示不了的。两回事，各写一句 */
export const lost = ({
    dropped,
    garbled,
}: Pick<InsightReading, "dropped" | "garbled">): string[] => [
    ...(dropped ? [s.dropped(dropped)] : []),
    ...(garbled ? [s.garbled(garbled)] : []),
];

export interface View {
    /** 眼前这一版：正在写的优先，其次是写完的，最后是停下或失败的 */
    shown: InsightReading | null;
    /** 重写没成功、退回旧版时，没写成的那一次 */
    failed?: InsightReading;
    /** 重写时换下来、还留着的那一份 */
    previous: InsightKept | null;
    thread: AskTurn[];
    papers: Record<string, PaperCard>;
    /** 有没有原文可读；没有就不能写，也不能追问 */
    source: InsightState["source"];
    /** 排队时前面还有几篇 */
    ahead: number;
    /** 所选助手通常写多久；没有用它写过时为空 */
    pace: InsightPace | null;
}

export function viewOf(state: InsightState): View {
    const { reading, draft, ...rest } = state;
    const shown = isLive(draft) ? draft : (reading ?? draft);
    const failed = shown === reading && draft?.error ? draft : undefined;
    return { shown, failed, ...rest };
}

/** 刚送出的追问：还没得到答复就先摆上 */
const asking = (question: string): AskTurn => ({
    question,
    status: "queued",
    steps: [],
    blocks: [],
    followups: [],
    missing: [],
    dropped: 0,
    garbled: 0,
    error: "",
    agent: "",
    model: "",
    started_at: Date.now() / 1000,
    finished_at: null,
});

/** 接上刚送出的一问；重问没答成的同一句时接在那一轮里，已有的半份先留着 */
function withTurn(view: View, turn: AskTurn): View {
    const last = view.thread.at(-1);
    if (
        last?.question === turn.question &&
        (last.status === "error" || last.status === "stopped")
    ) {
        const again = { ...turn, blocks: last.blocks };
        return { ...view, thread: [...view.thread.slice(0, -1), again] };
    }
    return { ...view, thread: [...view.thread, turn] };
}

export type Reading = ReturnType<typeof createReading>;

/** 上次看到的样子：换个地方接着看时先摆出来，再去取最新的 */
export const lastSeen = new Map<string, View>();

/** 读取并跟进一篇精读；须在组件内调用 */
export function createReading(id: string) {
    const polled = createPolled<View>(
        async () => viewOf(await api.getInsight(id)),
        (view) => isLive(view.shown) || isLive(view.thread.at(-1)),
    );
    const before = lastSeen.get(id);
    if (before) polled.accept(before);
    // 一有内容就记下，不等离开时：换视图时新的一处先挂上，旧的才卸下
    createEffect(() => {
        const now = polled.data();
        if (now) lastSeen.set(id, unwrap(now));
    });
    const [sent, setSent] = createSignal<AskTurn>();
    const view = createMemo(() => {
        const now = polled.data();
        const turn = sent();
        return now && turn ? withTurn(now, turn) : now;
    });
    const send = async (body: InsightRequest): Promise<boolean> => {
        try {
            const next = viewOf(await api.requestInsight(id, body));
            batch(() => {
                setSent(undefined);
                polled.accept(next);
            });
            return true;
        } catch (cause) {
            setSent(undefined);
            toast.err(errText(cause), { key: `insight:${id}` });
            return false;
        }
    };
    /** 换成 `at` 那时写成的一份；换下来的照样留着，所以撤销就是再换一次 */
    const bring = async (at: number | null) =>
        polled.accept(
            viewOf(
                await api.requestInsight(id, {
                    action: "restore",
                    finished_at: at,
                }),
            ),
        );
    const exchange = (
        label: string,
        from: number | null,
        to: number | null,
    ): Step => ({
        label,
        undo: () => bring(from),
        redo: () => bring(to),
        key: `insight:${id}`,
        about: [id],
    });
    // 重写完，旧的一份就换下来了：说一声，可以换回去
    createEffect(
        on(
            () => {
                const now = polled.data();
                const kept = now?.previous;
                return {
                    live: isLive(now?.shown),
                    kept: kept ? `${kept.finished_at}` : "",
                };
            },
            ({ live, kept }, before) => {
                if (live || !before?.live || kept === before.kept) return;
                const { shown, previous } = polled.data()!;
                did(
                    exchange(
                        s.replaced,
                        previous!.finished_at,
                        shown!.finished_at,
                    ),
                );
            },
        ),
    );
    void polled.refresh();
    keepTrying(polled);
    // 译完、没译成或译文换了一版，能不能精读和精读本身都跟着变
    createEffect(
        on(
            () => {
                const task = taskStore.task(id);
                return [task?.status, task?.published_rev];
            },
            () => void polled.refresh(),
            { defer: true },
        ),
    );
    return {
        id,
        view,
        error: polled.error,
        retry: () => void polled.refresh(),
        /** 开始，或接着上次停下的地方写 */
        write: () => send({ action: "analyze", question: "" }),
        rewrite: () => send({ action: "refresh", question: "" }),
        /** 换成留着的那一份 */
        swap: () => {
            const { shown, previous } = polled.data()!;
            return perform(
                exchange(s.swapped, shown!.finished_at, previous!.finished_at),
            );
        },
        /** 停下；重写的停下，或者没写成又不想要了，都退回之前那版 */
        stop: () => send({ action: "stop", question: "" }),
        ask: (question: string) => {
            setSent(asking(question));
            return send({ action: "ask", question });
        },
        stopAnswer: () => send({ action: "stop_answer", question: "" }),
    };
}

/** 写完 `papers` 篇大约要多久，同时最多写 `abreast` 篇；没有可参考的用时就不猜，返回空 */
export const timeFor = (
    pace: InsightPace | null | undefined,
    papers = 1,
    abreast = 1,
): string => (pace ? s.about(Math.ceil(papers / abreast) * pace.whole) : "");

/** 从某个时刻起过了几秒，每秒更新 */
export function createElapsed(since: () => number): () => number {
    const [now, setNow] = createSignal(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    onCleanup(() => clearInterval(timer));
    return () => Math.max(0, Math.round(now() / 1000 - since()));
}

/** 正在做的那一步，说的都是真实发生的事 */
export function stepOf(reading: InsightReading, ahead: number): string {
    if (reading.status === "queued") return ahead ? s.ahead(ahead) : s.queued;
    if (reading.stage === "writing" && reading.writing)
        return s.writing(s[reading.writing]);
    if (reading.stage === "text" || !reading.pages) return s.extracting;
    return s.readingPages(assistantName(reading.agent), reading.pages);
}

/** 一节的名字；公式那一节里放的是滑杆时换个叫法 */
export const nameOf = (section: InsightSection): string =>
    section.name === "formula" &&
    !section.blocks.some((block) => block.type === "equation")
        ? s.explorer
        : s[section.name];
