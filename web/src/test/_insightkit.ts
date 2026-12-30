// 精读测试共用：样例，和一个内存里的精读服务。动作只改状态，写作与回答的进展由
// 用例自己安排：改 server.state，再让时间往前走一秒，界面就会去取。
import { vi } from "vitest";
import {
    api,
    type AskTurn,
    type Cite,
    type InsightReading,
    type InsightSection,
    type InsightState,
    type ProseBlock,
} from "../api/client";
import { lastSeen } from "../insight/reading";
import { settingsStore } from "../stores/settings";
import { clearUndo } from "../stores/undo";
import { card } from "./_papers";

export const ID = "t1";
export const KEY = `task:${ID}`;

export const cite = (page: number, quote = `第 ${page} 页的话`): Cite => ({
    paper: KEY,
    page,
    quote,
    found: true,
    numbers: false,
    said: [],
});
export const prose = (text: string, ...cites: Cite[]): ProseBlock => ({
    type: "prose",
    text,
    cites,
});
export const section = (
    name: InsightSection["name"],
    ...blocks: InsightSection["blocks"]
): InsightSection => ({ name, blocks });

export const seconds = () => Date.now() / 1000;

export const reading = (
    over: Partial<InsightReading> = {},
): InsightReading => ({
    status: "done",
    stage: "",
    writing: null,
    sections: [
        section("claim", prose("又快又准。[1]\n\n代价是要训练。", cite(8))),
    ],
    followups: [],
    dropped: 0,
    garbled: 0,
    error: "",
    agent: "claude",
    model: "",
    pages: 12,
    unread: [],
    thought: 0,
    legacy: false,
    abstract_only: false,
    started_at: 100,
    first_at: 140,
    finished_at: 160,
    ...over,
});
export const writing = (over: Partial<InsightReading> = {}): InsightReading =>
    reading({
        status: "running",
        stage: "reading",
        started_at: seconds(),
        first_at: null,
        finished_at: null,
        sections: [],
        ...over,
    });

export const turn = (
    question: string,
    over: Partial<AskTurn> = {},
): AskTurn => ({
    question,
    status: "done",
    steps: [],
    blocks: [prose(`${question}的回答。`)],
    followups: [],
    missing: [],
    dropped: 0,
    garbled: 0,
    error: "",
    agent: "claude",
    model: "",
    started_at: seconds(),
    finished_at: seconds(),
    ...over,
});

/** 现在由 Codex 来写，另外还装了 Antigravity；换谁来写都存得上 */
export function installAssistants() {
    vi.spyOn(settingsStore, "loaded").mockReturnValue(true);
    vi.spyOn(settingsStore, "settings").mockReturnValue({
        explore_agent: "codex",
    });
    vi.spyOn(settingsStore, "agents").mockReturnValue(["codex", "agy"]);
    vi.spyOn(api, "agentTrials").mockResolvedValue({ trials: {} });
    return vi.spyOn(settingsStore, "save").mockResolvedValue({});
}

type Given = Partial<InsightState> & { previous?: InsightReading | null };

export function serveInsight(given: Given = {}) {
    lastSeen.clear(); // 每个用例从没看过开始
    clearUndo();
    const state: InsightState & { previous: InsightReading | null } = {
        reading: null,
        previous: null,
        draft: null,
        thread: [],
        papers: { [KEY]: card(KEY, { task_id: ID, title: "LiteFrame" }) },
        source: "ready",
        ahead: 0,
        pace: null,
        ...given,
    };
    const copy = () => Promise.resolve(structuredClone(state));
    const load = vi.spyOn(api, "getInsight").mockImplementation(copy);
    const send = vi
        .spyOn(api, "requestInsight")
        .mockImplementation((_id, { action, question = "" }) => {
            const last = state.thread.at(-1);
            if (action === "ask" && last?.question === question)
                last.status = "running";
            else if (action === "ask")
                state.thread.push(
                    turn(question, { status: "running", blocks: [] }),
                );
            else if (action === "restore")
                [state.reading, state.previous] = [
                    state.previous,
                    state.reading,
                ];
            else if (action === "stop_answer") last!.status = "stopped";
            else if (action === "stop")
                state.draft = state.reading
                    ? null
                    : { ...state.draft!, status: "stopped" };
            else
                state.draft = writing({
                    sections:
                        (action === "analyze" && state.draft?.sections) || [],
                });
            return copy();
        });
    return { state, load, send };
}
