// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedbackRequest, PaperCard } from "../api/client";
import { card } from "./_papers";

/** 等到排队的请求都发出去、答复都处理完 */
const flush = () => new Promise((resolve) => setTimeout(resolve));

/** 一个由用例决定何时应答的后端；没写成的请求不改它的列表 */
async function open() {
    vi.resetModules();
    const { api } = await import("../api/client");
    const papers = await import("../explore/papers");
    const { toast } = await import("../stores/toastStore");
    const { undo } = await import("../stores/undo");
    const kept = new Map<string, PaperCard>();
    const waiting: ((ok: boolean) => void)[] = [];
    const sent: string[] = [];
    const reply = (name: string, write: () => void) =>
        new Promise<{ papers: PaperCard[] }>((resolve, reject) => {
            sent.push(name);
            waiting.push((ok) => {
                if (!ok) return reject(new Error("没有连上"));
                write();
                resolve({ papers: [...kept.values()] });
            });
        });
    vi.spyOn(api, "feedback").mockImplementation(
        ({ key, keys = [], signal }: FeedbackRequest) => {
            const all = key ? [key, ...keys] : keys;
            return reply(`${signal} ${all.join("、")}`, () => {
                for (const name of all)
                    if (signal === "save")
                        kept.set(name, card(name, { saved: true }));
                    else if (signal === "unsave") kept.delete(name);
            });
        },
    );
    vi.spyOn(api, "savedPapers").mockImplementation(() =>
        reply("读取", () => {}),
    );
    /** 依次应答最早的几个请求，true 是写成了 */
    const answer = async (...results: boolean[]) => {
        for (const ok of results) {
            await flush();
            waiting.shift()!(ok);
        }
        await flush();
    };
    return { ...papers, toast, undo, kept, sent, waiting, answer };
}

type App = Awaited<ReturnType<typeof open>>;
let app: App;
const paper = card("甲");

beforeEach(async () => {
    app = await open();
});
afterEach(() => {
    vi.restoreAllMocks();
});

