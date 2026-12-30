// @vitest-environment jsdom
// 真的阅读器配真的 PDF.js，按读者的做法从头走到尾。单独一层测不出来的，
// 是两边各自都对、合在一起却不对：查找带着页面乱跳，捏合之后手指底下换了地方。

import { getDocument } from "pdfjs-dist";
import { createComponent } from "solid-js";
import { render } from "solid-js/web";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { lineRect, makePdf, pdfResponse } from "./_paperkit";

const saved = vi.hoisted(() => vi.fn<(data: Uint8Array) => void>());
// 应用用的那一版要新近的浏览器，Node 还缺它要的几个方法；另一版自己带着
vi.mock("pdfjs-dist", async () => {
    // 它一载入就看自己在哪里跑，所以先布置好；解析线程就在本线程里
    await import("./_paperkit");
    // @ts-expect-error -- 这个文件没有带类型
    await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
    return import("pdfjs-dist/legacy/build/pdf.mjs");
});
vi.mock("pdfjs-dist/web/pdf_viewer.mjs", async () => {
    await import("pdfjs-dist");
    const real = await import("pdfjs-dist/legacy/web/pdf_viewer.mjs");
    return {
        ...real,
        DownloadManager: class extends real.DownloadManager {
            downloadData(data: Uint8Array) {
                saved(data);
            }
        },
    };
});
vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({ default: "" }));

import type { DualChunk, Highlight, ReaderInfo } from "../api/client";
import Reader from "../pages/Reader";
import { commandSets } from "../ui/commands";
import { clearReadingCacheForTest } from "../reader/state/readerStore";
import { arxivSnap } from "./_readerkit";

const ID = "t1";
const PATIENCE = { timeout: 15_000, interval: 20 };

/** 每页几句，原文与译文一一对应 */
const LINES = [
    ["Large models answer slowly.", "Grosse Modelle antworten langsam."],
    ["A draft model writes ahead.", "Ein Entwurfsmodell schreibt voraus."],
    ["The target model checks it.", "Das Zielmodell prueft es."],
    ["Throughput doubles in practice.", "Der Durchsatz verdoppelt sich."],
    ["Quality does not change.", "Die Guete bleibt gleich."],
    ["Long drafts help the most.", "Lange Entwuerfe helfen am meisten."],
] as const;
const PER_PAGE = 2;
const pageOf = (seq: number) => Math.floor(seq / PER_PAGE) + 1;
const pdfOf = (side: 0 | 1) =>
    makePdf(
        [0, 1, 2].map((page) =>
            LINES.slice(page * PER_PAGE, (page + 1) * PER_PAGE).map(
                (pair) => pair[side],
            ),
        ),
    );

const place = (seq: number) => ({
    page: pageOf(seq),
    fraction: lineRect(1, seq % PER_PAGE)[2] / 10_000,
});
const beads = LINES.map((_, seq) => {
    const box = [lineRect(pageOf(seq), seq % PER_PAGE)];
    return { s: seq, e: box, z: box };
});
const chunks = LINES.map(([en, zh], seq): DualChunk => ({
    seq,
    en,
    zh,
    status: "ok",
    ph: {},
}));

let info: ReaderInfo;
let highlights: Highlight[];
let dispose = () => {};

const json = (body: unknown) =>
    new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
    });
const answers: Record<string, () => Response> = {
    [`/api/task/${ID}`]: () => json(arxivSnap(ID)),
    [`/api/task/${ID}/reader`]: () => json(info),
    [`/api/task/${ID}/highlights`]: () => json({ highlights }),
    [`/api/files/${ID}`]: () => json({ artifacts: {} }),
    "/en.pdf": () => pdfResponse(pdfOf(0)),
    "/zh.pdf": () => pdfResponse(pdfOf(1)),
    "/dual.json": () =>
        json({
            version: 2,
            documents: {
                original: { version: "en" },
                translated: { version: "zh" },
            },
            chunks,
        }),
    "/sentmap.json": () => json({ v: 1, beads }),
};

type Side = "original" | "translated";
const pane = (side: Side) =>
    document.querySelector<HTMLElement>(
        `.pane-pdf[data-side="${side}"] .pdf-container`,
    )!;
const shown = () =>
    (["original", "translated"] as const).filter(
        (side) => pane(side)?.clientWidth,
    );
const lineIn = (side: Side, words: string) =>
    [...pane(side).querySelectorAll<HTMLElement>(".textLayer span")].find(
        (span) => span.textContent.includes(words),
    );
const press = (key: string, more: KeyboardEventInit = {}, on?: Element) =>
    (on ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
            ...more,
        }),
    );
const until = (check: () => void) => vi.waitFor(check, PATIENCE);
/** 这一栏的字已经排好，可以点、可以找 */
const ready = (side: Side, words: string) =>
    until(() => expect(lineIn(side, words)).toBeDefined());
const rest = (ms: number) => new Promise((next) => setTimeout(next, ms));

/** 照命令表里登记的那样执行 */
async function run(id: string) {
    const command = () =>
        commandSets()
            .flatMap((set) => set.commands)
            .find((one) => one.id === id);
    await until(() => expect(command()).toBeDefined());
    command()!.run();
}

/** 打开这篇。`mode` 与读到的地方照上次留下的 */
function open(reading: ReaderInfo["reading"]) {
    info = { ...info, reading };
    dispose = render(
        () => createComponent(Reader, { taskId: ID }),
        document.body,
    );
}
const at = (page: number) => ({ page, fraction: 0, viewport: 0 });

