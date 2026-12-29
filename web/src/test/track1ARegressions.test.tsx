// @vitest-environment jsdom
// Batch 1 Track 1A 回归测试：
// - commands.ts: cite.alphaxiv 直链打开 + 全部剪贴板命令成功/失败 toast 回执
// - cursor.ts: t 译文预览 / c 复制视觉 toast 回调
// - RefsPanel: 遮罩点击关闭 + >5 条客户端搜索过滤
// - i18n: 英文单复数 *One 键与 retxDone 成功文案

import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";

import {
    makeCmdCtx,
    registerCommands,
    Registry,
    type CmdCtx,
    type CmdDeps,
} from "../reader/cmd/commands";
import type { HitCtx } from "../reader/cmd/hitContext";
import { makeCursor, segmentDoc } from "../reader/cmd/cursor";
import RefsPanel from "../reader/cards/RefsPanel";
import type { CiteTranslate } from "../reader/cite/citeTranslate";
import { t } from "../i18n";
import { t as tEn } from "../i18n/en";

let dispose: (() => void) | undefined;

afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
    vi.restoreAllMocks();
});

const baseHit = (): HitCtx => ({
    sel: {
        text: "hello",
        trimmed: "hello",
        inChunk: true,
        chunks: ["0"],
        range: null,
    },
    cite: {
        targetKind: "bib",
        targetExists: true,
        bibkey: "k1",
        entryText: "Author (2024)",
        cardFillable: true,
        arxivId: "2401.00001",
        doi: "10.1000/xyz",
        targetId: "bib.k1",
        targetEl: null,
        anchorEl: null,
    },
    math: {
        tex: "x^2",
        mathml: "<math><msup><mi>x</mi><mn>2</mn></msup></math>",
        el: null,
    },
    sent: { sid: null, bead: null },
    chunk: {
        key: "0",
        intSeq: 1,
        kind: "other",
        el: null,
        counterpartAvail: true,
        pending: false,
        hasText: true,
        hasEn: true,
        hasZh: true,
        zhUntranslated: false,
        hasNontext: false,
        hasPh: false,
    },
    paneSide: "en",
    view: "html",
    caps: {
        discover: true,
        linkScheme: true,
        assist: false,
        navBack: false,
        navFwd: false,
        findInPane: true,
        retx: false,
    },
    target: null,
});

describe("Track 1A: commands.ts alphaxiv 与复制 toast", () => {
    it("cite.alphaxiv 直接 openUrl 跳转且不调 discoverOverview", async () => {
        const reg = registerCommands(new Registry<CmdCtx>());
        const openUrl = vi.fn();
        const discoverOverview = vi.fn();
        const deps: CmdDeps = { openUrl, discoverOverview };

        const ok = await reg.run("cite.alphaxiv", makeCmdCtx(baseHit(), deps));
        expect(ok).toBe(true);
        expect(openUrl).toHaveBeenCalledWith(
            "https://www.alphaxiv.org/abs/2401.00001",
        );
        expect(discoverOverview).not.toHaveBeenCalled();
    });

    it("全部剪贴板命令成功弹 toastOk，失败弹 toastErr", async () => {
        const reg = registerCommands(new Registry<CmdCtx>());
        const copyIds = [
            "sel.copy",
            "sel.copyPair",
            "cite.copy",
            "math.copyMathml",
            "chunk.copySrc",
            "chunk.copyZh",
            "chunk.copyPair",
            "chunk.copyLink",
        ];

        for (const id of copyIds) {
            const toastOk = vi.fn();
            const toastErr = vi.fn();
            const okDeps: CmdDeps = {
                writeText: vi.fn().mockResolvedValue(undefined),
                chunkText: (_k, lang) => (lang === "en" ? "EN" : "ZH"),
                chunkLink: () => "https://example.test/#/reader/t1?seq=1",
                toastOk,
                toastErr,
            };
            await reg.run(id, makeCmdCtx(baseHit(), okDeps));
            expect(toastOk, `${id} ok`).toHaveBeenCalledWith(t.reader.copied);
            expect(toastErr, `${id} ok err`).not.toHaveBeenCalled();

            const toastOk2 = vi.fn();
            const toastErr2 = vi.fn();
            const errDeps: CmdDeps = {
                writeText: vi.fn().mockRejectedValue(new Error("denied")),
                chunkText: (_k, lang) => (lang === "en" ? "EN" : "ZH"),
                chunkLink: () => "https://example.test/#/reader/t1?seq=1",
                toastOk: toastOk2,
                toastErr: toastErr2,
            };
            await reg.run(id, makeCmdCtx(baseHit(), errDeps));
            expect(toastOk2, `${id} fail ok`).not.toHaveBeenCalled();
            expect(toastErr2, `${id} fail`).toHaveBeenCalledWith(
                t.reader.copyLatex.failed,
            );
        }
    });
});

