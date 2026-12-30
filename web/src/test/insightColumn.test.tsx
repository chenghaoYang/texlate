// @vitest-environment jsdom
// 阅读器右侧的精读栏：开合、点出处标出原文、Esc 一层层退、栏宽。
import { For } from "solid-js";
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
    type MockInstance,
} from "vitest";
import { api, type PassageSpot } from "../api/client";
import {
    columnOpen,
    follow,
    LIMITS,
    resize,
    setColumnOpen,
    setSpot,
    spot,
    width,
} from "../insight/column";
import InsightButton from "../insight/InsightButton";
import InsightColumn from "../insight/InsightColumn";
import { s } from "../insight/strings";
import { resetRouterForTest, route } from "../router";
import { settingsStore } from "../stores/settings";
import { commandSets } from "../ui/commands";
import { unlisted } from "./_keys";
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
import { flush } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.scrollTo ??= () => {};

const line = { left: 0.1, top: 0.2, width: 0.5, height: 0.02 };
const marks = () => [...document.querySelectorAll(".insight-mark i")];
const chips = () => [...document.querySelectorAll<HTMLElement>(".bk-cite")];
const lit = () =>
    chips()
        .filter((el) => el.getAttribute("aria-current"))
        .map((el) => el.textContent);
const esc = () =>
    window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    );
/** 等原文那一页停稳、标记画上 */
const settle = () =>
    vi.waitFor(() => expect(marks().length).toBeGreaterThan(0));

/** 左边的原文：三页都在眼前 */
function Original() {
    return (
        <div data-side="original">
            <div class="pdf-container">
                <For each={[1, 8, 9]}>
                    {(page) => (
                        <div class="page" data-page-number={page}>
                            <div class="textLayer" />
                        </div>
                    )}
                </For>
            </div>
        </div>
    );
}

async function open() {
    mountToBody(() => (
        <>
            <Original />
            <InsightButton />
            <InsightColumn id={ID} title="LiteFrame" />
        </>
    ));
    setColumnOpen(true);
    await flush();
    await flush();
}

let passage: MockInstance<typeof api.passage>;

beforeEach(() => {
    window.location.hash = `#/reader/${ID}`;
    resetRouterForTest();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
        new DOMRect(0, 0, 600, 800),
    );
    passage = vi
        .spyOn(api, "passage")
        .mockImplementation((_id, page) =>
            Promise.resolve<PassageSpot>({ page, lines: [line] }),
        );
    serveInsight({
        reading: reading({
            sections: [
                section(
                    "claim",
                    prose(
                        "又快又准。\n\n先看这句。[1][2]再看那句。[3]",
                        cite(8, "甲"),
                        cite(8, "乙"),
                        cite(9, "丙"),
                    ),
                ),
            ],
        }),
    });
});
afterEach(() => {
    vi.restoreAllMocks();
    setColumnOpen(false);
    setSpot(undefined);
    resize(LIMITS.usual);
});

describe("开合", () => {
    it("工具栏的按钮和快捷键命令开合同一栏", async () => {
        await open();
        const command = () =>
            commandSets()
                .flatMap(({ commands }) => commands)
                .find(({ id }) => id === "insight.column")!;
        expect(command().label).toBe(s.closeColumn);
        expect(unlisted("reader")).toEqual([]);
        command().run();
        expect(columnOpen()).toBe(false);
        expect(document.querySelector(".insight-column")).toBeNull();
        const button = document.querySelector("button")!;
        expect(button.getAttribute("aria-label")).toBe(s.openColumn);
        button.click();
        expect(document.querySelector(".insight-column")).toBeTruthy();
    });

    it("服务器模式没有本机助手，按钮、命令和右栏都不出现", async () => {
        vi.spyOn(settingsStore, "serverMode").mockReturnValue(true);
        await open();
        expect(document.querySelector("button")).toBeNull();
        expect(document.querySelector(".insight-column")).toBeNull();
    });
});