describe("稍后读", () => {
    it("连按两次，按次序写入，最后界面和服务端都是没保存", async () => {
        void app.toggleSaved(paper);
        expect(app.isSaved(paper)).toBe(true);
        void app.toggleSaved(paper);
        expect(app.isSaved(paper)).toBe(false);
        await app.answer(true, true);
        expect(app.sent).toEqual(["save 甲", "unsave 甲"]);
        expect(app.isSaved(paper)).toBe(false);
        expect(app.kept.size).toBe(0);
    });

    it("前一次的答复晚到，盖不住后来的改动", async () => {
        void app.toggleSaved(paper);
        void app.toggleSaved(paper);
        await flush();
        expect(app.waiting).toHaveLength(1);
        await app.answer(true);
        expect(app.isSaved(paper)).toBe(false);
        expect(app.savedPapers()).toEqual([]);
        await app.answer(true);
        expect(app.isSaved(paper)).toBe(false);
    });

    it("第二次没写成，回到第一次写成的样子", async () => {
        void app.toggleSaved(paper);
        void app.toggleSaved(paper);
        await app.answer(true, false);
        expect(app.isSaved(paper)).toBe(true);
        await app.answer(true);
        expect(app.sent.at(-1)).toBe("读取");
        expect(app.isSaved(paper)).toBe(true);
        expect(app.kept.has("甲")).toBe(true);
    });

    it("两次都没写成，重读也没读到，界面不停在没存上的样子", async () => {
        void app.toggleSaved(paper);
        void app.toggleSaved(paper);
        void app.toggleSaved(paper);
        await app.answer(false, false, false);
        expect(app.isSaved(paper)).toBe(false);
        await app.answer(false, false, false);
        expect(app.isSaved(paper)).toBe(false);
        expect(app.toast.toasts().some((x) => x.kind === "err")).toBe(true);
    });

    it("一秒内连按三次算一步，撤销一次就回到最初", async () => {
        for (let i = 0; i < 3; i++) void app.toggleSaved(paper);
        await app.answer(true, true, true);
        expect(app.isSaved(paper)).toBe(true);
        expect(app.undo()).toBe(true);
        await app.answer(true, true, true);
        expect(app.isSaved(paper)).toBe(false);
        expect(app.kept.size).toBe(0);
        expect(app.undo()).toBe(false);
    });

    it("读取列表期间又点了保存，不被旧列表盖住", async () => {
        void app.loadSaved();
        await flush();
        void app.toggleSaved(paper);
        await app.answer(true);
        expect(app.isSaved(paper)).toBe(true);
        await app.answer(true);
        expect(app.savedPapers().map(({ key }) => key)).toEqual(["甲"]);
    });

    it("以服务端的列表为准，名片上写着已保存也不算", async () => {
        const stale = card("乙", { saved: true });
        expect(app.isSaved(stale)).toBe(true);
        void app.loadSaved();
        await app.answer(true);
        expect(app.isSaved(stale)).toBe(false);
    });

    it("保存之后收入论文库，换了键也还认得", async () => {
        app.kept.set("task:1", card("task:1", { arxiv_id: "2501.1" }));
        void app.loadSaved();
        await app.answer(true);
        expect(app.isSaved(card("arxiv:2501.1"))).toBe(true);
    });

    it("保存之后收入论文库，从库里也移得出去", async () => {
        const before = card("arxiv:2501.1", { arxiv_id: "2501.1" });
        const after = card("task:1", { arxiv_id: "2501.1v2" });
        void app.toggleSaved(before);
        await app.answer(true);
        // 清单里那张名片也带着编号
        app.kept.set(before.key, before);
        void app.loadSaved(true);
        await app.answer(true);
        expect(app.isSaved(after)).toBe(true);
        void app.toggleSaved(after);
        await app.answer(true);
        expect(app.sent.at(-1)).toBe("unsave arxiv:2501.1");
        expect(app.isSaved(after)).toBe(false);
        expect(app.isSaved(before)).toBe(false);
    });

    it("几篇一起保存只写一次，没写成就一起还原", async () => {
        const both = [paper, card("乙")];
        const look = () => both.map((one) => app.isSaved(one));
        const saving = app.send(both, "save");
        expect(look()).toEqual([true, true]);
        await app.answer(true);
        await saving;
        expect(app.sent).toEqual(["save 甲、乙"]);
        const leaving = app.send(both, "unsave").catch(() => "没写成");
        expect(look()).toEqual([false, false]);
        await app.answer(false);
        expect(await leaving).toBe("没写成");
        expect(look()).toEqual([true, true]);
    });

    it("撤销没写成时保留这一步，可以再撤销一次", async () => {
        void app.toggleSaved(paper);
        await app.answer(true);
        app.undo();
        expect(app.isSaved(paper)).toBe(false);
        await app.answer(false);
        expect(app.isSaved(paper)).toBe(true);
        await app.answer(true);
        app.undo();
        await app.answer(true);
        expect(app.isSaved(paper)).toBe(false);
        expect(app.kept.size).toBe(0);
    });
});

describe("多推与少推", () => {
    it.each(["more", "less"] as const)(
        "撤销 %s 是收回这句话，不是反过来再说一句",
        async (signal) => {
            void app.react(paper, signal);
            await app.answer(true);
            app.undo();
            await app.answer(true);
            expect(app.sent).toEqual([`${signal} 甲`, "undo 甲"]);
            expect(app.isHidden(paper)).toBe(false);
        },
    );
});

describe("不再显示", () => {
    it("没写成就放回来", async () => {
        void app.react(paper, "hide");
        expect(app.isHidden(paper)).toBe(true);
        await app.answer(false);
        expect(app.isHidden(paper)).toBe(false);
    });

    it("后一次写成了，前一次没写成不影响它", async () => {
        void app.react(paper, "hide");
        void app.react(paper, "hide");
        await app.answer(false, true);
        expect(app.isHidden(paper)).toBe(true);
    });

    it("撤销没写成时仍然收着", async () => {
        void app.react(paper, "hide");
        await app.answer(true);
        app.undo();
        expect(app.isHidden(paper)).toBe(false);
        await app.answer(false);
        expect(app.isHidden(paper)).toBe(true);
    });
});
