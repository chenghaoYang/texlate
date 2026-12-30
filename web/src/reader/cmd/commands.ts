// commands —— 命令注册表内核 + 阅读器内置命令表。右键菜单、选中文字后的浮条和 C、L 两个键
// 都从这张表里取；什么时候能用只写在每条命令的 `when` 与 `enableWhen` 里。

import type { HitCtx, PaneSide } from "./hitContext";
import { textOf } from "./plainText";
import { t, tPath } from "../../i18n";

export interface Command<C = CmdCtx> {
    id: string;
    title: string;
    /** 不满足就不出现 */
    when?: (ctx: C) => boolean;
    /** 不满足时还在，只是按不动 */
    enableWhen?: (ctx: C) => boolean;
    keys?: string[];
    sec?: string;
    bar?: boolean;
    run(ctx: C): void | Promise<void>;
}

export class Registry<C = CmdCtx> {
    private cmds: Command<C>[] = [];
    private byId = new Map<string, Command<C>>();

    register(cmd: Command<C>): this {
        if (this.byId.has(cmd.id))
            throw new Error(`cmdreg: duplicate id ${cmd.id}`);
        this.cmds.push(cmd);
        this.byId.set(cmd.id, cmd);
        return this;
    }
    registerAll(cmds: Command<C>[]): this {
        for (const c of cmds) this.register(c);
        return this;
    }
    upsert(cmd: Command<C>): this {
        if (this.byId.has(cmd.id)) this.unregister(cmd.id);
        return this.register(cmd);
    }
    unregister(id: string): boolean {
        const c = this.byId.get(id);
        if (!c) return false;
        this.byId.delete(id);
        this.cmds = this.cmds.filter((x) => x !== c);
        return true;
    }

    visible(ctx: C): Command<C>[] {
        return this.cmds.filter((c) => !c.when || c.when(ctx));
    }
    enabled(ctx: C): Command<C>[] {
        return this.visible(ctx).filter((c) => this.isEnabled(c, ctx));
    }
    isEnabled(cmd: Command<C>, ctx: C): boolean {
        return !cmd.enableWhen || cmd.enableWhen(ctx);
    }
    eval(ctx: C): Command<C>[] {
        return this.visible(ctx);
    }
    get(id: string): Command<C> | undefined {
        return this.byId.get(id);
    }

    byKey(chord: string, ctx: C): Command<C> | undefined {
        for (const c of this.cmds) {
            if (!c.keys?.includes(chord)) continue;
            if (c.when && !c.when(ctx)) continue;
            if (!this.isEnabled(c, ctx)) continue;
            return c;
        }
        return undefined;
    }

    async run(id: string, ctx: C): Promise<boolean> {
        const c = this.byId.get(id);
        if (!c) return false;
        if (c.when && !c.when(ctx)) return false;
        if (!this.isEnabled(c, ctx)) return false;
        await c.run(ctx);
        return true;
    }
    async runUnchecked(id: string, ctx: C): Promise<boolean> {
        const c = this.byId.get(id);
        if (!c) return false;
        await c.run(ctx);
        return true;
    }

    get size(): number {
        return this.cmds.length;
    }
    all(): readonly Command<C>[] {
        return this.cmds;
    }
}

// ================================================================ 内置命令表

export interface CmdCtx {
    hit: HitCtx;
    deps: CmdDeps;
}

export function makeCmdCtx(hit: HitCtx, deps: CmdDeps): CmdCtx {
    return { hit, deps };
}

/** 一段话的两种语言，写成纯文字；没有的那种是空串 */
export type Passage = Record<PaneSide, string>;

export interface CmdDeps {
    writeText?(text: string): void | Promise<void>;
    openUrl?(url: string): void;
    openFind?(query?: string): void;
    navBack?(): void;
    navFwd?(): void;
    citeCard?(cite: HitCtx["cite"]): void;
    citeJump?(cite: HitCtx["cite"]): void;
    retranslate?(seq: number): void;
    /** 几个译块所在的整段，按先后，同一段只出现一次 */
    passages?(keys: readonly string[]): Passage[];
    chunkLink?(chunk: HitCtx["chunk"]): string | null;
    toastOk?(msg: string): void;
    toastErr?(msg: string): void;
}

