// selCmdreg —— Registry 类型安全谓词语义 + commands 表审计。
// 覆盖：duplicate id、unregister 幂等、visible/enabled/eval、run/runUnchecked、
// byKey 注册序分发、内置 18 条命令的 id/i18n/sec 与各自的出现条件、chunk.retx pending
// 与多段语义。

import { describe, expect, it } from "vitest";
import {
    makeCmdCtx,
    registerCommands,
    Registry,
    SECTION_ORDER,
    type CmdCtx,
    type Command,
} from "../reader/cmd/commands";
import { tPath } from "../i18n";
import type { HitCtx } from "../reader/cmd/hitContext";

// ============================================================ Registry 语义

type TestCtx = {
    a?: boolean | number;
    b?: boolean;
    en?: boolean | number;
    x?: boolean;
};

const mk = (
    id: string,
    over: Partial<Command<TestCtx>> = {},
): Command<TestCtx> => ({
    id,
    title: `menu.${id}`,
    run: () => {},
    ...over,
});

describe("Registry", () => {
    it("duplicate id rejected at register time", () => {
        const r = new Registry<TestCtx>().register(mk("a"));
        expect(() => r.register(mk("a"))).toThrow(/duplicate/);
    });
    it("unregister removes + is idempotent-false on second call", () => {
        const r = new Registry<TestCtx>().register(mk("a"));
        expect(r.unregister("a")).toBe(true);
        expect(r.unregister("a")).toBe(false);
        expect(r.size).toBe(0);
    });
    it("visible = when pass; enabled = when + enableWhen", () => {
        const r = new Registry<TestCtx>()
            .register(mk("v1", { when: (c) => !!c.a }))
            .register(mk("v2", { when: (c) => !!c.b }))
            .register(
                mk("v3", {
                    when: (c) => !!c.a,
                    enableWhen: (c) => !!c.en,
                }),
            );
        const ctx: TestCtx = { a: 1 };
        expect(r.visible(ctx).map((c) => c.id)).toEqual(["v1", "v3"]);
        expect(r.enabled(ctx).map((c) => c.id)).toEqual(["v1"]);
        // enableWhen 满足后启用——visible 集不变（disabled 不 hidden）
        expect(r.enabled({ a: 1, en: 1 }).map((c) => c.id)).toEqual([
            "v1",
            "v3",
        ]);
        // eval() = 可见集别名
        expect(r.eval(ctx).map((c) => c.id)).toEqual(["v1", "v3"]);
    });
    it("run() refuses invisible/disabled; runUnchecked bypasses gates", async () => {
        const log: string[] = [];
        const r = new Registry<TestCtx>()
            .register({
                ...mk("a", { when: (c) => !!c.x }),
                run: () => void log.push("a"),
            })
            .register({
                ...mk("b", { enableWhen: (c) => !!c.en }),
                run: () => void log.push("b"),
            });
        expect(await r.run("a", {})).toBe(false);
        expect(await r.run("b", {})).toBe(false); // enableWhen 未满足
        expect(log).toEqual([]);
        expect(await r.run("b", { en: 1 })).toBe(true);
        expect(await r.runUnchecked("a", {})).toBe(true);
        expect(await r.run("missing", {})).toBe(false);
        expect(log).toEqual(["b", "a"]);
    });
    it("byKey dispatches first when+enabled match in register order", async () => {
        const log: string[] = [];
        const r = new Registry<TestCtx>()
            .register({
                ...mk("a", { keys: ["s"], when: (c) => !!c.x }),
                run: () => void log.push("a"),
            })
            .register({
                ...mk("b", { keys: ["s"] }),
                run: () => void log.push("b"),
            });
        const hit = r.byKey("s", {});
        expect(hit?.id).toBe("b"); // a 的 when 不过 → 落到 b
        const hit2 = r.byKey("s", { x: true });
        expect(hit2?.id).toBe("a"); // 注册序优先
        expect(r.byKey("q", {})).toBeUndefined();
    });
});

// ============================================================ commands 表审计

const EMPTY: HitCtx = {
    sel: {
        text: "",
        trimmed: "",
        arxivId: null,
        inChunk: false,
        singleChunk: false,
        chunks: [],
        range: null,
    },
    cite: {
        targetKind: null,
        targetExists: false,
        bibkey: null,
        entryText: null,
        cardFillable: false,
        arxivId: null,
        doi: null,
        targetId: null,
        targetEl: null,
        anchorEl: null,
    },
    math: { tex: null, mathml: null, el: null },
    sent: { sid: null, bead: null },
    chunk: {
        key: null,
        intSeq: null,
        kind: null,
        el: null,
        counterpartAvail: false,
        pending: false,
        hasEn: false,
        hasZh: false,
        zhUntranslated: false,
        hasNontext: false,
    },
    view: "dom",
    paneSide: "en",
    caps: {
        findInPane: false,
        assist: false,
        retx: false,
        discover: false,
        navBack: false,
        navFwd: false,
        linkScheme: false,
    },
    target: null,
};
type Lanes = {
    [K in "sel" | "cite" | "math" | "chunk" | "caps"]?: Partial<HitCtx[K]>;
};
const hitOf = (over: Lanes = {}): HitCtx => ({
    ...EMPTY,
    sel: { ...EMPTY.sel, ...over.sel },
    cite: { ...EMPTY.cite, ...over.cite },
    math: { ...EMPTY.math, ...over.math },
    chunk: { ...EMPTY.chunk, ...over.chunk },
    caps: { ...EMPTY.caps, ...over.caps },
});

