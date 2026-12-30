// @vitest-environment jsdom
// 重排页上的查找条：和 PDF 那一栏用同一个，打开、打字、前后跳都一样；关上、切走、卸下之后，
// 页面上什么也不留。

import { createSignal } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { DocBlock, DualChunk, ReadingDocument } from "../api/client";
import ReadingPane, { type ReadingHandle } from "../reader/reading/ReadingPane";
import type { Reflow } from "../reader/state/reflow";
import { setView } from "../typography/settings";
import { $$, press, text, type } from "./_dom";
import { dropLines, stubHighlights, stubLines } from "./_findkit";
import { mountToBody, unmountLast } from "./helpers";

const ROWS: DualChunk[] = [
    { seq: 1, en: "The loss of BERT drops.", zh: "BERT的损失下降。" },
    { seq: 2, en: "Trees grow tall.", zh: "树会长高。" },
    { seq: 3, en: "Its loss is low.", zh: "损失很低，BERT也是。" },
];
const paper: ReadingDocument = {
    title: null,
    authors: [],
    published: "",
    blocks: ROWS.map(({ seq, en, zh }): DocBlock => ({
        type: "para",
        id: `p${seq}`,
        text: { seq, en: [en!], zh: [zh!] },
    })),
    references: [],
    labels: {},
};
const reflow = {
    doc: () => paper,
    trouble: () => undefined,
    busy: () => false,
    retry: () => {},
} as unknown as Reflow;

let handle: ReadingHandle;
let marks: ReturnType<typeof stubHighlights>;
let setShown: (shown: boolean) => void;
let setChunks: (chunks: readonly DualChunk[] | undefined) => void;

const count = () => text($$(".fb-count")[0]);
const hits = () => marks.all().map(String);
const heard = (tally: string) => vi.waitFor(() => expect(count()).toBe(tally));
const silent = () => {
    expect($$(".findbar")).toHaveLength(0);
    expect(marks.registry.size).toBe(0);
};

beforeEach(async () => {
    localStorage.clear();
    setView("zh");
    marks = stubHighlights();
    stubLines(() => $$(".read-scroll")[0]);
    // 只看一种语言时另一种藏着，和样式表里一样
    document.head.innerHTML = `<style>
        [data-view="zh"] .read-pair > [lang="en"] { display: none }
        [data-view="en"] .read-pair > [lang="zh"] { display: none }
    </style>`;
    const [shown, show] = createSignal(true);
    const [chunks, bring] = createSignal<readonly DualChunk[] | undefined>(
        ROWS,
    );
    setShown = show;
    setChunks = bring;
    mountToBody(() => (
        <ReadingPane
            reflow={reflow}
            title="A paper"
            shown={shown()}
            start={null}
            chunks={chunks()}
            onReady={(ready) => (handle = ready)}
            onDispose={() => {}}
            onScroll={() => {}}
            onPanes={() => {}}
        />
    ));
    await vi.waitFor(() =>
        expect($$(".read-page.ready .read-p")).toHaveLength(3),
    );
});
afterEach(() => {
    setView("zh");
    dropLines();
    document.head.replaceChildren();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it("打开就能打字，停一下查出来，回车去下一处，到头绕回来", async () => {
    handle.openFind();
    await vi.waitFor(() =>
        expect(document.activeElement).toBe($$(".fb-input")[0]),
    );
    await type(".fb-input", "损失");
    await heard("1/2");
    expect(hits()).toEqual(["损失", "损失"]);
    press("Enter");
    expect(count()).toBe("2/2");
    press("Enter");
    expect(count()).toBe("1/2");
    press("Enter", { shiftKey: true });
    expect(count()).toBe("2/2");
});

it("带着选中的词打开，马上就查；开着时再带一个来，换成新的", () => {
    handle.openFind("损失");
    expect(count()).toBe("1/2");
    expect($$<HTMLInputElement>(".fb-input")[0].value).toBe("损失");
    handle.openFind("树");
    expect(count()).toBe("1/1");
});

it("Esc 关上，高亮撤掉，焦点回到正文", () => {
    expect(handle.escOpen("find")).toBe(false);
    handle.openFind("损失");
    expect(handle.escOpen("find")).toBe(true);
    expect(handle.escOpen("cite")).toBe(false);
    handle.escClose("cite");
    expect(hits()).toHaveLength(2);
    handle.escClose("find");
    silent();
    expect(document.activeElement).toBe($$(".read-scroll")[0]);
});

it("切到别的视图就关上，切回来也不自己打开", () => {
    handle.openFind("损失");
    setShown(false);
    silent();
    setShown(true);
    silent();
});

it("换了语言，查的是换过来的那一种；对照着看时两种一起查", async () => {
    handle.openFind("BERT");
    expect(count()).toBe("1/2");
    setView("en");
    await heard("1/1");
    setView("pair");
    await vi.waitFor(() => expect(count()).toMatch(/\/3$/));
});

it("只在原文里有的词，停在对应的译文上，并且说明白", () => {
    handle.openFind("trees");
    expect(count()).toBe("1/1");
    expect(hits()).toEqual(["树会长高。"]);
    expect($$(".fb-note")).toHaveLength(1);
    handle.openFind("损失");
    expect($$(".fb-note")).toHaveLength(0);
});

it("译块晚到时，刚才没查到的词自己补查", async () => {
    setChunks(undefined);
    handle.openFind("trees");
    expect(marks.registry.size).toBe(0);
    setChunks(ROWS);
    await heard("1/1");
    expect(hits()).toEqual(["树会长高。"]);
});

it("离开这篇论文，高亮一起撤走", () => {
    handle.openFind("损失");
    expect(marks.registry.size).toBe(2);
    unmountLast();
    expect(marks.registry.size).toBe(0);
});
