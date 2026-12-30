// @vitest-environment jsdom
// 重排页两边空着多宽：版心的宽度可能比窗口晚一步才定下来，页边的目录要跟着出现。
// 哪些设置一改，宽表就要重新安排。

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { DocBlock, ReadingDocument } from "../api/client";
import { fitWide } from "../reader/reading/fit";
import ReadingPane from "../reader/reading/ReadingPane";
import type { Reflow } from "../reader/state/reflow";
import { setHyphens, tune } from "../typography/settings";
import { mountToBody } from "./helpers";

vi.mock("../reader/reading/fit", async (load) => ({
    ...(await load<typeof import("../reader/reading/fit")>()),
    fitWide: vi.fn(),
}));

const WINDOW = 1440;
const COLUMN = 684;

const heading = (id: string, en: string): DocBlock =>
    ({
        type: "heading",
        id,
        level: 1,
        number: id,
        text: { seq: null, en: [en], zh: null },
    }) as unknown as DocBlock;
const paper: ReadingDocument = {
    title: null,
    authors: [],
    published: "",
    blocks: [heading("1", "Introduction"), heading("2", "Method")],
    references: [],
    labels: {},
};
const reflow = {
    doc: () => paper,
    trouble: () => undefined,
    busy: () => false,
    retry: () => {},
} as unknown as Reflow;

const open = () =>
    mountToBody(() => (
        <ReadingPane
            reflow={reflow}
            title="A paper"
            shown
            start={null}
            onReady={() => {}}
            onDispose={() => {}}
            onScroll={() => {}}
            onPanes={() => {}}
        />
    ));

beforeEach(() => localStorage.clear());
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it("样式表晚到、版心随后才变窄时，页边的目录照样出现", async () => {
    const reports = new Set<() => void>();
    vi.stubGlobal(
        "ResizeObserver",
        class {
            constructor(report: () => void) {
                reports.add(report);
            }
            observe() {}
            disconnect() {}
        },
    );
    let column = WINDOW;
    const width = (box: HTMLElement, name: string, value: () => number) =>
        box.className.includes(name) ? value() : 0;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
        function (this: HTMLElement) {
            return width(this, "read-scroll", () => WINDOW);
        },
    );
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
        function (this: HTMLElement) {
            return width(this, "read-page", () => column);
        },
    );
    const page = open();
    const report = () => reports.forEach((tell) => tell());
    const outline = () => page.querySelector(".read-toc");
    report();
    await vi.waitFor(() => expect(outline()).toBeTruthy());
    expect(outline()!.classList.contains("roomy")).toBe(false);

    column = COLUMN;
    report();
    expect(outline()!.classList.contains("roomy")).toBe(true);
});

it("改了对照时原文的字号，宽表重新安排；只改断字就不用", async () => {
    vi.stubGlobal(
        "ResizeObserver",
        class {
            observe() {}
            disconnect() {}
        },
    );
    const page = open();
    await vi.waitFor(() =>
        expect(page.querySelector(".read-page.ready")).toBeTruthy(),
    );
    const fits = () => vi.mocked(fitWide).mock.calls.length;
    // 头一次改动总要量一遍，从这里开始数
    setHyphens(false);
    const before = fits();
    expect(before).toBeGreaterThan(0);
    tune({ second: 1 });
    expect(fits()).toBe(before + 1);
    setHyphens(true);
    expect(fits()).toBe(before + 1);
});
