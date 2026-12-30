// @vitest-environment jsdom
// 整页精读：点出处先看原句再去原文，和右栏停在同一处，Esc 一层层退。
import type { Component } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { columnOpen, setColumnOpen, setSpot, spot } from "../insight/column";
import InsightColumn from "../insight/InsightColumn";
import InsightPage from "../insight/InsightPage";
import { s } from "../insight/strings";
import { navigate, resetRouterForTest, route } from "../router";
import { hold } from "../typography/settings";
import { mountToBody, unmountLast } from "./helpers";
import {
    cite,
    ID,
    KEY,
    prose,
    reading,
    section,
    serveInsight,
} from "./_insightkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
Element.prototype.scrollIntoView ??= () => {};

const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const view = () =>
    document.querySelector<HTMLElement>(".insight-view, .insight-scroll")!;
const chip = () => document.querySelector<HTMLElement>(".bk-cite")!;
const pointed = () => chip().getAttribute("aria-current") === "true";
const card = () => document.querySelector<HTMLElement>(".bk-cite-card");
const esc = () =>
    (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", {
            key: "Escape",
            bubbles: true,
            cancelable: true,
        }),
    );

async function open(
    Part: Component<{ id: string; title: string }> = InsightPage,
) {
    mountToBody(() => <Part id={ID} title="LiteFrame" />);
    await pass(20); // 内容到了，再等一帧
}

beforeEach(() => {
    vi.useFakeTimers();
    window.location.hash = `#/reader/${ID}`;
    resetRouterForTest();
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    setColumnOpen(false);
    setSpot(undefined);
});

describe("刚打开", () => {
    it("没写过的只给一段邀请，不自己开写", async () => {
        const server = serveInsight();
        await open();
        await pass(5000);
        expect(document.body.textContent).toContain(s.emptyTitle);
        expect(server.send).not.toHaveBeenCalled();
    });

    it("焦点落在正文上，空格和方向键直接翻页；正在别处打字时不抢", async () => {
        serveInsight({ reading: reading() });
        await open();
        expect(document.activeElement).toBe(view());
        unmountLast();
        const field = document.body.appendChild(
            document.createElement("input"),
        );
        field.focus();
        await open();
        expect(document.activeElement).toBe(field);
    });
});

describe("点出处", () => {
    beforeEach(() => void serveInsight({ reading: reading() }));

    it("先留住原句，点「在原文里看」才去那一页，不替人打开右栏", async () => {
        await open();
        const depth = history.length;
        chip().click();
        await pass(200);
        expect(card()?.textContent).toContain("第 8 页的话");
        expect(route()).not.toHaveProperty("originalPage");
        card()!.querySelector("button")!.click();
        expect(route()).toMatchObject({ taskId: ID, originalPage: 8 });
        expect(history.length).toBe(depth);
        expect(spot()?.target.page).toBe(8);
        expect(columnOpen()).toBe(false);
    });

    const at = { paper: KEY, page: 8, quote: "第 8 页的话" };

    it("换个视图回来还指着那一处，离开这篇就不指了", async () => {
        setSpot({ taskId: ID, target: at, also: [] });
        await open();
        expect(pointed()).toBe(true);
        unmountLast();
        await open();
        expect(pointed()).toBe(true);
        navigate({ page: "tasks" });
        unmountLast();
        expect(spot()).toBeUndefined();
    });

    it("Esc 先收起卡片，再按才不指着那一处", async () => {
        setSpot({ taskId: ID, target: at, also: [] });
        await open();
        chip().click();
        await pass(200);
        esc();
        expect(card()).toBeNull();
        expect(pointed()).toBe(true);
        esc();
        expect(pointed()).toBe(false);
    });
});

describe("停在哪里", () => {
    const parts = (["claim", "method", "evidence", "trust"] as const).map(
        (name) => section(name, prose(`${name}。[1]`, cite(1))),
    );
    /** jsdom 不排版：让每一节都一样高，跟着滚动区上移 */
    const layout = (height: number) =>
        vi
            .spyOn(HTMLElement.prototype, "getBoundingClientRect")
            .mockImplementation(function (this: HTMLElement) {
                const view = this.closest<HTMLElement>(
                    ".insight-view, .insight-scroll",
                );
                if (!view || this === view) return new DOMRect(0, 0, 600, 400);
                const all = [...view.querySelectorAll("[data-part]")];
                const part = this.closest("[data-part]");
                const at = part ? all.indexOf(part) : all.length;
                const top = at * height - view.scrollTop;
                return new DOMRect(0, top, 600, height);
            });
    /** 眼前最上面的是第几节，又滚过了它几成 */
    const readTo = (height: number) => (view().scrollTop + 24) / height;
    const scrollTo = async (top: number) => {
        view().scrollTop = top;
        view().dispatchEvent(new Event("scroll"));
        await pass(300);
    };

    it("整页读到哪里，右栏就从哪里接着，栏宽不同也对得上", async () => {
        serveInsight({ reading: reading({ sections: parts }) });
        layout(300);
        await open();
        expect(view().scrollTop).toBe(0);
        await scrollTo(450);
        unmountLast();
        layout(500);
        setColumnOpen(true);
        await open(InsightColumn);
        expect(readTo(500)).toBeCloseTo((450 + 24) / 300);
    });

    it("改字号时停在读到的那一行，还没往下读就留在开头", async () => {
        serveInsight({ reading: reading({ sections: parts }) });
        layout(300);
        await open();
        hold(() => layout(500));
        expect(view().scrollTop).toBe(0);
        layout(300);
        await scrollTo(450);
        hold(() => layout(500));
        expect(readTo(500)).toBeCloseTo((450 + 24) / 300);
    });

    it("重写过的从头看起", async () => {
        const server = serveInsight({ reading: reading({ sections: parts }) });
        layout(300);
        await open();
        await scrollTo(450);
        unmountLast();
        server.state.reading!.started_at += 1000;
        serveInsight(server.state);
        await open();
        expect(view().scrollTop).toBe(0);
    });

    it("接着写半份时停在原处，写完也不动；换成另一份才从头看起", async () => {
        const half = reading({ status: "stopped", sections: parts });
        const server = serveInsight({ draft: half });
        layout(300);
        await open();
        await scrollTo(450);
        const press = async (name: string) => {
            [...document.querySelectorAll("button")]
                .find((el) => el.textContent === name)!
                .click();
            await pass(20);
        };
        await press(s.resume);
        Object.assign(server.state, {
            reading: { ...server.state.draft, status: "done" },
            previous: reading({ sections: parts }),
            draft: null,
        });
        await pass(1000);
        expect(document.querySelector(".insight-progress")).toBeNull();
        expect(view().scrollTop).toBe(450);
        await press(s.swap);
        expect(view().scrollTop).toBe(0);
    });

    it("回来时先摆出上次看到的，不等服务答复", async () => {
        const server = serveInsight({ reading: reading() });
        await open();
        unmountLast();
        server.load.mockReturnValue(new Promise(() => {}));
        await open();
        expect(document.querySelector(".insight-verdict")).toBeTruthy();
    });
});