/** 命令显示名：title 经 i18n t-path 解析，未命中时回退 id。 */
export function cmdLabel(c: { id: string; title: string }): string {
    return tPath(c.title) ?? c.id;
}

const writeText = async (deps: CmdDeps, text: string): Promise<void> => {
    try {
        if (deps.writeText) {
            await deps.writeText(text);
        } else if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
        } else {
            throw new Error("clipboard unavailable");
        }
        deps.toastOk?.(t.reader.copied);
    } catch {
        deps.toastErr?.(t.reader.copyLatex.failed);
    }
};

const openUrl = (deps: CmdDeps, url: string): void => {
    if (deps.openUrl) deps.openUrl(url);
    else window.open(url, "_blank", "noopener");
};

/** 几段的文字，中间空一行；两种语言都要时原文在前 */
const written = (
    deps: CmdDeps,
    keys: readonly string[],
    ...langs: PaneSide[]
): string =>
    (deps.passages?.(keys) ?? [])
        .flatMap((passage) => langs.map((lang) => passage[lang]))
        .filter(Boolean)
        .join("\n\n");

const copyChunk = ({ hit, deps }: CmdCtx, ...langs: PaneSide[]) => {
    const { key, el } = hit.chunk;
    const text = key ? written(deps, [key], ...langs) : "";
    // 只有图或表的一段没有译块，照看到的抄
    return writeText(deps, text || (el ? textOf(el) : ""));
};

/** 右键菜单里各段的先后 */
export const SECTION_ORDER = [
    "sel",
    "cite",
    "math",
    "sent",
    "chunk",
    "pane",
] as const;

const onBib = ({ hit }: CmdCtx): boolean => hit.cite.targetKind === "bib";
const hasZh = ({ hit }: CmdCtx): boolean =>
    hit.chunk.hasZh && !hit.chunk.zhUntranslated;

