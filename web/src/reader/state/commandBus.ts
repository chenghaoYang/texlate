// state/commandBus —— 命令总线：命中快照、命令的依赖、浮层互斥、单一 EscStack 与键盘分发。
// 只依赖 readerStore 与 navController；⌘-Inspect、copy-latex、句游标各在自己的模块里。

import { createEffect, createSignal, onCleanup, onMount } from "solid-js";
import type { KeptRef } from "../../api/client";
import { settingsStore } from "../../stores/settings";
import { toast } from "../../stores/toastStore";
import { hrefOf } from "../../router";
import { liveKeys, overlayOpen, typing } from "../../ui/keys";
import { fmt, t } from "../../i18n";
import { other, type DocId, type Pos } from "../logic/alignment";
import { cleanPdfCopyText } from "../logic/cleanCopyText";
import { chunkUntranslated } from "../logic/markdown";
import { capturePos } from "../logic/sync";
import { resolveGeomapMath } from "../cite/copyLatex";
import type { PagePoint } from "../pdf/pdfSentOverlay";
import type { BibEntry } from "../cite/citations";
import {
    createCiteTranslate,
    type CiteSubmitOutcome,
} from "../cite/citeTranslate";
import {
    cmdLabel,
    makeCmdCtx,
    registerCommands,
    Registry,
    type CmdCtx,
    type CmdDeps,
    type Command,
} from "../cmd/commands";
import {
    collapseSelection,
    hasLiveSelection,
    snapshotHit,
    type HitCtx,
} from "../cmd/hitContext";
import { attachReaderKeys, EscStack } from "../cmd/keymap";
import { textIn } from "../cmd/plainText";
import { rc } from "../cmd/strings";
import { createCursorHost } from "../cmd/cursor";
import { createFinding } from "../cmd/finding";
import { attachInspect, type InspectHandle } from "../cmd/inspect";
import {
    registerSelectedArxiv,
    SELECTED_ARXIV,
    selectedArxivLabel,
} from "../cmd/selectedArxiv";
import { menuItemsFor, useContextMenu } from "../chrome/ContextMenu";
import type { FloatBarApi, FloatBarItem } from "../chrome/FloatBar";
import type { PdfTools } from "../chrome/pdfTools";
import { s as words } from "../chrome/strings";
import { createArxivHover } from "../cards/arxivHover";
import type { PaneHandle } from "../pdf/pdfAnchors";
import type { DomPaneHandle } from "../panes/DomPane";
import { createCopyLatexHost, type LatexCardState } from "./copyLatexHost";
import { createPassages } from "./passages";
import type { ReaderStore } from "./readerStore";
import type { NavController } from "./navController";

export type { LatexCardState } from "./copyLatexHost";