beforeEach(() => {
    saved.mockReset();
    highlights = [];
    info = {
        view: "pdf",
        alignment: { kind: "pages" },
        documents: {
            original: { version: "en", pages: 3, url: "/en.pdf" },
            translated: { version: "zh", pages: 3, url: "/zh.pdf" },
        },
        dual_url: "/dual.json",
        sentmap_url: "/sentmap.json",
        seqpos: Object.fromEntries(
            LINES.map((_, seq) => [seq, { o: place(seq), t: place(seq) }]),
        ),
    };
    vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL) => {
            const url = new URL(
                input instanceof Request ? input.url : input,
                location.href,
            );
            const answer = answers[url.pathname];
            return Promise.resolve(
                answer?.() ?? new Response("{}", { status: 404 }),
            );
        }),
    );
});
afterEach(async () => {
    dispose();
    await rest(0);
    document.body.replaceChildren();
    clearReadingCacheForTest();
    localStorage.clear();
    vi.unstubAllGlobals();
});

it("查找时边输边标，页面不动；按回车才翻过去", async () => {
    open({ mode: "original", positions: { original: at(3) } });
    await ready("original", "Quality");
    await until(() => expect(pane("original").scrollTop).toBeGreaterThan(0));
    const before = pane("original").scrollTop;

    await run("reader-find");
    const field = () => document.querySelector<HTMLInputElement>(".fb-input");
    await until(() => expect(field()).not.toBeNull());
    const input = field()!;
    input.value = "draft model";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await until(() =>
        expect(document.querySelectorAll(".fb-hit-row")).toHaveLength(1),
    );
    // PDF.js 停手四分之一秒后才去各页找字，这时最容易跟着翻走
    await rest(600);
    expect(pane("original").scrollTop).toBe(before);

    press("Enter", {}, input);
    await until(() =>
        expect(pane("original").scrollTop).toBeLessThan(before / 2),
    );
});

it("只开着一栏时点一句，另一栏打开，两边都停在这一句", async () => {
    open({ mode: "translated", positions: { translated: at(2) } });
    await ready("translated", "Durchsatz");
    expect(shown()).toEqual(["translated"]);
    await until(() => expect(pane("translated").scrollTop).toBeGreaterThan(0));

    const line = lineIn("translated", "Durchsatz")!;
    const { left, top, height } = line.getBoundingClientRect();
    const point = {
        bubbles: true,
        cancelable: true,
        clientX: left + 20,
        clientY: top + height / 2,
    };
    const send = (type: string) =>
        line.dispatchEvent(new MouseEvent(type, point));
    // 停上去就亮，说明句子的位置已经取到
    await until(() => {
        send("pointermove");
        expect(document.querySelector(".sa-hot")).not.toBeNull();
    });
    for (const type of ["pointerdown", "pointerup", "click"]) send(type);

    await until(() => expect(shown()).toEqual(["original", "translated"]));
    await ready("original", "Throughput");
    const topOf = (side: Side, words: string) =>
        lineIn(side, words)!.getBoundingClientRect().top;
    await until(() =>
        expect(
            Math.abs(
                topOf("original", "Throughput") -
                    topOf("translated", "Durchsatz"),
            ),
        ).toBeLessThan(40),
    );
    for (const side of ["original", "translated"] as const)
        await until(() =>
            expect(pane(side).querySelector(".sa-active")).not.toBeNull(),
        );
});

it("捏合放大以后，手指底下还是原来那一处", async () => {
    open({ mode: "original", positions: { original: at(2) } });
    await ready("original", "Throughput");
    await until(() => expect(pane("original").scrollTop).toBeGreaterThan(0));
    const finger = { x: 500, y: 300 };
    /** 手指底下是第几页的哪一处 */
    const under = () => {
        const page = [...pane("original").querySelectorAll(".page")].find(
            (one) => one.getBoundingClientRect().bottom > finger.y,
        )!;
        const box = page.getBoundingClientRect();
        return {
            page: page.getAttribute("data-page-number"),
            across: (finger.x - box.left) / box.width,
            down: (finger.y - box.top) / box.height,
        };
    };
    const wide = () =>
        pane("original").querySelector(".page")!.getBoundingClientRect().width;
    const before = { ...under(), wide: wide() };
    for (let i = 0; i < 5; i++) {
        const wheel = new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            deltaY: -10,
        });
        Object.defineProperties(wheel, {
            clientX: { value: finger.x },
            clientY: { value: finger.y },
        });
        pane("original").dispatchEvent(wheel);
    }
    await until(() => expect(wide()).toBeGreaterThan(before.wide * 1.1));
    await until(() => {
        const now = under();
        expect(now.page).toBe(before.page);
        expect(now.down).toBeCloseTo(before.down, 2);
        expect(now.across).toBeCloseTo(before.across, 2);
    });
});

it("没打开过的一栏，标着的高亮也写进下载的那一份", async () => {
    highlights = [
        {
            id: "h1",
            side: "original",
            version: "en",
            text: "draft model",
            page: 1,
            rect: [72, 645, 160, 665],
            rotation: 0,
            color: "#fff066",
            outline: [[72, 645, 72, 665, 160, 665, 160, 645]],
            boxes: [72, 645, 160, 665],
            before: "A ",
            after: " writes ahead.",
        },
    ];
    open({ mode: "translated", positions: {} });
    await ready("translated", "Grosse");
    await run("reader-annotated-original");
    await until(() => expect(saved).toHaveBeenCalled());
    expect(shown()).toEqual(["translated"]);

    const copy = await getDocument({ data: saved.mock.calls[0][0] }).promise;
    const marks = await (await copy.getPage(1)).getAnnotations();
    expect(marks.map((mark) => mark.subtype)).toEqual(["Highlight"]);
});
