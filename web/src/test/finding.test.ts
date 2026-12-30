// @vitest-environment jsdom
// 查找条的开关：左右两栏共用一条，重排页转给它自己的那条，精读页没有。

import { createRoot, createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFinding } from "../reader/cmd/finding";
import type { ReaderStore } from "../reader/state/readerStore";
import type { Mode } from "../reader/state/views";

let stop: () => void;
afterEach(() => {
    stop();
    document.body.innerHTML = "";
});

function setup(first: Mode) {
    const [mode, setMode] = createSignal<Mode>(first);
    let reflowOpen = false;
    const reading = {
        openFind: vi.fn(() => (reflowOpen = true)),
        escOpen: (layer: string) => layer === "find" && reflowOpen,
        escClose: vi.fn((layer: string) => {
            if (layer === "find") reflowOpen = false;
        }),
    };
    const dispatch = vi.fn();
    const pane = document.createElement("div");
    pane.tabIndex = 0;
    document.body.append(pane);
    const setWantSecondary = vi.fn();
    const store = {
        mode,
        reading: () => reading,
        active: () => "translated",
        handles: () => ({
            translated: {
                el: pane,
                session: { eventBus: { dispatch }, findController: {} },
            },
        }),
        setWantSecondary,
    } as unknown as ReaderStore;
    const finding = createRoot((dispose) => {
        stop = dispose;
        return createFinding(store);
    });
    return { finding, setMode, reading, dispatch, pane, setWantSecondary };
}

describe("查找条的开关", () => {
    it("左右两栏：带着选中的词打开，关上后撤掉标记，焦点回到论文", () => {
        const { finding, dispatch, pane, setWantSecondary } = setup("split");
        finding.show("attention");
        expect(finding.open()).toBe(true);
        expect(finding.seed()).toEqual({ text: "attention", seq: 1 });
        expect(setWantSecondary).toHaveBeenCalledWith(true);
        finding.show("attention");
        expect(finding.seed()?.seq).toBe(2);
        finding.close();
        expect(finding.showing()).toBe(false);
        expect(dispatch).toHaveBeenCalledWith("findbarclose", {});
        expect(document.activeElement).toBe(pane);
    });

    it("重排页：打开和关上的都是它自己的那条", () => {
        const { finding, reading } = setup("reading");
        expect(finding.can()).toBe(true);
        finding.show("query");
        expect(reading.openFind).toHaveBeenCalledWith("query");
        expect(finding.open()).toBe(false);
        expect(finding.showing()).toBe(true);
        finding.close();
        expect(finding.showing()).toBe(false);
    });

    it("精读页没有查找条；换过去时开着的那条收起，不抢焦点", () => {
        const { finding, setMode, pane } = setup("split");
        finding.show();
        setMode("insight");
        expect(finding.open()).toBe(false);
        expect(document.activeElement).not.toBe(pane);
        expect(finding.can()).toBe(false);
        finding.show();
        expect(finding.showing()).toBe(false);
    });
});
