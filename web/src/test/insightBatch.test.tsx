// @vitest-environment jsdom
// 批量精读窗口：每篇写到哪一步，挑几篇写、写完其余的、全部停下、旧版换新版。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    api,
    type InsightBatchRequest,
    type InsightBrief,
    type InsightPace,
} from "../api/client";
import InsightBatch from "../insight/InsightBatch";
import { s } from "../insight/strings";
import type { Entry } from "../library/entries";
import { toast } from "../stores/toastStore";
import { tidySpaces } from "../text/typeset";
import { snap } from "./_taskkit";
import { mountToBody, unmountLast } from "./helpers";
import { installAssistants, serveInsight } from "./_insightkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const entry = (id: string): Entry => {
    const task = snap(id, { title: id.toUpperCase() });
    return { id, task, editions: [task] };
};
const brief = (over: Partial<InsightBrief> = {}): InsightBrief => ({
    status: "done",
    agent: "claude",
    takeaway: "又快又准。",
    error: "",
    written: 6,
    questions: 0,
    legacy: false,
    finished_at: 100,
    ...over,
});

/** 内存里的批量服务：开始的排上队，停下的停在原处 */
function serve(
    papers: Record<string, InsightBrief>,
    pace: InsightPace | null = null,
) {
    const copy = () =>
        Promise.resolve(structuredClone({ papers, pace, abreast: 3 }));
    return {
        papers,
        load: vi.spyOn(api, "insights").mockImplementation(copy),
        send: vi
            .spyOn(api, "batchInsights")
            .mockImplementation(({ action, tasks }) => {
                for (const id of tasks)
                    papers[id] = brief({
                        status: action === "stop" ? "stopped" : "queued",
                        takeaway: "",
                        written: 0,
                    });
                return copy();
            }),
    };
}

const words = (selector: string) =>
    [...document.querySelectorAll(selector)].map((el) =>
        el.textContent.replaceAll("\u200b", "").trim(),
    );
const button = (name: string) =>
    [...document.querySelectorAll<HTMLButtonElement>("button")].find((el) =>
        [el.textContent, el.getAttribute("aria-label")].includes(name),
    );
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const asked = (action: InsightBatchRequest["action"], ...tasks: string[]) => ({
    action,
    tasks,
});

