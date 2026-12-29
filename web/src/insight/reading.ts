// 一篇精读的状态：眼前该显示哪一版、正在做哪一步、能做哪些操作。

import { createEffect, createSignal, onCleanup } from "solid-js";
import {
    api,
    errText,
    type AskTurn,
    type InsightReading,
    type InsightRequest,
    type InsightSection,
    type InsightState,
    type PaperCard,
} from "../api/client";
import { createPolled } from "../explore/polled";
import { settingsStore } from "../stores/settings";
import { toast } from "../stores/toastStore";
import { s } from "./strings";

/** 与本机服务断开后，隔多久再连一次 */
const RECONNECT_MS = 4000;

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
}

export function viewOf(state: InsightState): View {
    const { reading, draft, thread, papers, ahead } = state;
    const shown = isLive(draft) ? draft : (reading ?? draft);
    const failed = shown === reading ? (draft?.error ?? "") : "";
    return { shown, failed, thread, papers, ahead };
}

export type Reading = ReturnType<typeof createReading>;

/** 读取并跟进一篇精读；须在组件内调用 */
export function createReading(id: string) {
    const polled = createPolled<View>(
        async () => viewOf(await api.getInsight(id)),
        (view) => isLive(view.shown) || isLive(view.thread.at(-1)),
    );
    const send = async (body: InsightRequest): Promise<boolean> => {
        try {
            polled.accept(viewOf(await api.requestInsight(id, body)));
            return true;
        } catch (cause) {
            toast.err(errText(cause), { key: `insight:${id}` });
            return false;
        }
    };
    void polled.refresh();
    // 内容已经在眼前时断开，自己接着连，不用人去点
    createEffect(() => {
        if (polled.loading() || !polled.error() || !polled.data()) return;
        const timer = setTimeout(() => void polled.refresh(), RECONNECT_MS);
        onCleanup(() => clearTimeout(timer));
    });
    return {
        id,
        view: polled.data,
        error: polled.error,
        retry: () => void polled.refresh(),
        /** 开始，或接着上次停下的地方写 */
        write: () => send({ action: "analyze", question: "" }),
        rewrite: () => send({ action: "refresh", question: "" }),
        stop: () => send({ action: "stop", question: "" }),
        ask: (question: string) => send({ action: "ask", question }),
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
    return s.readingPages(reading.pages);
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