export function registerCommands(
    reg: Registry<CmdCtx>,
    _deps: CmdDeps = {},
): Registry<CmdCtx> {
    const cmds: Command<CmdCtx>[] = [
        {
            id: "sel.copy",
            title: "menu.sel.copy",
            sec: "sel",
            bar: true,
            keys: ["C"],
            when: (c) => !!c.hit.sel.trimmed,
            run: (c) => writeText(c.deps, c.hit.sel.text),
        },
        {
            id: "sel.copyPair",
            title: "menu.sel.copyPair",
            sec: "sel",
            bar: true,
            when: ({ hit }) =>
                !!hit.sel.trimmed &&
                hit.sel.inChunk &&
                hit.chunk.counterpartAvail,
            run: ({ hit, deps }) =>
                writeText(
                    deps,
                    written(deps, hit.sel.chunks, "en", "zh") || hit.sel.text,
                ),
        },
        {
            id: "sel.find",
            title: "menu.sel.find",
            sec: "sel",
            bar: true,
            keys: ["L"],
            when: (c) => !!c.hit.sel.trimmed && c.hit.caps.findInPane,
            run: (c) => c.deps.openFind?.(c.hit.sel.trimmed),
        },
        {
            id: "cite.card",
            title: "menu.cite.card",
            sec: "cite",
            when: (c) =>
                c.hit.cite.targetKind === "bib" &&
                !!(c.hit.cite.entryText || c.hit.cite.cardFillable),
            run: (c) => c.deps.citeCard?.(c.hit.cite),
        },
        {
            id: "cite.jump",
            title: "menu.cite.jump",
            sec: "cite",
            when: (c) => c.hit.cite.targetExists,
            run: (c) => c.deps.citeJump?.(c.hit.cite),
        },
        {
            id: "cite.copy",
            title: "menu.cite.copy",
            sec: "cite",
            when: (c) => onBib(c) && !!c.hit.cite.entryText,
            run: (c) => writeText(c.deps, c.hit.cite.entryText ?? ""),
        },
        {
            id: "cite.arxiv",
            title: "menu.cite.arxiv",
            sec: "cite",
            when: (c) => onBib(c) && !!c.hit.cite.arxivId,
            run: (c) =>
                openUrl(c.deps, `https://arxiv.org/abs/${c.hit.cite.arxivId}`),
        },
        {
            id: "cite.doi",
            title: "menu.cite.doi",
            sec: "cite",
            when: (c) => onBib(c) && !!c.hit.cite.doi,
            run: (c) => openUrl(c.deps, `https://doi.org/${c.hit.cite.doi}`),
        },
        {
            id: "cite.alphaxiv",
            title: "menu.cite.alphaxiv",
            sec: "cite",
            when: (c) =>
                onBib(c) && !!c.hit.cite.arxivId && c.hit.caps.discover,
            run: (c) => {
                const id = c.hit.cite.arxivId;
                if (id) openUrl(c.deps, `https://www.alphaxiv.org/abs/${id}`);
            },
        },
        {
            id: "math.copyMathml",
            title: "menu.math.copyMathml",
            sec: "math",
            when: (c) => !!c.hit.math.mathml,
            run: (c) => writeText(c.deps, c.hit.math.mathml ?? ""),
        },
        {
            id: "chunk.copySrc",
            title: "menu.chunk.copySrc",
            sec: "chunk",
            when: ({ hit }) => hit.chunk.hasEn || hit.chunk.hasNontext,
            run: (c) => copyChunk(c, "en"),
        },
        {
            id: "chunk.copyZh",
            title: "menu.chunk.copyZh",
            sec: "chunk",
            when: hasZh,
            run: (c) => copyChunk(c, "zh"),
        },
        {
            id: "chunk.copyPair",
            title: "menu.chunk.copyPair",
            sec: "chunk",
            when: (c) =>
                c.hit.chunk.hasEn && hasZh(c) && c.hit.chunk.counterpartAvail,
            run: (c) => copyChunk(c, "en", "zh"),
        },
        {
            id: "chunk.retx",
            title: "menu.chunk.retx",
            sec: "chunk",
            bar: true,
            // 没有选字时重译指着的这一段；选了几段就说不清是哪一段
            when: ({ hit }) =>
                hit.caps.retx &&
                hit.chunk.intSeq !== null &&
                (!hit.sel.trimmed || hit.sel.singleChunk),
            enableWhen: (c) => !c.hit.chunk.pending,
            run: (c) => {
                if (c.hit.chunk.intSeq != null)
                    c.deps.retranslate?.(c.hit.chunk.intSeq);
            },
        },
        {
            id: "chunk.copyLink",
            title: "menu.chunk.copyLink",
            sec: "chunk",
            when: ({ hit }) => !!hit.chunk.key && hit.caps.linkScheme,
            run: (c) => {
                const url = c.deps.chunkLink?.(c.hit.chunk);
                return url ? writeText(c.deps, url) : undefined;
            },
        },
        {
            id: "pane.find",
            title: "menu.pane.find",
            sec: "pane",
            when: (c) => c.hit.caps.findInPane,
            run: (c) => c.deps.openFind?.(),
        },
        {
            id: "pane.navBack",
            title: "menu.pane.navBack",
            sec: "pane",
            when: (c) => c.hit.caps.navBack,
            run: (c) => c.deps.navBack?.(),
        },
        {
            id: "pane.navFwd",
            title: "menu.pane.navFwd",
            sec: "pane",
            when: (c) => c.hit.caps.navFwd,
            run: (c) => c.deps.navFwd?.(),
        },
    ];
    for (const cmd of cmds) reg.upsert(cmd);
    return reg;
}