describe("registerCommands", () => {
    const reg = () => registerCommands(new Registry<CmdCtx>());
    const ids = (list: readonly Command<CmdCtx>[]) => list.map((c) => c.id);
    const shown = (over: Lanes) =>
        ids(reg().visible(makeCmdCtx(hitOf(over), {})));

    it("registers exactly the 18 spec items, not the excluded five", () => {
        expect(ids(reg().all()).sort()).toEqual(
            [
                "sel.copy",
                "sel.copyPair",
                "sel.find",
                "cite.card",
                "cite.jump",
                "cite.copy",
                "cite.arxiv",
                "cite.doi",
                "cite.alphaxiv",
                "math.copyMathml",
                "chunk.copySrc",
                "chunk.copyZh",
                "chunk.copyPair",
                "chunk.retx",
                "chunk.copyLink",
                "pane.find",
                "pane.navBack",
                "pane.navFwd",
            ].sort(),
        );
        for (const excluded of [
            "sel.explain",
            "sel.xlat",
            "math.copyTex", // 由 copyLatexHost 登记
            "chunk.copyTex",
            "cite.usages", // 由 commandBus 登记
        ])
            expect(reg().get(excluded)).toBeUndefined();
    });
    it("is idempotent — second call replaces, no dup-throw", () => {
        const r = reg();
        registerCommands(r);
        registerCommands(r);
        expect(r.size).toBe(18);
    });
    it("every id has i18n label and a known sec", () => {
        const secs = new Set<string>(SECTION_ORDER);
        for (const c of reg().all()) {
            expect(tPath(c.title), c.id).toBeTruthy();
            expect(secs.has(c.sec!), `${c.id}.sec`).toBe(true);
            expect(c.title).toBe(`menu.${c.id}`);
        }
    });

    it("什么也没指着时一条也没有", () => {
        expect(shown({})).toEqual([]);
    });
    it.each<[string, Lanes, string[]]>([
        [
            "选了字",
            { sel: { trimmed: "x" }, caps: { findInPane: true } },
            ["sel.copy", "sel.find", "pane.find"],
        ],
        [
            "选了一段里的字，另一栏也有这一段",
            {
                sel: { trimmed: "x", inChunk: true },
                chunk: { counterpartAvail: true },
            },
            ["sel.copy", "sel.copyPair"],
        ],
        [
            "文献，条目有编号",
            {
                cite: {
                    targetKind: "bib",
                    targetExists: true,
                    entryText: "A. Title.",
                    arxivId: "2401.00001",
                    doi: "10.1/x",
                },
                caps: { discover: true },
            },
            [
                "cite.card",
                "cite.jump",
                "cite.copy",
                "cite.arxiv",
                "cite.doi",
                "cite.alphaxiv",
            ],
        ],
        [
            "还没有条目文字、但能填出卡片的文献",
            { cite: { targetKind: "bib", cardFillable: true } },
            ["cite.card"],
        ],
        [
            "指向图的链接，图注里碰巧有编号",
            {
                cite: {
                    targetKind: "figure",
                    targetExists: true,
                    entryText: "Figure 1",
                    arxivId: "2401.00001",
                    doi: "10.1/x",
                },
                caps: { discover: true },
            },
            ["cite.jump"],
        ],
        ["公式", { math: { mathml: "<math/>" } }, ["math.copyMathml"]],
        [
            "两种语言都有的一段",
            {
                chunk: {
                    key: "7",
                    hasEn: true,
                    hasZh: true,
                    counterpartAvail: true,
                },
                caps: { linkScheme: true },
            },
            [
                "chunk.copySrc",
                "chunk.copyZh",
                "chunk.copyPair",
                "chunk.copyLink",
            ],
        ],
        [
            "译文还是原文的一段",
            {
                chunk: {
                    hasEn: true,
                    hasZh: true,
                    zhUntranslated: true,
                    counterpartAvail: true,
                },
            },
            ["chunk.copySrc"],
        ],
        ["只有图的一段", { chunk: { hasNontext: true } }, ["chunk.copySrc"]],
        [
            "跳转过",
            { caps: { navBack: true, navFwd: true } },
            ["pane.navBack", "pane.navFwd"],
        ],
    ])("出现的条件：%s", (_, over, want) => {
        expect(shown(over).sort()).toEqual([...want].sort());
    });

    describe("chunk.retx", () => {
        const at = (over: Lanes) => {
            const ctx = makeCmdCtx(
                hitOf({
                    ...over,
                    caps: { retx: true },
                    chunk: { key: "S1.p4", intSeq: 7, ...over.chunk },
                }),
                {},
            );
            const r = reg();
            return {
                visible: ids(r.visible(ctx)).includes("chunk.retx"),
                enabled: ids(r.enabled(ctx)).includes("chunk.retx"),
            };
        };
        it("pending → visible-but-disabled", () => {
            expect(at({ chunk: { pending: true } })).toEqual({
                visible: true,
                enabled: false,
            });
        });
        it("seq=0 仍判定为合法可重译 chunk", () => {
            expect(at({ chunk: { intSeq: 0 } }).enabled).toBe(true);
            expect(at({ chunk: { intSeq: null } }).visible).toBe(false);
        });
        it("右键没有选字也能重译；选区跨了几段就收起来", () => {
            expect(at({}).enabled).toBe(true);
            const sel = { trimmed: "selected", inChunk: true };
            expect(at({ sel: { ...sel, singleChunk: true } }).enabled).toBe(
                true,
            );
            expect(at({ sel }).visible).toBe(false);
        });
        it("在浮条上；复制与查找带着自己的键", () => {
            expect(reg().get("chunk.retx")?.bar).toBe(true);
            expect(reg().get("sel.copy")?.keys).toEqual(["C"]);
            expect(reg().get("sel.find")?.keys).toEqual(["L"]);
        });
    });
});