describe("Track 1A: cursor.ts 视觉 toast 反馈", () => {
    it("t 译文预览与 c 复制均触发 onNotify", async () => {
        document.body.innerHTML =
            `<div id="pEn" class="pane" tabindex="0" data-side="original">` +
            `<div id="bEn" class="pane-html-body"><div data-chunk="0">Hello world.</div></div></div>` +
            `<div id="pZh" class="pane" tabindex="0" data-side="translated">` +
            `<div id="bZh" class="pane-html-body"><div data-chunk="0">你好世界。</div></div></div>`;
        const pEn = document.getElementById("pEn")!;
        const bEn = document.getElementById("bEn")!;
        const bZh = document.getElementById("bZh")!;
        const sEn = segmentDoc(bEn, "en");
        const sZh = segmentDoc(bZh, "zh");
        const onNotify = vi.fn();
        Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: { writeText: vi.fn().mockResolvedValue(undefined) },
        });
        if (!("scrollIntoView" in Element.prototype)) {
            Object.defineProperty(Element.prototype, "scrollIntoView", {
                configurable: true,
                value: () => {},
            });
        }

        const cur = makeCursor({
            pane: pEn,
            body: bEn,
            sents: sEn,
            otherSents: sZh,
            onNotify,
        });
        try {
            cur.enter();
            pEn.focus();
            sEn[0]!.marker.dispatchEvent(
                new KeyboardEvent("keydown", { key: "t", bubbles: true }),
            );
            expect(onNotify).toHaveBeenCalledWith("info", "你好世界。");

            sEn[0]!.marker.dispatchEvent(
                new KeyboardEvent("keydown", { key: "c", bubbles: true }),
            );
            await Promise.resolve();
            expect(onNotify).toHaveBeenCalledWith(
                "ok",
                expect.stringContaining("5"),
            );
        } finally {
            cur.dispose();
        }
    });
});

describe("Track 1A: RefsPanel 遮罩关闭与搜索过滤", () => {
    const fakeCt = {
        setAuthHost: vi.fn(),
        submit: vi.fn(),
        preflight: vi.fn(),
        submitAll: vi.fn(),
    } as unknown as CiteTranslate;

    it("点击 .refs-backdrop 关闭抽屉，>5 条显示搜索框并过滤结果", () => {
        const onClose = vi.fn();
        const entries = Array.from({ length: 6 }, (_, i) => ({
            key: `k${i}`,
            label: `[${i + 1}]`,
            text: i === 2 ? "Attention Is All You Need" : `Paper number ${i}`,
            order: i + 1,
        }));

        dispose = render(
            () => <RefsPanel entries={entries} ct={fakeCt} onClose={onClose} />,
            document.body,
        );

        const search = document.querySelector<HTMLInputElement>(
            ".refs-panel-search input",
        );
        expect(search).not.toBeNull();
        search!.value = "attention";
        search!.dispatchEvent(new Event("input", { bubbles: true }));
        expect(document.querySelectorAll(".refs-row")).toHaveLength(1);

        search!.value = "no-such-paper";
        search!.dispatchEvent(new Event("input", { bubbles: true }));
        expect(document.querySelectorAll(".refs-row")).toHaveLength(0);
        expect(document.querySelector(".refs-empty")).not.toBeNull();

        const refsClose = document.querySelector<HTMLButtonElement>(
            ".refs-panel-head .ui-icon",
        );
        expect(refsClose).not.toBeNull();
        expect(refsClose!.querySelector("svg.tx-icon")).not.toBeNull();
        expect(refsClose!.textContent?.trim()).toBe("");

        document
            .querySelector<HTMLElement>(".refs-backdrop")!
            .dispatchEvent(new MouseEvent("click", { bubbles: true }));
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});

describe("Track 1A: i18n 单复数", () => {
    it("英文单复数键与 retxDone 成功说明就绪", () => {
        expect(tEn.cite.citedByOne).toBe("{n} citation");
        expect(tEn.citeTran.failedChunksOne).toBe("{n} chunk failed");
        expect(tEn.usages.countOne).toBe("{n} usage");
        expect(tEn.live.retxDone).toBe("Passage retranslated");
    });
});