export function createCommandBus(
    store: ReaderStore,
    nav: NavController,
    refs: {
        /** 左右两栏所在的那一行。要用信号存，论文后来才显示出来时，监听才跟得上 */
        panesEl(): HTMLDivElement | undefined;
        liveEl(): HTMLDivElement | undefined;
    },
    tools: Pick<PdfTools, "canLeave" | "leave">,
) {
    // ---------- 浮层状态（全部接入下方单一 EscStack） ----------
    const [refsOpen, setRawRefsOpen] = createSignal(false);
    const setRefsOpen = (v: boolean | ((prev: boolean) => boolean)) => {
        const next = typeof v === "function" ? v(refsOpen()) : v;
        if (next) store.setWantSecondary(true);
        setRawRefsOpen(next);
    };
    const finding = createFinding(store);
    const [menuCard, setRawMenuCard] = createSignal<{
        rect: DOMRect;
        hit: HitCtx;
    } | null>(null);
    const [latexCard, setRawLatexCard] = createSignal<LatexCardState | null>(
        null,
    );
    // 文献、公式和 arXiv 编号的三种卡片，一次只开一张
    const arxiv = createArxivHover({
        panesEl: refs.panesEl,
        current: () => store.task()?.arxiv_id,
        busy: () => menuCard() != null || latexCard() != null,
        onOpen: () => {
            setRawMenuCard(null);
            setRawLatexCard(null);
        },
    });
    const setMenuCard = (v: { rect: DOMRect; hit: HitCtx } | null) => {
        if (v != null) {
            setRawLatexCard(null);
            arxiv.close();
        }
        setRawMenuCard(v);
    };
    const setLatexCard = (v: LatexCardState | null) => {
        if (v != null) {
            setRawMenuCard(null);
            arxiv.close();
        }
        setRawLatexCard(v);
    };
    let refsDismiss: (() => void) | null = null;
    const setRefsDismiss = (fn: (() => void) | null) => {
        refsDismiss = fn;
    };

    // ---------- 命令注册表 ----------
    const reg = new Registry<CmdCtx>();
    registerCommands(reg, {});

    // ---------- 引用条目解析与跳链 ----------
    const citeLookup = (bibkey: string | null): BibEntry | undefined =>
        !bibkey
            ? undefined
            : (store.citeIndex().lookup(bibkey) ??
              store.citeIndex().lookup(bibkey.replace(/^bib\./, "")) ??
              store.citeIndex().lookup(`cite.${bibkey}`));

    const citeEntryOf = (
        cite: HitCtx["cite"],
    ): Pick<BibEntry, "label" | "text" | "arxivId" | "doi"> => {
        const e = citeLookup(cite.bibkey);
        return (
            e ?? {
                label: "",
                text: cite.entryText ?? "",
                arxivId: cite.arxivId ?? undefined,
                doi: cite.doi ?? undefined,
            }
        );
    };

    const citeKeyOf = (cite: HitCtx["cite"]): string =>
        citeLookup(cite.bibkey)?.key ?? cite.bibkey ?? cite.targetId ?? "";

    const citeKeepPayload = (cite: HitCtx["cite"]): KeptRef => {
        const e = citeEntryOf(cite);
        return {
            label: e.label || undefined,
            text: e.text || undefined,
            arxivId: e.arxivId,
            doi: e.doi,
            meta: store.citeMeta(citeKeyOf(cite)),
        };
    };

    /** 命中的是哪一栏；重排不在这两栏里，藏着的那一栏不能替它回答 */
    const paneOf = (hit: HitCtx) =>
        hit.view === "reading"
            ? undefined
            : store.handles()[store.sideOfHit(hit)];

    const jumpToCite = (hit: HitCtx) => {
        const side = store.sideOfHit(hit);
        const h = paneOf(hit);
        const id = hit.cite.targetId;
        if (!h || !id) return;
        if ("jumpAnchor" in h && typeof h.jumpAnchor === "function") {
            h.jumpAnchor(id);
            return;
        }
        const ls = (h as PaneHandle).session?.linkService;
        if (ls) {
            void ls.goToDestination(id);
            return;
        }
        const tel = hit.cite.targetEl;
        if (tel instanceof HTMLElement) {
            nav.onNavBegin();
            const pre = capturePos(h);
            tel.scrollIntoView({ block: "start" });
            nav.onDestJump(side, id, pre, capturePos(h));
        }
    };

    const openMenuCard = (hit: HitCtx) => {
        const a = hit.cite.anchorEl;
        if (!a) return;
        const rect = a.getClientRects()[0] ?? a.getBoundingClientRect();
        setMenuCard({ rect, hit });
    };

    // ---------- find-usages 命令 ----------
    reg.register({
        id: "cite.usages",
        title: "menu.cite.usages",
        sec: "cite",
        when: ({ hit }) =>
            hit.cite.targetExists && hit.cite.targetKind !== "other",
        run: (c) => {
            const h = paneOf(c.hit);
            if (h && "openUsagesFor" in h) {
                h.openUsagesFor?.(
                    c.hit.cite.targetEl ?? c.hit.cite.targetId,
                    c.hit.cite.anchorEl,
                );
            }
        },
    });

    // ---------- cite-translate 编排（内置 pendingAuth，零 monkeypatch） ----------
    const ct = createCiteTranslate({
        body: () => {
            const s = store.task();
            if (!s) return undefined;
            // 引文是新任务，使用当前默认路由，沿用原论文的语言与术语。
            const options = { ...(s.options ?? {}) };
            delete options.channel_id;
            delete options.retry_model;
            return {
                target_lang: s.target_lang,
                glossary: s.glossary,
                options,
            };
        },
        hasCredential: () => settingsStore.hasCredential(),
        ensureCredential: async () => {
            if (
                !settingsStore.loaded() &&
                settingsStore.hasCredential() === undefined
            ) {
                await settingsStore.refresh();
            }
        },
        onNeedAuth: () =>
            toast.err(t.citeTran.toastAuth, {
                action: { label: words.toSettings, href: "#/settings" },
            }),
    });

    const refsCount = (): number => {
        let n = 0;
        for (const entry of store.citeIndex().entries()) {
            if (entry.arxivId ?? store.citeMeta(entry.key)?.arxivId) n++;
        }
        return n;
    };

    const translateEntry = (
        e: Pick<BibEntry, "arxivId"> & { key?: string },
    ): Promise<CiteSubmitOutcome | undefined> => {
        const id =
            e.arxivId ?? (e.key ? store.citeMeta(e.key)?.arxivId : undefined);
        if (!id) return Promise.resolve(undefined);
        return ct.submit(id);
    };

    reg.register({
        id: "cite.translate",
        title: "menu.cite.translate",
        sec: "cite",
        when: ({ hit }) => hit.cite.targetKind === "bib" && !!hit.cite.arxivId,
        run: async ({ hit }) => {
            if (hit.cite.arxivId) await ct.submit(hit.cite.arxivId);
        },
    });
    reg.register({
        id: "cite.refsAll",
        title: "menu.cite.refsAll",
        sec: "cite",
        when: ({ hit }) => hit.cite.targetKind === "bib",
        run: () => setRefsOpen(true),
    });
    registerSelectedArxiv(reg, (id) => ct.submit(id));

    // ---------- copy-latex 宿主 ----------
    const copyLatex = createCopyLatexHost({
        store,
        reg,
        setLatexCard,
        chunkOf: (key) => store.dualByKey().get(key),
        hasOpenCard: () =>
            menuCard() != null ||
            latexCard() != null ||
            arxiv.card() != null ||
            forEachEsc("escOpen", "cite"),
    });

    // ---------- 命中快照与命令的依赖 ----------
    let barApi: FloatBarApi | null = null;
    let barCtx: CmdCtx | null = null;

    const passages = createPassages(store);

    const zhUntranslated = (key: string): boolean => {
        const row = passages.rowOf(key);
        return row ? chunkUntranslated(row) : false;
    };

    /** 占位符和公式框比页面上的字准：指着的公式先按它们查源码 */
    const texAt = (hit: HitCtx, point?: PagePoint | null) => {
        if (hit.view === "pdf")
            return (
                point &&
                resolveGeomapMath(
                    store.sentmapIndex(),
                    (seq) => passages.rowOf(String(seq)),
                    hit.paneSide === "zh" ? "zh" : "en",
                    point,
                )?.tex.tex
            );
        const box = hit.math.el?.closest("[data-ph]");
        const token = box?.getAttribute("data-ph")?.trim();
        const key = box?.closest("[data-chunk]")?.getAttribute("data-chunk");
        return token && key
            ? passages.rowOf(key)?.ph?.[token]?.trim()
            : undefined;
    };

    const snap = (
        target: Element | null,
        pdfPos?: Pos | null,
        pdfPoint?: PagePoint | null,
    ): HitCtx => {
        // 选区可能从左栏拖到右栏；重排只有一栏，另外两栏这时藏着
        const bodies: Element[] = [];
        const reading = target?.closest(".pane-reading");
        if (reading) bodies.push(reading);
        else
            for (const s of ["original", "translated"] as const) {
                const b = store.bodyOf(s);
                if (b) bodies.push(b);
            }
        const extra = target?.closest?.(
            ".pane-html-body, .textLayer, .pane-body",
        );
        if (extra && !bodies.includes(extra)) bodies.push(extra);
        const rawSide = target?.closest(".pane")?.getAttribute("data-side");
        const handle =
            store.handles()[
                rawSide === "translated" ? "translated" : "original"
            ];
        const pdf = handle && "session" in handle ? handle : undefined;
        const seqIndex =
            rawSide === "translated"
                ? store.seqIndexZh()
                : rawSide === "original"
                  ? store.seqIndexEn()
                  : undefined;
        const hit = snapshotHit(target, undefined, {
            bodies: bodies.length ? bodies : undefined,
            seqOf: (key) => store.dualByKey().get(key)?.seq ?? null,
            seqIndex,
            pdfPos,
            pending: store.retxPending,
            hasText: passages.has,
            zhUntranslated,
            citeIndex: store.citeIndex(),
            currentArxivId: store.task()?.arxiv_id ?? null,
            dests: pdf?.dests?.(),
            normalizePdfText: pdf?.session
                ? (raw) =>
                      cleanPdfCopyText(pdf.session!.normalizeSelectionText(raw))
                : cleanPdfCopyText,
            caps: { discover: true, linkScheme: true },
        });
        const tex = texAt(hit, pdfPoint);
        if (tex) hit.math.tex = tex;
        hit.caps.navBack = nav.navStack.canBack();
        hit.caps.navFwd = nav.navStack.canFwd();
        hit.caps.findInPane = finding.can();
        hit.caps.retx = store.canRetranslate() && hit.view !== "unknown";
        return hit;
    };

    const depsFor = (hit: HitCtx): CmdDeps => {
        return {
            openFind: finding.show,
            navBack: () => nav.navBack(),
            navFwd: () => nav.navFwd(),
            citeCard: () => openMenuCard(hit),
            citeJump: () => jumpToCite(hit),
            retranslate: (seq) => {
                void store.retranslateChunk(seq);
            },
            passages: passages.read,
            chunkLink: (chunk) =>
                chunk.intSeq != null
                    ? `${window.location.origin}${window.location.pathname}${hrefOf({ page: "reader", taskId: store.taskId(), seq: chunk.intSeq })}`
                    : null,
            toastOk: (m) => toast.ok(m),
            toastErr: (m) => toast.err(m),
        };
    };

    const selAnchorEl = (): Element | null => {
        const n = document.getSelection()?.anchorNode ?? null;
        if (!n) return null;
        return n.nodeType === 3 ? n.parentElement : (n as Element);
    };

    /** 浮条上的先后；放不下的不出现 */
    const BAR_ORDER = [
        SELECTED_ARXIV,
        "sel.copy",
        "sel.copyPair",
        "sel.copyTex",
        "sel.find",
        "chunk.retx",
    ];
    const BAR_MOST = 5;
    /** 选中的是一个 arXiv 编号时，只留用得上的 */
    const BAR_ARXIV = new Set([SELECTED_ARXIV, "sel.copy", "sel.find"]);
    const barTips: Record<string, string | undefined> = rc.tips;

    const labelOf = (c: Command<CmdCtx>, { hit }: CmdCtx): string => {
        if (c.id === SELECTED_ARXIV && hit.sel.arxivId)
            return selectedArxivLabel(hit.sel.arxivId);
        return c.id === "cite.jump" ? citeJumpLabel(hit) : cmdLabel(c);
    };

    const barItemsFor = (_range: Range): FloatBarItem[] => {
        const aEl = selAnchorEl();
        if (!aEl?.closest?.(".pane")) {
            barCtx = null;
            return [];
        }
        const hit = snap(aEl);
        const cmd = makeCmdCtx(hit, depsFor(hit));
        barCtx = cmd;
        const place = (c: Command<CmdCtx>) => {
            const at = BAR_ORDER.indexOf(c.id);
            return at < 0 ? BAR_ORDER.length : at;
        };
        return reg
            .enabled(cmd)
            .filter((c) => c.bar && (!hit.sel.arxivId || BAR_ARXIV.has(c.id)))
            .sort((a, b) => place(a) - place(b))
            .slice(0, BAR_MOST)
            .map((c) => ({
                id: c.id,
                label: labelOf(c, cmd),
                hint: liveKeys(c.keys?.[0]),
                title: barTips[c.id],
            }));
    };

    const barAction = (id: string) => {
        const cmd = barCtx;
        if (!cmd) return;
        void reg
            .runUnchecked(id, cmd)
            .catch(() => toast.err(t.menu.actionFailed));
    };

    const barObserveEls = () => {
        const out: (Element | null)[] = [refs.panesEl() ?? null];
        for (const s of ["original", "translated"] as const) {
            try {
                out.push(store.handles()[s]?.el ?? null);
            } catch {
                out.push(null);
            }
        }
        return out;
    };

    const citeJumpLabel = (hit: HitCtx): string => {
        const name =
            hit.cite.targetKind === "bib"
                ? t.menu.cite.targetBib
                : hit.cite.targetKind === "figure"
                  ? t.menu.cite.targetFigure
                  : hit.cite.targetKind === "table"
                    ? t.menu.cite.targetTable
                    : hit.cite.targetKind === "equation"
                      ? t.menu.cite.targetEquation
                      : hit.cite.targetKind === "theorem"
                        ? t.menu.cite.targetTheorem
                        : hit.cite.targetKind === "section"
                          ? t.menu.cite.targetSection
                          : t.menu.cite.targetOther;
        return fmt(t.menu.cite.jumpTo, { target: name });
    };

    const ctxm = useContextMenu(
        (o) =>
            o.cmd
                ? menuItemsFor(reg, o.cmd, {
                      label: labelOf,
                      onError: () => toast.err(t.menu.actionFailed),
                  })
                : [],
        {
            // Esc 由统一 EscStack 收单，避免零散 document capture Escape 监听
            handleEsc: false,
            snapshot: (e) => {
                const panes = refs.panesEl();
                if (!panes) return null;
                let target = e.target as Element | null;
                const inScope = (el: Element | null): el is Element =>
                    !!el && panes.contains(el);
                const altAnchor = () =>
                    document
                        .elementsFromPoint(e.clientX, e.clientY)
                        .find(
                            (el) =>
                                inScope(el) &&
                                el.matches(
                                    "section.linkAnnotation a[href^='#']",
                                ),
                        ) ?? null;
                if (!inScope(target)) target = altAnchor();
                if (!inScope(target) || store.mode() === "insight") return null;
                const look = (el: Element): HitCtx => {
                    const pane = el.closest(".pane-pdf");
                    if (!pane) return snap(el);
                    const side: DocId =
                        pane.getAttribute("data-side") === "translated"
                            ? "translated"
                            : "original";
                    const h = store.handles()[side] as PaneHandle | undefined;
                    return snap(
                        el,
                        h?.posAtPoint?.(e.clientX, e.clientY),
                        h?.sentOverlay?.pointFromClient(
                            e.clientX,
                            e.clientY,
                            el,
                        ),
                    );
                };
                let hit = look(target);
                if (target.closest(".pane-pdf") && !hit.cite.anchorEl) {
                    const alt = altAnchor();
                    if (alt && alt !== target) {
                        target = alt;
                        hit = look(alt);
                    }
                }
                const cmd = makeCmdCtx(hit, depsFor(hit));
                if (!reg.visible(cmd).length) return null;
                return { hit, cmd, target };
            },
            bypass: (e) => e.shiftKey,
            onOpen: () => barApi?.refresh(),
            onClose: () => barApi?.refresh(),
        },
    );

    const runKeyCmd = (id: string) => {
        const hit = snap(selAnchorEl() ?? document.body);
        void reg
            .run(id, makeCmdCtx(hit, depsFor(hit)))
            .catch(() => toast.err(t.menu.actionFailed));
    };

    /** ⌘C 和 C 得到同一份文字。PDF 的选区由 pdf.js 整理，输入框里照旧 */
    const onCopy = (e: ClipboardEvent) => {
        const from = selAnchorEl();
        const sel = document.getSelection();
        if (e.defaultPrevented || typing(e.target) || !sel?.rangeCount) return;
        if (!from || from.closest(".pane-pdf")) return;
        const text = textIn(sel.getRangeAt(0));
        if (!text) return;
        e.clipboardData?.setData("text/plain", text);
        e.preventDefault();
    };

    const openCiteAtFocus = () => {
        const hit = snap(document.activeElement);
        const cmd = makeCmdCtx(hit, depsFor(hit));
        if (hit.cite.cardFillable) void reg.run("cite.card", cmd);
        else void reg.run("cite.jump", cmd);
    };

    // ---------- 统一 EscStack（lightbox > editor > cite > find > menu > tools > sel） ----------
    const forEachEsc = (m: "escOpen" | "escClose", layer: string): boolean => {
        let any = false;
        for (const s of ["original", "translated"] as const) {
            if (!store.paneVisible(s)) continue;
            const h = store.handles()[s] as
                PaneHandle | DomPaneHandle | undefined;
            const fn = h?.[m];
            if (typeof fn !== "function") continue;
            const r = (fn as (layer: string) => unknown).call(h, layer);
            if (m === "escOpen") any = !!r || any;
        }
        return any;
    };

    const pdfjsAgg = () => {
        let armed = false;
        let selected = false;
        for (const s of ["original", "translated"] as const) {
            if (!store.paneVisible(s)) continue;
            const st = (
                store.handles()[s] as PaneHandle | undefined
            )?.pdfjsState?.();
            if (st) {
                armed = armed || st.armed;
                selected = selected || st.selected;
            }
        }
        return { armed, selected };
    };

    const escStack = new EscStack();
    escStack.bind("lightbox", {
        isOpen: () =>
            forEachEsc("escOpen", "lightbox") ||
            document.querySelector(".fig-lightbox") != null,
        close: () => {
            forEachEsc("escClose", "lightbox");
        },
    });
    escStack.bind("editor", {
        isOpen: () => pdfjsAgg().selected,
        passive: true,
    });
    escStack.bind("cite", {
        isOpen: () =>
            menuCard() != null ||
            latexCard() != null ||
            arxiv.card() != null ||
            refsOpen() ||
            forEachEsc("escOpen", "cite"),
        close: () => {
            if (menuCard() != null) {
                setMenuCard(null);
                return;
            }
            if (latexCard() != null) {
                setLatexCard(null);
                return;
            }
            if (arxiv.card() != null) {
                arxiv.close(true);
                return;
            }
            if (refsOpen()) {
                if (refsDismiss) refsDismiss();
                else setRefsOpen(false);
                return;
            }
            forEachEsc("escClose", "cite");
        },
    });
    escStack.bind("find", {
        isOpen: () => finding.showing() || forEachEsc("escOpen", "find"),
        close: () => {
            if (finding.showing()) finding.close();
            else forEachEsc("escClose", "find");
        },
    });
    escStack.bind("menu", {
        isOpen: ctxm.isOpen,
        close: ctxm.close,
    });
    escStack.bind("tools", { isOpen: tools.canLeave, close: tools.leave });
    escStack.bind("sel", {
        isOpen: () => hasLiveSelection(document),
        close: () => collapseSelection(document),
    });

    const barSuppressed = () =>
        escStack.isOpen("lightbox") ||
        escStack.isOpen("menu") ||
        escStack.isOpen("cite");

    const cursorSuppressed = () =>
        overlayOpen() ||
        escStack.isOpen("lightbox") ||
        escStack.isOpen("menu") ||
        escStack.isOpen("cite") ||
        escStack.isOpen("find");

    // ---------- 句游标宿主（DOM 走哨兵分句，PDF 直读 SentMapIndex） ----------
    const cursorHost = createCursorHost({
        bodyOf: store.bodyOf,
        paneOf: (side) => {
            try {
                return store.handles()[side]?.el;
            } catch {
                return undefined;
            }
        },
        pdfOf: (side) => {
            const h = store.handles()[side];
            if (!h || ("bodyEl" in h && typeof h.bodyEl === "function")) {
                return null;
            }
            const pdf = h as PaneHandle;
            if (!pdf.sentOverlay) return null;
            try {
                return {
                    pane: pdf.el,
                    overlay: pdf.sentOverlay,
                    destIndex: pdf.destIndex,
                    pageOf: () => pdf.pageNumber(),
                    jumpPos: (pos, vf) => pdf.jump(pos, vf),
                };
            } catch {
                return null;
            }
        },
        sentmapIndex: () => store.sentmapIndex(),
        dualChunkOf: (seq) => passages.rowOf(String(seq)),
        liveEl: () => refs.liveEl() ?? null,
        suppressed: cursorSuppressed,
    });

    // 仅在游标已激活/挂载时响应 sentmapIndex 变更（未按 v 前绝不急切建索引）
    createEffect(() => {
        store.sentmapIndex();
        if (cursorHost.isActive()) cursorHost.syncSentmap();
    });

    // 句游标在捕获阶段收键，藏起来的那一栏不收掉，方向键和回车就到不了眼前这一页
    createEffect(() => {
        for (const side of ["original", "translated"] as const)
            if (!store.paneVisible(side)) cursorHost.leave(side);
    });

    // ---------- 键盘分发 + ⌘-Inspect + 公式点击委托 ----------
    const dispatchAction = (action: string) => {
        switch (action) {
            case "ui:find":
                finding.show();
                return;
            case "nav:back":
                nav.navBack();
                return;
            case "nav:fwd":
                nav.navFwd();
                return;
            case "sel:copy":
                runKeyCmd("sel.copy");
                return;
            case "sel:lookup":
                runKeyCmd("sel.find");
                return;
            case "cite:open":
                openCiteAtFocus();
                return;
        }
    };

    onMount(() => {
        const detachMath = copyLatex.attachMathClick();

        const keys = attachReaderKeys(
            {
                act: (kind, detail) => {
                    if (kind !== "dispatch") return;
                    const a = (detail as { action?: string } | undefined)
                        ?.action;
                    if (a) dispatchAction(a);
                },
                hasSelection: () => hasLiveSelection(document),
                canFind: finding.can,
                onCite: (tgt) =>
                    !!(tgt as Element | null)?.closest?.(
                        "a[href^='#bib.'], a[href^='#cite.'], a.cite-ref, .ltx_cite",
                    ),
                pdfjs: pdfjsAgg,
            },
            { stack: escStack },
        );

        const insp = attachInspect({
            rootEl: () => refs.panesEl(),
            handleOf: (side) =>
                store.handles()[side] as InspectHandle | undefined,
            pdfjsArmed: (side) =>
                (
                    store.handles()[side] as PaneHandle | undefined
                )?.pdfjsState?.().armed ?? false,
            anyPdfjsArmed: () => pdfjsAgg().armed,
            hasLiveSelection: () => hasLiveSelection(document),
            mirror: (dst, dest) =>
                nav.mirrorTo(dst, dest, 2, {
                    srcSide: other(dst),
                    source: "link",
                }),
            openMathAt: (el, side, x, y) =>
                copyLatex.openMathAt(el, side, x, y),
            hoverMathAt: (el, side, x, y) =>
                copyLatex.hoverMathAt(el, side, x, y),
            clearMathHover: () => copyLatex.clearMathHover(),
        });

        onCleanup(() => {
            detachMath();
            keys.dispose();
            insp.dispose();
        });
    });

    onCleanup(() => cursorHost.dispose());

    return {
        reg,
        escStack,
        panesEl: refs.panesEl,
        refsOpen,
        setRefsOpen,
        setRefsDismiss,
        findOpen: finding.open,
        findSeed: finding.seed,
        setFindInputRef: finding.inputRef,
        openFind: finding.show,
        closeFind: finding.close,
        menuCard,
        setMenuCard,
        latexCard,
        setLatexCard,
        arxivCard: arxiv.card,
        closeArxivCard: () => arxiv.close(),
        arxivCardEnter: arxiv.enter,
        arxivCardLeave: arxiv.leave,
        copiedCharsMsg: copyLatex.copiedCharsMsg,
        citeEntryOf,
        citeKeyOf,
        citeKeepPayload,
        jumpToCite,
        ct,
        refsTotal: () => store.citeIndex().size,
        refsCount,
        translateEntry,
        refsPanelProps: () => ({
            entries: store.citeIndex().entries(),
            meta: store.citeMeta,
            ct,
            dismissRef: setRefsDismiss,
        }),
        ctxm,
        onCopy,
        barItemsFor,
        barAction,
        barObserveEls,
        barSuppressed,
        barApiRef: (api: FloatBarApi | null) => {
            barApi = api;
        },
        wireSelPane: cursorHost.wire,
        unwireSelPane: cursorHost.unwire,
    };
}

export type CommandBus = ReturnType<typeof createCommandBus>;