describe("点出处", () => {
    it("同一页引的几句一起标出，正在看的页码保持选中", async () => {
        await open();
        chips()[0].click();
        expect(lit()).toEqual(["p.8"]);
        await settle();
        expect(marks()).toHaveLength(2);
        expect(passage.mock.calls.map(([, , quote]) => quote)).toEqual([
            "甲",
            "乙",
        ]);
        expect(
            document.querySelector(".insight-mark")!.parentElement!.dataset
                .pageNumber,
        ).toBe("8");

        chips()[1].click();
        expect(lit()).toEqual(["p.9"]);
        expect(marks()).toEqual([]);
        await settle();
        expect(marks()).toHaveLength(1);
    });

    it("那一页不在眼前时翻过去，不多留一条后退记录", async () => {
        await open();
        const depth = history.length;
        document.querySelector('[data-page-number="9"]')!.remove();
        chips()[1].click();
        expect(route()).toMatchObject({ page: "reader", originalPage: 9 });
        expect(history.length).toBe(depth);
    });

    it("页面重画清掉了标记，会自己补上", async () => {
        await open();
        chips()[1].click();
        await settle();
        document.querySelector(".insight-mark")!.remove();
        await settle();
    });

    it("在那一页上找不到这句话时只翻页，不乱标", async () => {
        passage.mockResolvedValue({ page: 9, lines: [] });
        await open();
        chips()[1].click();
        await vi.waitFor(() => expect(passage).toHaveBeenCalled());
        await new Promise((done) => setTimeout(done, 100));
        expect(marks()).toEqual([]);
        expect(lit()).toEqual(["p.9"]);
    });

    it("从别处带着一处出处进来，右栏打开就停在那一处", async () => {
        follow({
            taskId: ID,
            target: { paper: KEY, page: 9, quote: "丙" },
            also: [],
        });
        await open();
        expect(lit()).toEqual(["p.9"]);
        await settle();
    });
});

describe("右栏关着", () => {
    const at = { paper: KEY, page: 9, quote: "丙" };
    const draw = () => {
        mountToBody(() => (
            <>
                <Original />
                <InsightColumn id={ID} title="LiteFrame" />
            </>
        ));
        return settle();
    };

    it("从整页精读点过来的那一处照样标在原文上，再按 Esc 撤掉", async () => {
        setSpot({ taskId: ID, target: at, also: [] });
        await draw();
        expect(document.querySelector(".insight-column")).toBeNull();
        esc();
        expect(marks()).toEqual([]);
        expect(spot()).toBeUndefined();
    });

    it("换个视图回来只补上标记，不再滚动", async () => {
        const scroll = vi
            .spyOn(Element.prototype, "scrollTo")
            .mockImplementation(() => {});
        setSpot({ taskId: ID, target: at, also: [] });
        await draw();
        expect(scroll).toHaveBeenCalledOnce();
        unmountLast();
        await draw();
        expect(scroll).toHaveBeenCalledOnce();
    });
});

describe("Esc", () => {
    it("先撤掉原文上的标记，再按才收起右栏", async () => {
        await open();
        chips()[0].click();
        await settle();
        esc();
        expect(marks()).toEqual([]);
        expect(spot()).toBeUndefined();
        expect(columnOpen()).toBe(true);
        esc();
        expect(columnOpen()).toBe(false);
    });
});

describe("栏宽", () => {
    const grip = () => document.querySelector<HTMLElement>(".insight-grip")!;
    const key = (name: string) =>
        grip().dispatchEvent(
            new KeyboardEvent("keydown", { key: name, bubbles: true }),
        );

    it("方向键调宽度，不超出范围，记得住，双击复原", async () => {
        await open();
        key("ArrowLeft");
        expect(width()).toBeGreaterThan(LIMITS.usual);
        expect(localStorage.getItem("texlate-insight-width")).toBe(
            String(width()),
        );
        for (let i = 0; i < 60; i++) key("ArrowRight");
        expect(width()).toBe(LIMITS.min);
        for (let i = 0; i < 60; i++) key("ArrowLeft");
        expect(width()).toBe(LIMITS.max);
        grip().dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        expect(width()).toBe(LIMITS.usual);
        expect(grip().getAttribute("aria-valuenow")).toBe(String(LIMITS.usual));
    });
});
