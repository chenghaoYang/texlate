// @vitest-environment jsdom
// 重排页两边空着多宽：版心的宽度可能比窗口晚一步才定下来，页边的目录要跟着出现。

import { afterEach, expect, it, vi } from "vitest";

import type { DocBlock, ReadingDocument } from "../api/client";
import ReadingPane from "../reader/reading/ReadingPane";
import type { Reflow } from "../reader/state/reflow";
import { mountToBody } from "./helpers";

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
    const page = mountToBody(() => (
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
    const report = () => reports.forEach((tell) => tell());
    const outline = () => page.querySelector(".read-toc");
    report();
    await vi.waitFor(() => expect(outline()).toBeTruthy());
    expect(outline()!.classList.contains("roomy")).toBe(false);

    column = COLUMN;
    report();
    expect(outline()!.classList.contains("roomy")).toBe(true);
});
