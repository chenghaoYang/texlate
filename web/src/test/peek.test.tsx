// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type PaperCard } from "../api/client";
import { closePeek, peek, peekPaper, type Step } from "../explore/papers";
import PeekHost from "../paper/PeekHost";
import { mountToBody } from "./helpers";

const card = (key: string): PaperCard => ({
    key,
    task_id: "",
    arxiv_id: "",
    title: key,
    title_zh: "",
    summary: "",
    abstract: "",
    published: "",
    image: "",
    art: { motif: "field", hue: 255, seed: 1 },
    topics: [],
    authors: [],
    reasons: [],
    org: "",
    match: 0,
    citations: null,
    likes: null,
    stars: null,
    views: null,
    saved: false,
    seen: true,
});

const press = (type: "keydown" | "keyup", key: string, repeat = false) =>
    window.dispatchEvent(
        new KeyboardEvent(type, { key, repeat, cancelable: true }),
    );

afterEach(() => {
    closePeek();
    vi.restoreAllMocks();
});

describe("论文速览", () => {
    const open = (step?: Step) => {
        vi.spyOn(api, "paperDetail").mockRejectedValue(new Error("没有样例"));
        mountToBody(() => <PeekHost />);
        peekPaper(card("甲"), undefined, step);
    };

    it("方向键在来源列表里换篇，来源说没有下一篇就留在原处", () => {
        const step = vi.fn((key: string) =>
            key === "ArrowDown" ? { paper: card("乙") } : undefined,
        );
        open(step);
        press("keydown", "ArrowDown");
        expect(peek()?.paper.key).toBe("乙");
        press("keydown", "ArrowUp");
        expect(peek()?.paper.key).toBe("乙");
        expect(step).toHaveBeenCalledTimes(2);
    });

    it("轻点空格留着，再按一次收起", async () => {
        open();
        press("keyup", " ");
        expect(peek()).toBeDefined();
        press("keydown", " ");
        await vi.waitFor(() => expect(peek()).toBeUndefined());
    });

    it("按住空格看一眼，松手就收起", async () => {
        const now = vi.spyOn(performance, "now").mockReturnValue(1000);
        open();
        press("keydown", " ", true);
        expect(peek()).toBeDefined();
        now.mockReturnValue(1400);
        press("keyup", " ");
        await vi.waitFor(() => expect(peek()).toBeUndefined());
    });
});
