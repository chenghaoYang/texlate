// state/navController —— 导航与同步控制器（Strict DAG 第 2 层，仅依赖 readerStore）。
// 收拢原 host/navPosition + host/syncZoom + host/modeSwitch：
// 单一统一配对 NavStack + 跨 PDF 目标坐标/引用安全映射 + 历史感知的 returnToSrc。

import {
    createEffect,
    createMemo,
    createSignal,
    on,
    onCleanup,
    onMount,
    untrack,
} from "solid-js";
import { api, type ReadingSpot, type ReadingState } from "../../api/client";
import {
    currentHistoryFrom,
    currentHistoryIdx,
    hrefOf,
    navigate,
    navSeq,
    route,
} from "../../router";
import { taskStore } from "../../stores/tasks";
import { other, type DocId, type Pos } from "../logic/alignment";
import { clamp, zoomStep, zoomToFontPx } from "../logic/paneUtils";
import {
    capturePos,
    jumpTo,
    NavStack,
    scrollTopFor,
    SyncEngine,
    type NavEntry,
    type NavJumpSource,
} from "../logic/sync";
import type { PaneHandle } from "../pdf/pdfAnchors";
import { seqPos } from "../pdf/pdfSeq";
import type { HtmlPaneHandle } from "../panes/HtmlPane";
import type { DomPaneHandle } from "../panes/DomPane";
import { START } from "../reading/spot";
import { createCrossing, spotOfSeq, type Place } from "./crossing";
import type { AnyHandle, ReaderStore } from "./readerStore";
import { lastView, narrowWindow, type Mode } from "./views";

const BOTH = ["original", "translated"] as const;
const JUMPBACK_PX = 500;
const STILL_PX = 8;
const SAVE_DEBOUNCE_MS = 1000;
export const SPLIT_PCT_MIN = 0.25;
export const SPLIT_PCT_MAX = 0.75;

