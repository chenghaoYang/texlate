// 一篇精读的状态：眼前该显示哪一版、正在做哪一步、能做哪些操作。

import { batch, createMemo, createSignal, onCleanup } from "solid-js";
import {
    api,
    errText,
    type AskTurn,
    type InsightPace,
    type InsightReading,
    type InsightRequest,
    type InsightSection,
    type InsightState,
    type PaperCard,
} from "../api/client";
import { createPolled, keepTrying } from "../explore/polled";
import { settingsStore } from "../stores/settings";
import { toast } from "../stores/toastStore";
import { s } from "./strings";

export const isLive = (item?: { status: string } | null): boolean =>
    item?.status === "queued" || item?.status === "running";

export interface View {
    /** 眼前这一版：正在写的优先，其次是写完的，最后是停下或失败的 */
    shown: InsightReading | null;
    /** 重写没成功、退回旧版时，那一次的原因 */
    failed: string;
    thread: AskTurn[];
    papers: Record<string, PaperCard>;
    /** 排队时前面还有几篇 */
    ahead: number;
    /** 所选助手通常写多久；没有用它写过时为空 */
    pace: InsightPace | null;
}

export function viewOf(state: InsightState): View {
    const { reading, draft, thread, papers, ahead, pace } = state;
    const shown = isLive(draft) ? draft : (reading ?? draft);
    const failed = shown === reading ? (draft?.error ?? "") : "";
    return { shown, failed, thread, papers, ahead, pace };
}

/** 刚送出的追问：还没得到答复就先摆上 */
const asking = (question: string): AskTurn => ({
    question,
    status: "queued",
    steps: [],
    blocks: [],
    followups: [],
    dropped: 0,
    error: "",
    agent: "",
    model: "",
    started_at: Date.now() / 1000,
    finished_at: null,
});

/** 接上刚送出的一问；重问没答成的同一句时，就地换掉那一轮 */
function withTurn(view: View, turn: AskTurn): View {
    const last = view.thread.at(-1);
    const again =
        last?.question === turn.question &&
        (last.status === "error" || last.status === "stopped");
    const before = again ? view.thread.slice(0, -1) : view.thread;
    return { ...view, thread: [...before, turn] };
}

export type Reading = ReturnType<typeof createReading>;

/** 读取并跟进一篇精读；须在组件内调用 */
export function createReading(id: string) {
    const polled = createPolled<View>(
        async () => viewOf(await api.getInsight(id)),
        (view) => isLive(view.shown) || isLive(view.thread.at(-1)),
    );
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
    void polled.refresh();
    keepTrying(polled);
    return {
        id,
        view,
        error: polled.error,
        retry: () => void polled.refresh(),
        /** 开始，或接着上次停下的地方写 */
        write: () => send({ action: "analyze", question: "" }),
        rewrite: () => send({ action: "refresh", question: "" }),
        stop: () => send({ action: "stop", question: "" }),
        ask: (question: string) => {
            setSent(asking(question));
            return send({ action: "ask", question });
        },
        stopAnswer: () => send({ action: "stop_answer", question: "" }),
    };
}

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
    return s.readingPages(agentName(reading.agent), reading.pages);
}

/** 一节的名字；公式那一节里放的是滑杆时换个叫法 */
export const nameOf = (section: InsightSection): string =>
    section.name === "formula" &&
    !section.blocks.some((block) => block.type === "equation")
        ? s.explorer
        : s[section.name];

export const agentName = (agent: string): string =>
    s.agents[agent as keyof typeof s.agents] ?? s.someAgent;

/** 会来写精读的助手 */
export const chosenAgent = (): string =>
    agentName(settingsStore.settings()?.explore_agent ?? "claude");
