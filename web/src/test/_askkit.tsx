// _askkit —— 提问页用例共用的样例、内存里的提问服务，以及挂载与操作的办法。

import { afterEach, beforeEach, expect, vi } from "vitest";
import {
    api,
    ApiError,
    type AskRequest,
    type AskThread,
    type AskTurn,
    type BarsBlock,
} from "../api/client";
import AskPage from "../explore/ask/AskPage";
import { setItem, setPapers, setText, setWeb } from "../explore/ask/draft";
import { isHalted } from "../explore/ask/session";
import { resetRouterForTest } from "../router";
import { clearUndo } from "../stores/undo";
import { card } from "./_papers";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

export const turn = (
    question: string,
    over: Partial<AskTurn> = {},
): AskTurn => ({
    question,
    status: "done",
    steps: [],
    blocks: [],
    followups: [],
    missing: [],
    dropped: 0,
    garbled: 0,
    error: "",
    agent: "claude",
    model: "",
    started_at: 100,
    finished_at: 130,
    ...over,
});
export const thread = (
    id: string,
    turns: AskTurn[],
    over: Partial<AskThread> = {},
): AskThread => ({
    id,
    title: turns[0]?.question ?? "",
    scope: [],
    turns,
    papers: {},
    updated_at: 0,
    ...over,
});
export const bars = (title = "通过率"): BarsBlock => ({
    type: "bars",
    title,
    unit: "%",
    better: "higher",
    note: "",
    omitted: 0,
    items: ["甲", "乙"].map((label, i) => ({
        label,
        value: 40 + i,
        group: "",
        highlight: false,
        cite: null,
    })),
});

/** 内存里的提问服务。问题发来先停在「正在回答」，答完由用例自己安排 */
export function serve(...known: AskThread[]) {
    const threads = new Map(known.map((item) => [item.id, item]));
    const gone = new Map<string, AskThread>();
    const list = () => ({
        suggestions: [
            { question: "成绩从哪来？", papers: ["arxiv:3"] },
            { question: "这两篇差在哪？", papers: ["arxiv:3", "arxiv:4"] },
            {
                question: "这三篇先读哪篇？",
                papers: ["arxiv:4", "arxiv:3", "arxiv:5"],
            },
        ],
        papers: Object.fromEntries(
            ["GRPO", "PPO", "逐步验证"].map((short_zh, i) => {
                const key = `arxiv:${i + 3}`;
                return [key, card(key, { short_zh })];
            }),
        ),
        threads: [...threads.values()].map(
            ({ id, title, turns, updated_at }) => ({
                id,
                title,
                turns: turns.length,
                status: turns.at(-1)!.status,
                updated_at,
            }),
        ),
    });
    const copy = <T,>(value: T) => Promise.resolve(structuredClone(value));
    const last = (id: string) => threads.get(id)!.turns.at(-1)!;
    const move = (id: string, from: typeof threads, to: typeof threads) => {
        to.set(id, from.get(id)!);
        from.delete(id);
        return copy(list());
    };
    const running = { status: "running", finished_at: null } as const;
    return {
        threads,
        asks: vi.spyOn(api, "asks").mockImplementation(() => copy(list())),
        ideas: vi
            .spyOn(api, "askIdeas")
            .mockImplementation(() => copy({ suggestions: [], papers: {} })),
        detail: vi
            .spyOn(api, "paperDetail")
            .mockImplementation(() =>
                Promise.reject(new ApiError(404, "没有这篇论文")),
            ),
        thread: vi
            .spyOn(api, "askThread")
            .mockImplementation((id) =>
                threads.has(id)
                    ? copy(threads.get(id)!)
                    : Promise.reject(new ApiError(404, "没有这段提问")),
            ),
        ask: vi
            .spyOn(api, "ask")
            .mockImplementation(({ question, thread_id }) => {
                const id = thread_id || "new";
                const now = threads.get(id) ?? thread(id, [turn(question)]);
                // 没答成的同一句让位给这一次，写好的半份先留着
                const old = now.turns.find(
                    (each) => each.question === question && isHalted(each),
                );
                now.turns = [
                    ...now.turns.filter(
                        (each) => each !== old && threads.has(id),
                    ),
                    turn(question, { ...running, blocks: old?.blocks ?? [] }),
                ];
                threads.set(id, now);
                return copy(now);
            }),
        stop: vi.spyOn(api, "stopAsk").mockImplementation((id) => {
            Object.assign(last(id), { status: "stopped", finished_at: 130 });
            return copy(threads.get(id)!);
        }),
        resume: vi.spyOn(api, "resumeAsk").mockImplementation((id) => {
            Object.assign(last(id), running, { error: "" });
            return copy(threads.get(id)!);
        }),
        remove: vi
            .spyOn(api, "deleteAsk")
            .mockImplementation((id) => move(id, threads, gone)),
        restore: vi
            .spyOn(api, "restoreAsk")
            .mockImplementation((id) => move(id, gone, threads)),
    };
}

export const $ = <T extends HTMLElement>(selector: string) =>
    document.querySelector<T>(selector)!;
export const button = (name: string) =>
    [...document.querySelectorAll<HTMLButtonElement>("button, a")].find(
        (el) => (el.getAttribute("aria-label") ?? el.textContent) === name,
    );
export const words = (selector: string) =>
    [...document.querySelectorAll(selector)].map((el) =>
        el.textContent.replaceAll("\u200b", ""),
    );
export const field = () => $<HTMLTextAreaElement>("textarea");
export const type = (text: string) => {
    field().focus();
    field().value = text;
    field().setSelectionRange(text.length, text.length);
    field().dispatchEvent(new InputEvent("input", { bubbles: true }));
};
export const press = (key: string, over: KeyboardEventInit = {}) =>
    field().dispatchEvent(
        new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
            ...over,
        }),
    );
export const sent = (body: Partial<AskRequest>) =>
    expect.objectContaining<Partial<AskRequest>>(body);

/** 什么时候答复、答复什么，由用例自己安排 */
export function later<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => (resolve = done));
    return { promise, resolve };
}

export async function open(hash = "#/ask") {
    window.location.hash = hash;
    resetRouterForTest();
    mountToBody(() => <AskPage />);
    await flush();
    await flush();
}

beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(680);
    vi.spyOn(api, "savedPapers").mockResolvedValue({
        papers: [
            card("arxiv:1", { title: "Agentless: Demystifying Agents" }),
            card("arxiv:2", { title: "Cost-Aware Pretraining" }),
        ],
    });
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearUndo();
    setText("");
    setItem(undefined);
    setPapers([]);
    setWeb(true);
});