export function createNavController(store: ReaderStore) {
    const [pageNums, setPageNums] = createSignal<Record<DocId, number>>({
        original: 1,
        translated: 1,
    });
    const [drift, setDrift] = createSignal<Partial<Record<DocId, boolean>>>({});
    const [splitPct, setSplitPct] = createSignal(0.5);
    const crossing = createCrossing(store);

    let engine: SyncEngine | null = null;
    let navHolds = 0;
    let muteUntilAt = 0;
    let navEpoch = 0;
    let saveTimer = 0;
    let driftRaf = 0;
    let modeJumpRaf = 0;
    /** 换模式时还没挂上的窗格要去哪里 */
    const pendingJump = new Map<DocId, Pos>();
    let pendingSpot: ReadingSpot | null = null;
    /** 从重排换到 PDF 时读到哪里、各栏因此停在哪里 */
    let crossed: { spot: ReadingSpot; at: Map<DocId, Pos> } | null = null;
    /** 换到精读时论文读到哪里，换回来还在那里 */
    let aside: Place | null = null;
    /** 上次在重排里读到哪里 */
    let lately: ReadingSpot | null = null;

    interface PendingMirrorItem {
        dest: unknown;
        srcSide?: DocId;
        epoch: number;
        source: NavJumpSource;
        hasBase: boolean;
    }

    const pendingMirror = new Map<DocId, PendingMirrorItem>();
    const mirrorTimers = new Map<DocId, number>();
    const clearMirrorTimer = (side: DocId) => {
        const id = mirrorTimers.get(side);
        if (id != null) {
            window.clearTimeout(id);
            mirrorTimers.delete(side);
        }
    };
    const clearAllMirrorTimers = () => {
        for (const id of mirrorTimers.values()) window.clearTimeout(id);
        mirrorTimers.clear();
        pendingMirror.clear();
    };
    const navStack = new NavStack();
    const scrolledSides = new Set<DocId>();

    const bumpMute = (ms: number) => {
        const next = performance.now() + ms;
        if (next > muteUntilAt) muteUntilAt = next;
    };

    const navMuteUntil = () => muteUntilAt;
    const consumePendingJump = (side: DocId): Pos | null => {
        const pos = pendingJump.get(side) ?? null;
        pendingJump.delete(side);
        return pos;
    };
    const consumePendingMirror = (side: DocId) => {
        clearMirrorTimer(side);
        const pd = pendingMirror.get(side);
        if (pd !== undefined) pendingMirror.delete(side);
        return pd;
    };

    const holdAfterJump = () => {
        engine?.holdAfterJump();
    };

    const onNavBegin = () => {
        navHolds++;
        bumpMute(600);
        engine?.holdAfterJump();
        window.setTimeout(() => {
            navHolds = Math.max(0, navHolds - 1);
        }, 600);
    };

    const samePos = (a: Pos, b: Pos): boolean =>
        a.page === b.page &&
        Math.abs(a.fraction - b.fraction) < 0.002 &&
        Math.abs((a.viewport ?? 0) - (b.viewport ?? 0)) < 0.01;

    // ---------- 位置持久化 ----------
    const saveNow = ({
        mode = store.mode(),
        keepalive,
    }: { mode?: Mode; keepalive?: boolean } = {}) => {
        const positions: Partial<Record<DocId, Pos>> = {};
        const spot =
            store.mode() === "reading" ? store.reading()?.spot() : undefined;
        for (const side of BOTH) {
            // 首页和书库按 PDF 的页码算读到哪里，重排视图里也要存
            const pos = spot && crossing.toPane({ spot }, side);
            if (pos) positions[side] = pos;
            const h = store.handles()[side];
            if (!h || !store.paneVisible(side)) continue;
            try {
                positions[side] = capturePos(h);
            } catch {
                /* 拆解期跳过 */
            }
        }
        const placed = !!spot || Object.keys(positions).length > 0;
        // 精读没有窗格，自己记着停在哪里；进出精读时，这里只记换成了哪种视图
        const around = [mode, store.mode()].includes("insight");
        if (!placed && !(around && store.info())) return;
        const state: ReadingState = {
            positions,
            spot: spot ?? undefined,
            active: store.active(),
            mode,
            zoom: store.zoom(),
            sync: store.syncing(),
            swapped: store.swapped(),
            document_version: store.info()?.documents.translated?.version,
        };
        void api
            .putPosition(store.taskId(), state, { keepalive })
            .catch(() => undefined);
    };

    const persistPosition = () => {
        window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => saveNow(), SAVE_DEBOUNCE_MS);
    };

    const clearSaveTimer = () => {
        window.clearTimeout(saveTimer);
        saveTimer = 0;
    };

    const flushSave = () => {
        if (saveTimer) {
            window.clearTimeout(saveTimer);
            saveTimer = 0;
            saveNow();
        }
    };

    // ---------- 漂移与跳回 ----------
    const updateDrift = () => {
        if (store.mode() !== "split" || store.syncing()) {
            setDrift({});
            return;
        }
        const next: Partial<Record<DocId, boolean>> = {};
        for (const side of ["original", "translated"] as const) {
            const me = store.handles()[side];
            const otherSide = other(side);
            const src = store.handles()[otherSide];
            if (!me || !src) continue;
            try {
                const expected = scrollTopFor(
                    me,
                    store.mapper()(capturePos(src), otherSide),
                );
                next[side] =
                    expected !== null &&
                    Math.abs(me.el.scrollTop - expected) > JUMPBACK_PX;
            } catch {
                /* 窗格拆解期跳过 */
            }
        }
        setDrift(next);
    };

    const jumpBack = (side: DocId) => {
        const me = store.handles()[side];
        const otherSide = other(side);
        const src = store.handles()[otherSide];
        if (!me || !src) return;
        jumpTo(me, store.mapper()(capturePos(src), otherSide));
        setDrift((d) => ({ ...d, [side]: false }));
        persistPosition();
    };

    /** 这一栏动过，下一帧重算读到第几页、两栏还对不对得上。
        页码处处按阅读线落在哪一页算，不用 pdf.js 那个露得最多的一页 */
    const track = (side: DocId) => {
        scrolledSides.add(side);
        if (driftRaf) return;
        driftRaf = window.requestAnimationFrame(() => {
            driftRaf = 0;
            const sides = [...scrolledSides];
            scrolledSides.clear();
            for (const s of sides) {
                const h = store.handles()[s];
                if (!h) continue;
                try {
                    const p = capturePos(h).page;
                    if (p !== pageNums()[s]) {
                        setPageNums((prev) => ({ ...prev, [s]: p }));
                    }
                } catch {
                    /* ignore */
                }
            }
            if (navHolds === 0) updateDrift();
        });
    };
    const onUserScroll = (side: DocId) => {
        persistPosition();
        track(side);
    };

    // ---------- 双栏镜像与统一配对跳回栈 ----------
    const resolveMappedJump = async (
        dstSide: DocId,
        dh: AnyHandle,
        dest: unknown,
        srcSide: DocId,
        epoch: number,
    ): Promise<{ pre: Pos; post: Pos; mappedPos: Pos } | null> => {
        const sh = store.handles()[srcSide];
        if (!sh || !("resolveDestPos" in sh) || !sh.resolveDestPos) {
            return null;
        }
        let srcPos: Pos | null;
        try {
            srcPos = await sh.resolveDestPos(dest);
        } catch {
            return null;
        }
        if (!srcPos) return null;
        if (epoch !== navEpoch || store.handles()[dstSide] !== dh) {
            return null;
        }
        const mappedPos = store.mapper()(srcPos, srcSide);
        const pre = capturePos(dh);
        dh.jump(mappedPos);
        return { pre, post: capturePos(dh), mappedPos };
    };

    const commitNavResult = (
        dstSide: DocId,
        pre: Pos,
        post: Pos,
        source: NavJumpSource,
        hasBase: boolean,
    ) => {
        if (samePos(pre, post)) return;
        if (hasBase && navStack.canBack()) {
            navStack.patchTop(dstSide, { pre, post });
        } else {
            navStack.push({ [dstSide]: { pre, post }, source });
        }
    };

    const mirrorTo = (
        dstSide: DocId,
        dest: unknown,
        tries = 2,
        opts?: {
            srcSide?: DocId;
            epoch?: number;
            source?: NavJumpSource;
            hasBase?: boolean;
        },
    ): void => {
        const srcSide = opts?.srcSide ?? other(dstSide);
        const epoch = opts?.epoch ?? navEpoch;
        const source = opts?.source ?? "link";
        const hasBase = opts?.hasBase ?? false;
        clearMirrorTimer(dstSide);
        pendingMirror.delete(dstSide);
        const dh = store.handles()[dstSide];
        if (!dh) {
            pendingMirror.set(dstSide, {
                dest,
                srcSide,
                epoch,
                source,
                hasBase,
            });
            return;
        }
        onNavBegin();
        void (async () => {
            let r: { pre: Pos; post: Pos } | null | undefined;
            let mappedPos: Pos | null = null;
            const isExplicitArray = Array.isArray(dest);
            try {
                // 显式 PDF 目标数组（含间接引用或源坐标系坐标）绝不直接传给对侧 PDF，须先在源 PDF 解析后走 mapper
                if (!isExplicitArray) {
                    if ("mirrorDest" in dh && dh.mirrorDest) {
                        r = await dh.mirrorDest(dest);
                    } else if (
                        "gotoAnchor" in dh &&
                        dh.gotoAnchor &&
                        typeof dest === "string"
                    ) {
                        r = dh.gotoAnchor(dest);
                    }
                }
                if (!r && (isExplicitArray || typeof dest === "string")) {
                    const mapped = await resolveMappedJump(
                        dstSide,
                        dh,
                        dest,
                        srcSide,
                        epoch,
                    );
                    if (mapped) {
                        r = { pre: mapped.pre, post: mapped.post };
                        mappedPos = mapped.mappedPos;
                    }
                }
            } catch {
                r = null;
            }
            if (epoch !== navEpoch || store.handles()[dstSide] !== dh) return;
            if (r) {
                clearMirrorTimer(dstSide);
                pendingMirror.delete(dstSide);
                commitNavResult(dstSide, r.pre, r.post, source, hasBase);
                if (mappedPos && "flashAtPos" in dh) {
                    dh.flashAtPos?.(mappedPos);
                } else if ("flashDest" in dh) {
                    dh.flashDest?.(dest);
                }
                bumpMute(250);
                return;
            }
            if (store.mode() === "split" && tries > 0) {
                clearMirrorTimer(dstSide);
                const item: PendingMirrorItem = {
                    dest,
                    srcSide,
                    epoch,
                    source,
                    hasBase,
                };
                pendingMirror.set(dstSide, item);
                const timer = window.setTimeout(() => {
                    if (mirrorTimers.get(dstSide) === timer) {
                        mirrorTimers.delete(dstSide);
                    }
                    if (
                        epoch !== navEpoch ||
                        pendingMirror.get(dstSide) !== item
                    ) {
                        return;
                    }
                    pendingMirror.delete(dstSide);
                    mirrorTo(dstSide, dest, tries - 1, {
                        srcSide,
                        epoch,
                        source,
                        hasBase,
                    });
                }, 1200);
                mirrorTimers.set(dstSide, timer);
            }
        })();
    };

    const recordJump = (
        side: DocId,
        pre: Pos,
        post: Pos,
        source: NavJumpSource = "sentence",
    ) => {
        if (samePos(pre, post)) return;
        clearAllMirrorTimers();
        navEpoch++;
        navStack.push({ [side]: { pre, post }, source });
    };

    const onDestJump = (
        side: DocId,
        dest: unknown,
        pre: Pos,
        post: Pos,
        source: NavJumpSource = "link",
    ) => {
        clearAllMirrorTimers();
        const epoch = ++navEpoch;
        const moved = !samePos(pre, post);
        if (moved) {
            navStack.push({ [side]: { pre, post }, source });
        }
        if (store.mode() !== "split") return;
        mirrorTo(other(side), dest, 2, {
            srcSide: side,
            epoch,
            source,
            hasBase: moved,
        });
    };

    const clearNav = () => {
        clearAllMirrorTimers();
        navEpoch++;
        navStack.clear();
    };

    const fromTask = createMemo<string | null>(() => {
        const r = route();
        if (r.page !== "reader" || r.taskId !== store.taskId()) return null;
        return r.from && r.from !== store.taskId() ? r.from : null;
    });
    // ?originalPage=N：每次导航生成新请求，每侧窗格至多消费一次
    const pageRequest = createMemo(() => {
        const r = route();
        if (r.page !== "reader" || r.taskId !== store.taskId()) return null;
        if (r.originalPage === undefined) return null;
        navSeq(); // 同 hash 重复点击也重新触发
        return {
            page: r.originalPage,
            started: false,
            pending: new Set<DocId>(["original", "translated"]),
        };
    });
    /** 有效的原文 PDF 物理页；无原文、非 PDF 或越界时为 null */
    const originalPage = createMemo<number | null>(() => {
        const n = pageRequest()?.page ?? 0;
        if (!Number.isSafeInteger(n) || n < 1 || store.view() !== "pdf")
            return null;
        return n <= (store.info()?.documents.original?.pages ?? 0) ? n : null;
    });
    /** 取出该侧尚未执行的原文页目标；译文页数可不同，经 mapper 换算 */
    const consumeOriginalPage = (side: DocId): Pos | null => {
        const page = originalPage();
        if (page == null || !pageRequest()?.pending.delete(side)) return null;
        const pos: Pos = { page, fraction: 0 };
        return side === "original" ? pos : store.mapper()(pos, "original");
    };
    const deepSeq = createMemo<number | null>(() => {
        const r = route();
        if (r.page !== "reader" || r.taskId !== store.taskId()) return null;
        return r.seq ?? null;
    });

    const returnToSrc = () => {
        const f = fromTask();
        if (!f) return;
        // 站内从来源任务跳转而来时优先走浏览器后退，完整保留 A → B → C 回程链
        if (currentHistoryIdx() > 0 && currentHistoryFrom() === f) {
            window.history.back();
            return;
        }
        navigate(hrefOf({ page: "reader", taskId: f }), { replace: true });
    };

    /** 去 `place`，看着的是哪种视图就在哪种视图里去 */
    const goTo = (place: Place) => {
        if (store.mode() === "reading") {
            store.reading()?.goTo(crossing.toReading(place));
            return;
        }
        for (const side of BOTH) {
            if (!store.paneVisible(side)) continue;
            const pos = crossing.toPane(place, side);
            try {
                if (pos) store.handles()[side]?.jump(pos);
            } catch {
                /* 窗格拆解期跳过 */
            }
        }
    };

    const applyNavEntry = (entry: NavEntry, field: "pre" | "post") => {
        onNavBegin();
        const spot = entry.reading?.[field];
        if (spot || store.mode() === "reading") {
            const side: DocId = entry.original ? "original" : "translated";
            const pos = entry[side]?.[field];
            const place: Place | undefined = spot
                ? { spot }
                : pos && { side, pos };
            if (place) goTo(place);
            persistPosition();
            return;
        }
        let jumpedVisible = false;
        for (const side of ["original", "translated"] as const) {
            const sidePos = entry[side];
            if (!sidePos || !store.paneVisible(side)) continue;
            const h = store.handles()[side];
            if (!h) continue;
            try {
                h.jump(sidePos[field]);
                jumpedVisible = true;
            } catch {
                /* 窗格拆解期跳过 */
            }
        }
        // 单栏切换后当前可见窗格可能缺少记录时，将隐藏侧坐标经 mapper 映射到可见窗格
        if (!jumpedVisible) {
            for (const dstSide of [store.active(), other(store.active())]) {
                if (!store.paneVisible(dstSide)) continue;
                const th = store.handles()[dstSide];
                const srcSide = other(dstSide);
                const srcPos = entry[srcSide]?.[field];
                if (!th || !srcPos) continue;
                try {
                    th.jump(store.mapper()(srcPos, srcSide));
                    break;
                } catch {
                    /* 窗格拆解期跳过 */
                }
            }
        }
        persistPosition();
    };

    const navBack = () => {
        clearAllMirrorTimers();
        navEpoch++;
        const entry = navStack.back();
        if (!entry) return;
        applyNavEntry(entry, "pre");
    };

    const navFwd = () => {
        clearAllMirrorTimers();
        navEpoch++;
        const entry = navStack.fwd();
        if (!entry) return;
        applyNavEntry(entry, "post");
    };

    const deepSeqTarget = (
        side: DocId = store.active(),
        seqOverride?: number | null,
    ): Pos | null => {
        const seq = seqOverride !== undefined ? seqOverride : deepSeq();
        if (seq == null) return null;
        if (store.view() === "pdf") {
            const map = store.seqposMap();
            const direct = seqPos(
                map,
                seq,
                side === "translated" ? "zh" : "en",
            );
            if (direct) return direct;
            const otherSide = other(side);
            const peer = seqPos(
                map,
                seq,
                otherSide === "translated" ? "zh" : "en",
            );
            return peer ? store.mapper()(peer, otherSide) : null;
        }
        const chunks = store.dual()?.chunks ?? [];
        const i = chunks.findIndex((c) => c.seq === seq);
        return i >= 0 ? { page: i + 1, fraction: 0 } : null;
    };

    // ---------- 同步引擎 + 缩放 + 页码 + 分栏拖拽 ----------
    createEffect(() => {
        engine?.dispose();
        engine = null;
        if (store.mode() !== "split") return;
        const a = store.handles().original;
        const b = store.handles().translated;
        if (!a || !b) return;
        const e = new SyncEngine(a, b, store.mapper(), navMuteUntil);
        e.syncing = untrack(store.syncing);
        engine = e;
        onCleanup(() => e.dispose());
    });

    createEffect(() => {
        if (engine) engine.syncing = store.syncing();
    });

    const setSync = (on: boolean) => {
        store.setSyncing(on);
        if (engine) {
            engine.syncing = on;
            if (on) {
                const src =
                    store.handles()[store.active()] ?? store.handles().original;
                if (src) engine.alignNow(src);
            }
        }
        if (!on) updateDrift();
        persistPosition();
    };

    const applyZoomTo = (h: AnyHandle | undefined, z: string) => {
        if (!h || !z) return;
        const ph = h as PaneHandle;
        if (ph.setScaleValue) {
            if (z.endsWith("%")) ph.setScale(Number(z.slice(0, -1)) / 100);
            else ph.setScaleValue(z);
            return;
        }
        (h as HtmlPaneHandle | DomPaneHandle).setFontSize?.(zoomToFontPx(z));
    };

    createEffect(() => {
        const z = store.zoom();
        for (const side of ["original", "translated"] as const) {
            applyZoomTo(store.handles()[side], z);
        }
    });

    const applyZoom = (z: string) => {
        store.setZoom(z);
        persistPosition();
    };
    /** 正在看的这一栏实际放大到百分之几 */
    const scaleNow = (): number | undefined => {
        const pane = store.handles()[store.active()];
        const session = pane && "session" in pane ? pane.session : undefined;
        const scale = session?.viewer.currentScale;
        return scale ? Math.round(scale * 100) : undefined;
    };
    /** 没有 PDF 时放大的是字，最多到两倍 */
    const stepZoom = (by: 1 | -1) =>
        applyZoom(
            zoomStep(store.zoom(), by, {
                now: scaleNow(),
                most: store.isPdf() ? undefined : 200,
            }),
        );

    const gotoPageInternal = (n: number, keepNav: boolean) => {
        if (!keepNav) clearNav();
        engine?.releaseJumpHold();
        store.handles()[store.active()]?.gotoPage?.(n);
    };

    const gotoPage = (n: number) => gotoPageInternal(n, false);

    const stepPage = (d: number) => {
        const cur = pageNums()[store.active()] ?? 1;
        const total = store.pageCounts()[store.active()] || 1;
        gotoPageInternal(Math.min(total, Math.max(1, cur + d)), true);
    };

    const onDividerDown = (e: PointerEvent, panesEl: HTMLDivElement) => {
        e.preventDefault();
        const bar = e.currentTarget as HTMLElement;
        bar.setPointerCapture(e.pointerId);
        const r = panesEl.getBoundingClientRect();
        const move = (ev: PointerEvent) => {
            if (r.width <= 0) return;
            const frac = (ev.clientX - r.left) / r.width;
            const logical = store.swapped() ? 1 - frac : frac;
            setSplitPct(clamp(logical, SPLIT_PCT_MIN, SPLIT_PCT_MAX));
        };
        const up = () => {
            bar.removeEventListener("pointermove", move);
            bar.removeEventListener("pointerup", up);
            bar.removeEventListener("pointercancel", up);
        };
        bar.addEventListener("pointermove", move);
        bar.addEventListener("pointerup", up);
        bar.addEventListener("pointercancel", up);
    };

    // ---------- 模式切换保位置 ----------
    const closeHiddenOverlays = (next: Mode) => {
        for (const s of ["original", "translated"] as const) {
            if (next === "split" || next === s) continue;
            const h = store.handles()[s] as
                PaneHandle | DomPaneHandle | undefined;
            for (const layer of ["cite", "find"] as const) {
                try {
                    if (h?.escOpen?.(layer)) h.escClose?.(layer);
                } catch {
                    /* 拆解期跳过 */
                }
            }
        }
    };

    /** 现在读到哪里，换模式之前先记下来 */
    const here = (): Place | null => {
        if (store.mode() === "insight") return aside;
        if (store.mode() === "reading") {
            const spot = store.reading()?.spot();
            if (spot) lately = spot;
            return spot ? { spot } : null;
        }
        const side = ([store.active(), ...BOTH] as const).find(
            (id) => store.paneVisible(id) && store.handles()[id],
        );
        const pane = side && store.handles()[side];
        if (!pane) return null;
        // 停在最上面就是停在文章开头；按阅读线算会落到正文里，换过去看不到题目
        if (pane.el.scrollTop <= 1) return { spot: START };
        return { side, pos: capturePos(pane) };
    };

    /** 各栏停到 `place`。没挂上的窗格先记着，挂上时来取 */
    const goPanes = (next: Mode, place: Place) => {
        // 左右对照时，原来就看着的那一栏留在原处
        const sides =
            next === "split"
                ? BOTH.filter((id) => !("side" in place) || id !== place.side)
                : [next as DocId];
        const moves: { side: DocId; pane: AnyHandle; to: Pos }[] = [];
        const at = new Map<DocId, Pos>();
        crossed = "spot" in place ? { spot: place.spot, at } : null;
        for (const side of sides) {
            const to = crossing.toPane(place, side);
            if (to) at.set(side, to);
            const pane = store.handles()[side];
            if (to && pane) moves.push({ side, pane, to });
            else if (to) pendingJump.set(side, to);
        }
        if (!moves.length) return;
        const jump = () => {
            modeJumpRaf = 0;
            onNavBegin();
            for (const { side, pane, to } of moves) {
                if (store.handles()[side] !== pane) continue;
                try {
                    pane.jump(to);
                } catch {
                    /* 窗格已卸载，跳过迟到跳转 */
                }
            }
            engine?.holdAfterJump();
        };
        const hidden = moves.some(({ side }) => !store.paneVisible(side));
        modeJumpRaf = requestAnimationFrame(
            hidden
                ? () => {
                      // 多等一帧：让 PdfPane 的 ResizeObserver 先完成 wasHidden -> reapplyFit + invalidateGeom
                      modeJumpRaf = requestAnimationFrame(jump);
                  }
                : jump,
        );
    };

    /** 换过来之后没有滚动过，就回到原来那一处；每次都重新换算，来回切会越走越偏 */
    const back = (side: DocId): ReadingSpot | null => {
        const pane = store.handles()[side];
        const to = crossed?.at.get(side);
        const top = pane && to && scrollTopFor(pane, to);
        if (top == null) return null;
        const { scrollTop, scrollHeight, clientHeight } = pane!.el;
        const still = clamp(top, 0, scrollHeight - clientHeight) - scrollTop;
        return Math.abs(still) <= STILL_PX ? crossed!.spot : null;
    };

    /** 重排视图打开时停在哪里 */
    const readingStart = (): ReadingSpot | null => {
        if (pendingSpot) return pendingSpot;
        const seq = deepSeq();
        if (seq != null) return spotOfSeq(seq);
        const saved = store.info()?.reading;
        if (saved?.mode === "reading" && saved.spot) return saved.spot;
        const side = saved?.active ?? "translated";
        const pos = saved?.positions?.[side];
        return pos ? crossing.toReading({ side, pos }) : null;
    };

    /** 换视图。默认停在现在读到的地方；`at` 指定要去看哪一处 */
    const planModeChange = (
        next: Mode,
        opts: { skipAutoJump?: boolean; at?: Place } = {},
    ) => {
        if (next === store.mode() || !store.views().includes(next)) return;
        closeHiddenOverlays(next);
        if (modeJumpRaf) {
            window.cancelAnimationFrame(modeJumpRaf);
            modeJumpRaf = 0;
        }
        const place = opts.at ?? here();
        pendingJump.clear();
        aside = null;
        if (next === "insight") {
            aside = place;
            saveNow({ mode: next });
            clearSaveTimer();
            store.setMode(next);
            return;
        }
        if (place && !opts.skipAutoJump) {
            if (next === "reading") {
                pendingSpot =
                    ("side" in place && back(place.side)) ||
                    crossing.toReading(place, lately);
                store.reading()?.goTo(pendingSpot);
            } else {
                goPanes(next, place);
            }
        }
        // 从精读换回来，不等窗格排好就先记下，这之前离开也算数
        if (store.mode() === "insight") saveNow({ mode: next });
        onNavBegin();
        store.setMode(next);
        // 跟着链接跳到原文页时换的不算，那不是人选的；译好之前也不算，那时只有进度可看
        if (!opts.skipAutoJump && store.info()) lastView.set(next);
        if (next === "split") engine?.holdAfterJump();
        else if (next !== "reading") store.setActive(next);
        persistPosition();
    };

    // 切换任务时清空上一篇的跳转返回栈与待发镜像
    createEffect(
        on(
            () => store.taskId(),
            () => clearNav(),
            { defer: true },
        ),
    );

    // 原文页定位：info 就绪后每次导航只启动一次，不干预用户随后切换模式
    createEffect(
        on([pageRequest, originalPage], ([req, page]) => {
            if (!req || page == null || req.started) return;
            req.started = true;
            clearAllMirrorTimers();
            navEpoch++;
            if (store.mode() === "split" || store.mode() === "original") {
                if (modeJumpRaf) window.cancelAnimationFrame(modeJumpRaf);
                pendingJump.clear();
                onNavBegin();
            } else {
                // 从重排、精读过来的人多半要对着译文看这一页
                const both =
                    ["reading", "insight"].includes(store.mode()) &&
                    !narrowWindow();
                planModeChange(both ? "split" : "original", {
                    skipAutoJump: true,
                });
            }
            store.setActive("original");
            modeJumpRaf = window.requestAnimationFrame(() => {
                modeJumpRaf = window.requestAnimationFrame(() => {
                    modeJumpRaf = 0;
                    if (pageRequest() !== req) return;
                    engine?.holdAfterJump();
                    for (const side of ["original", "translated"] as const) {
                        const h = store.handles()[side];
                        // 未就绪的窗格留给 paneReady 消费
                        const pos = h ? consumeOriginalPage(side) : null;
                        if (!h || !pos || !store.paneVisible(side)) continue;
                        try {
                            h.jump(pos);
                        } catch {
                            req.pending.add(side); // 会话重建中，交还 paneReady
                        }
                    }
                });
            });
        }),
    );

    // 同任务切换 ?seq=N 时立即跳转已挂载窗格（初始挂载交由 paneReady 处理）
    let prevDeepSeq = untrack(deepSeq);
    createEffect(
        on(
            deepSeq,
            (nextSeq) => {
                const prevSeq = prevDeepSeq;
                prevDeepSeq = nextSeq;
                if (nextSeq == null || nextSeq === prevSeq) return;
                if (originalPage() != null) return; // 有效原文页优先
                clearAllMirrorTimers();
                navEpoch++;
                onNavBegin();
                if (store.mode() === "reading") {
                    store.reading()?.goTo(spotOfSeq(nextSeq));
                    return;
                }
                for (const side of ["original", "translated"] as const) {
                    if (!store.paneVisible(side)) continue;
                    const ph = store.handles()[side];
                    if (!ph) continue;
                    const pos = deepSeqTarget(side, nextSeq);
                    if (!pos) continue;
                    try {
                        ph.jump(pos);
                    } catch {
                        /* 窗格拆解期忽略 */
                    }
                }
            },
            { defer: true },
        ),
    );

    // ---------- 浏览器事件与清理 ----------
    onMount(() => {
        const onHide = () => saveNow({ keepalive: true });
        const onVis = () => {
            if (!document.hidden) void taskStore.ensureFresh();
        };
        window.addEventListener("pagehide", onHide);
        document.addEventListener("visibilitychange", onVis);
        onCleanup(() => {
            window.removeEventListener("pagehide", onHide);
            document.removeEventListener("visibilitychange", onVis);
        });
    });

    onCleanup(() => {
        engine?.dispose();
        engine = null;
        if (driftRaf) window.cancelAnimationFrame(driftRaf);
        if (modeJumpRaf) window.cancelAnimationFrame(modeJumpRaf);
        clearAllMirrorTimers();
        flushSave();
    });

    return {
        engine: () => engine,
        pageNums,
        track,
        drift,
        splitPct,
        setSplitPct,
        navStack,
        navMuteUntil,
        consumePendingJump,
        readingStart,
        consumePendingMirror,
        holdAfterJump,
        onNavBegin,
        samePos,
        mirrorTo,
        recordJump,
        onDestJump,
        clearNav,
        navBack,
        navFwd,
        deepSeqTarget,
        consumeOriginalPage,
        fromTask,
        returnToSrc,
        saveNow,
        persistPosition,
        clearSaveTimer,
        flushSave,
        updateDrift,
        jumpBack,
        onUserScroll,
        setSync,
        applyZoom,
        stepZoom,
        scaleNow,
        gotoPage,
        stepPage,
        onDividerDown,
        planModeChange,
    };
}

export type NavController = ReturnType<typeof createNavController>;