async function open(...ids: string[]) {
    mountToBody(() => <InsightBatch papers={ids.map(entry)} />);
    button(s.batchOpen)!.click();
    await pass();
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe("批量精读", () => {
    it("写好的给一句结论，没写完的说停在哪里，按钮只算还没写好的", async () => {
        serve({
            a: brief(),
            b: brief({ status: "stopped", written: 2 }),
            c: brief({ status: "error", error: "额度用完了" }),
        });
        await open("a", "b", "c", "d");
        expect(words(".insight-row strong")).toEqual(["A", "B", "C", "D"]);
        expect(words(".insight-row small")).toEqual([
            "又快又准。",
            s.rowStopped(2),
            "额度用完了",
        ]);
        expect(button(s.startRest(3))).toBeTruthy();
    });

    it("一次写完其余的：排上队，写好一篇更新一篇", async () => {
        const server = serve({ a: brief() });
        await open("a", "b", "c");
        button(s.startRest(2))!.click();
        await pass();
        expect(server.send).toHaveBeenCalledWith(asked("analyze", "b", "c"));
        expect(words(".insight-batch > p")).toEqual([s.batchBusy(0, 2, "")]);
        server.papers.b = brief({ takeaway: "刚写好。" });
        await pass(1000);
        expect(words(".insight-row small")).toContain("刚写好。");
    });

    it("勾了几篇就只写这几篇", async () => {
        const server = serve({});
        await open("a", "b", "c");
        document.querySelector<HTMLElement>("#insight-pick-b")!.click();
        button(s.startPicked(1))!.click();
        await pass();
        expect(server.send).toHaveBeenCalledWith(asked("analyze", "b"));
    });

    it("全部停止只停正在写和排着队的", async () => {
        const server = serve({
            a: brief(),
            b: brief({ status: "running" }),
            c: brief({ status: "queued" }),
        });
        await open("a", "b", "c", "d");
        button(s.stopAll)!.click();
        await pass();
        expect(server.send).toHaveBeenCalledWith(asked("stop", "b", "c"));
    });

    it("按进度筛选后，按钮只管眼前这些", async () => {
        const server = serve({
            a: brief(),
            b: brief({ status: "stopped" }),
        });
        await open("a", "b", "c");
        button(`${s.failed} 1`)!.click();
        expect(words(".insight-row strong")).toEqual(["B"]);
        button(s.resumeAll(1))!.click();
        await pass();
        expect(server.send).toHaveBeenCalledWith(asked("analyze", "b"));
    });

    it("额度用完时可以换个助手，把没写好的都接着写完", async () => {
        installAssistants();
        const why = "Codex 额度用完了，1 月 5 日 07:43 恢复";
        const broke = { status: "error", error: why, agent: "codex" } as const;
        const server = serve({ a: brief(), b: brief(broke) });
        await open("a", "b", "c");
        button("换 Antigravity 写")!.click();
        await pass();
        expect(server.send).toHaveBeenCalledWith(asked("analyze", "b", "c"));
    });

    it("都写好了才提换掉早期的文字版，并说明会用额度", async () => {
        const server = serve({ a: brief(), b: brief({ legacy: true }) });
        await open("a", "b", "c");
        expect(button(s.renewAll(1))).toBeUndefined();
        unmountLast();
        await open("a", "b");
        expect(words(".insight-batch > p")[0]).toContain(s.renewCost);
        button(s.renewAll(1))!.click();
        await pass();
        expect(server.send).toHaveBeenCalledWith(asked("refresh", "b"));
    });

    it("换新版时额度用完，说清没换成的原因，换个助手接着换新版", async () => {
        installAssistants();
        const why = "Codex 额度用完了，1 月 5 日 07:43 恢复";
        const kept = { legacy: true, error: why, agent: "codex" } as const;
        const server = serve({ a: brief(kept), b: brief({ legacy: true }) });
        await open("a", "b");
        expect(words(".insight-row small")).toEqual([
            s.rowKept(why),
            "又快又准。",
        ]);
        button("换 Antigravity 写")!.click();
        await pass();
        expect(server.send).toHaveBeenCalledWith(asked("refresh", "a", "b"));
    });

    it("写到一半断开，说明情况，自己重新连上", async () => {
        const server = serve({ a: brief({ status: "running" }) });
        await open("a");
        server.load.mockRejectedValueOnce(new Error("断开了"));
        await pass(1000);
        expect(words(".insight-batch > p")).toEqual([s.offline]);
        await pass(4000);
        expect(words(".insight-batch > p")).toEqual([s.batchBusy(1, 0, "")]);
    });

    it("没开始成时给一句提示，提示停在底部按钮上面；关掉窗口就不用让了", async () => {
        const server = serve({});
        const room = () =>
            document.documentElement.style.getPropertyValue("--bottom-bar");
        await open("a", "b");
        expect(room()).not.toBe("");
        server.send.mockRejectedValueOnce(new Error("连不上本机服务"));
        button(s.startAll(2))!.click();
        await pass();
        expect(toast.toasts().at(-1)?.text).toBe("连不上本机服务");
        unmountLast();
        expect(room()).toBe("");
    });

    it("要写多久按同时写几篇来算，跟着勾选和进度变", async () => {
        const time = () => words(".insight-batch > footer > small");
        serve({}, { first: 40, whole: 60 });
        await open("a", "b", "c", "d", "e", "f", "g");
        expect(time()).toEqual(["约 3 分钟"]);
        document.querySelector<HTMLElement>("#insight-pick-b")!.click();
        expect(time()).toEqual(["约 1 分钟"]);
        button(s.unpick)!.click();
        button(s.startAll(7))!.click();
        await pass();
        expect(words(".insight-batch > p")).toEqual([
            s.batchBusy(0, 7, "约 3 分钟"),
        ]);
    });

    it.each([
        [38, "约 40 秒"],
        [71, "约 1 分钟"],
        [92, "约 1 分半钟"],
        [325, "约 5 分半钟"],
        [800, "约 13 分钟"],
        [6000, "约 1 个半小时"],
        [10_900, "约 3 小时"],
    ])("%i 秒说成%s", (seconds, told) => {
        expect(s.batchTime(seconds)).toBe(told);
    });

    it("点一篇写好的，打开它的精读", async () => {
        serve({ a: brief() });
        const { load } = serveInsight();
        await open("a");
        document.querySelector<HTMLElement>(".insight-row-about")!.click();
        await pass();
        expect(load).toHaveBeenCalledWith("a");
        expect(document.querySelectorAll("dialog[open]")).toHaveLength(2);
    });

    it("筛选里没有能精读的论文时说明这里会有什么", async () => {
        serve({});
        await open();
        expect(document.body.textContent).toContain(
            tidySpaces(s.batchNoneText),
        );
    });
});
