// state/navController —— 导航与同步控制器（Strict DAG 第 2 层，仅依赖 readerStore）。
// 收拢原 host/navPosition + host/syncZoom + host/modeSwitch：
// 单一统一配对 NavStack + 跨 PDF 目标坐标/引用安全映射 + 历史感知的 returnToSrc。

import {
    batch,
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
    goBack,
    hrefOf,
    navigate,
    navSeq,
    route,
} from "../../router";
import { taskStore } from "../../stores/tasks";
import { typing } from "../../ui/keys";
import { other, type DocId, type Pos } from "../logic/alignment";
import { dragBar } from "../logic/dragBar";
import { clamp, zoomStep } from "../logic/paneUtils";
import {
    capturePos,
    jumpTo,
    NAV_SCROLL_KEYS,
    NavStack,
    scrollTopFor,
    SyncEngine,
    type NavEntry,
    type NavJumpSource,
} from "../logic/sync";
import { seqPos } from "../pdf/pdfSeq";
import { START } from "../reading/spot";
import { createCrossing, spotOfSeq, type Place } from "./crossing";
import {
    readReadingCache,
    writeReadingCache,
    type AnyHandle,
    type ReaderStore,
} from "./readerStore";
import { isPaged, lastView, narrowWindow, type Mode } from "./views";

const BOTH = ["original", "translated"] as const;
const JUMPBACK_PX = 500;
const STILL_PX = 8;
const SAVE_DEBOUNCE_MS = 1000;
const HANDS = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
const HAND_OPTIONS = { capture: true, passive: true } as const;
export const SPLIT_PCT_MIN = 0.25;
export const SPLIT_PCT_MAX = 0.75;

export function createNavController(store: ReaderStore) {
    const [pageNums, setPageNums] = createSignal<Record<DocId, number>>({
        original: 1,
        translated: 1,
    });
    const [drift, setDrift] = createSignal<Partial<Record<DocId, boolean>>>({});
    const [splitPct, setSplitPct] = createSignal(0.5);
    const [dividerDragging, setDividerDragging] = createSignal(false);
    const crossing = createCrossing(store);

    let engine: SyncEngine | null = null;
    let navHolds = 0;
    let muteUntilAt = 0;
    let navEpoch = 0;
    let saveTimer = 0;
    let driftRaf = 0;
    let modeSyncRaf = 0;
    let pageRaf = 0;
    /** 换到左右对照时同步引擎还没建好，建好后先压住，不让两栏互相拉 */
    let holdNextEngine = false;
    let pendingSpot: ReadingSpot | null = null;
    /** 从重排换到 PDF 时读到哪里、各栏因此停在哪里 */
    let crossed: { spot: ReadingSpot; at: Map<DocId, Pos> } | null = null;
    /** 换到精读时论文读到哪里，换回来还在那里 */
    let aside: Place | null = null;
    /** 上次在重排里读到哪里 */
    let lately: ReadingSpot | null = null;
    /** 链接指着的译块还不知道在哪里：句子对照没算好。先记着，算好了再去 */
    const [owed, setOwed] = createSignal<{ seq: number; epoch: number }>();
    /** 等的时候人自己动过，不再拉他去的那一块 */
    let declined: number | null = null;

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
    /** 刚离开又回来的这一篇，跳转的来回接着用 */
    const recallJumps = (id: string) => {
        const kept = readReadingCache(id);
        if (kept?.navEntries?.length)
            navStack.restore(kept.navEntries, kept.navIdx ?? -1);
    };
    recallJumps(untrack(store.taskId));
    const scrolledSides = new Set<DocId>();

    const bumpMute = (ms: number) => {
        const next = performance.now() + ms;
        if (next > muteUntilAt) muteUntilAt = next;
    };

    const navMuteUntil = () => muteUntilAt;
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
    /** 现在看着的是什么、读到哪里；还没有排好的窗格可量时为 null */
    const readingNow = (mode: Mode): ReadingState | null => {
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
        if (!placed && !(around && store.info())) return null;
        return {
            positions,
            spot: spot ?? undefined,
            active: store.active(),
            mode,
            zoom: store.zoom(),
            sync: store.syncing(),
            swapped: store.swapped(),
            document_version: store.info()?.documents.translated?.version,
        };
    };

    /** 在内存里也留一份：服务收下之前又打开这一篇，也停在离开的地方，跳转的来回也还在。
        这次没看的那一栏，沿用它上次的位置 */
    const remember = (now: ReadingState, save?: { at?: number }) => {
        const id = store.taskId();
        const before = readReadingCache(id);
        const last = before?.reading ?? store.info()?.reading;
        const kept =
            last?.document_version === now.document_version ? last : undefined;
        const { entries, idx } = navStack.snapshot();
        writeReadingCache(id, {
            reading: {
                ...now,
                spot: now.spot ?? kept?.spot,
                positions: { ...kept?.positions, ...now.positions },
            },
            navEntries: entries,
            navIdx: idx,
            // 打开后没动过，位置就是服务给的那个
            save: save ?? (before ? before.save : { at: Date.now() }),
        });
    };

    const saveNow = ({
        mode = store.mode(),
        keepalive,
    }: { mode?: Mode; keepalive?: boolean } = {}) => {
        const now = readingNow(mode);
        if (!now) return;
        const save: { at?: number } = {};
        remember(now, save);
        void api.putPosition(store.taskId(), now, { keepalive }).then(
            () => (save.at = Date.now()),
            () => undefined,
        );
    };

    const clearSaveTimer = () => {
        window.clearTimeout(saveTimer);
        saveTimer = 0;
    };

    const persistPosition = () => {
        window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => {
            saveTimer = 0;
            saveNow();
        }, SAVE_DEBOUNCE_MS);
    };

    /** 离开之前。动过的还没存就现在存，页面关了请求也照发；没动过的只记在内存里 */
    const flushSave = () => {
        if (saveTimer) {
            clearSaveTimer();
            saveNow({ keepalive: true });
            return;
        }
        const now = readingNow(store.mode());
        if (now) remember(now);
    };

    // ---------- 漂移与跳回 ----------
    const updateDrift = () => {
        const next: Partial<Record<DocId, boolean>> = {};
        if (store.mode() === "split" && !store.syncing()) {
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
        }
        setDrift((prev) =>
            Boolean(prev.original) === Boolean(next.original) &&
            Boolean(prev.translated) === Boolean(next.translated)
                ? prev
                : next,
        );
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

    /** 从哪一篇跳过来的。站内跳转记在这一条历史里；别处发来的链接带着 ?from= */
    const fromTask = createMemo<string | null>(() => {
        const r = route();
        navSeq();
        const linked = r.page === "reader" ? r.from : undefined;
        const from = currentHistoryFrom() ?? linked;
        return from && from !== store.taskId() ? from : null;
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

    /** 站内跳来的用浏览器的后退，一路经过的几篇都还在；从链接打开的没有上一条可退 */
    const returnToSrc = () => {
        const from = fromTask();
        if (!from || currentHistoryFrom()) return goBack();
        navigate(hrefOf({ page: "reader", taskId: from }), { replace: true });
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

    /** 找位置要用的东西还在路上 */
    const seqComing = () => store.alignPending() || store.dual() === undefined;
    const oweSeq = (seq: number) => {
        if (seqComing())
            setOwed((now) =>
                now?.seq === seq ? now : { seq, epoch: navEpoch },
            );
    };
    const declineSeq = () => {
        const waiting = untrack(owed);
        if (!waiting) return;
        declined = waiting.seq;
        setOwed();
    };
    /** 链接指着的译块在这一栏的哪里；眼下找不到就记着，找得到了再去 */
    const linkedPos = (side: DocId): Pos | null => {
        const seq = deepSeq();
        if (seq == null || seq === declined) return null;
        const pos = deepSeqTarget(side, seq);
        if (!pos) oweSeq(seq);
        return pos;
    };
    /** 看得见的各栏都去这一块，有一栏去得了就算到了 */
    const jumpPanes = (seq: number, flash = false): boolean => {
        let jumped = false;
        for (const side of BOTH) {
            if (!store.paneVisible(side)) continue;
            const pane = store.handles()[side];
            const pos = pane && deepSeqTarget(side, seq);
            if (!pos) continue;
            try {
                pane.jump(pos);
                if (flash && "flashAtPos" in pane) pane.flashAtPos?.(pos);
                jumped = true;
            } catch {
                /* 窗格拆解期跳过 */
            }
        }
        return jumped;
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
        if (holdNextEngine) {
            holdNextEngine = false;
            e.holdAfterJump();
        }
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

    /** `srcSide` 是在上面捏合的那一栏，它自己已经放大好，另一栏跟着放大并对齐 */
    const applyZoom = (z: string, srcSide?: DocId) => {
        batch(() => {
            store.setZoom(z);
            if (srcSide && store.mode() === "split" && store.syncing()) {
                const peerSide = other(srcSide);
                const src = store.handles()[srcSide];
                const peer = store.handles()[peerSide];
                if (src && peer && store.paneVisible(peerSide)) {
                    try {
                        const mapped = store.mapper()(capturePos(src), srcSide);
                        if ("syncLayout" in peer && peer.syncLayout) {
                            peer.syncLayout(mapped, z);
                        } else {
                            peer.jump(mapped);
                        }
                    } catch {
                        /* 窗格拆解期跳过 */
                    }
                }
            }
        });
        bumpMute(250);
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
        declineSeq();
        if (!keepNav) clearNav();
        engine?.releaseJumpHold();
        store.handles()[store.active()]?.gotoPage?.(n);
    };

    const gotoPage = (n: number) => gotoPageInternal(n, false);

    /** 去某一个译块，看着的是哪种视图就在哪种视图里去；认不出这一块时翻到 `page` */
    const jumpToSeq = (seq: number, page?: number): void => {
        clearAllMirrorTimers();
        navEpoch++;
        onNavBegin();
        if (store.mode() === "reading") {
            store.reading()?.goTo(spotOfSeq(seq));
            persistPosition();
            return;
        }
        const jumpedAny = jumpPanes(seq, true);
        if (!jumpedAny && page != null && page >= 1) {
            gotoPageInternal(page, true);
        }
        persistPosition();
    };

    const stepPage = (d: number) => {
        const cur = pageNums()[store.active()] ?? 1;
        const total = store.pageCounts()[store.active()] || 1;
        gotoPageInternal(Math.min(total, Math.max(1, cur + d)), true);
    };

    /** 看得见的各栏按现在的宽度重排一次 */
    const syncVisibleLayouts = () => {
        for (const side of ["original", "translated"] as const) {
            if (!store.paneVisible(side)) continue;
            const h = store.handles()[side];
            if (h && "syncLayout" in h && h.syncLayout) {
                h.syncLayout();
            }
        }
    };

    /** 换视图时要去哪里先交给 store；窗格挂着又量得出大小就现在停过去，
        别的等它挂上、露出来时自己来取 */
    const settle = (side: DocId) => {
        const pane = store.handles()[side];
        if (!pane || !store.paneVisible(side)) return;
        const to = store.takePendingPos(side);
        if (!to) return;
        try {
            if (!("syncLayout" in pane)) pane.jump(to);
            else if (!pane.syncLayout(to)) store.setPendingPos(side, to);
        } catch {
            /* 窗格拆解期跳过 */
        }
    };
    const dropPending = () => {
        for (const side of BOTH) store.setPendingPos(side, undefined);
    };

    /** 换视图后各栏的宽度到下一帧才定下来 */
    const scheduleModeSync = () => {
        if (modeSyncRaf) window.cancelAnimationFrame(modeSyncRaf);
        modeSyncRaf = window.requestAnimationFrame(() => {
            modeSyncRaf = 0;
            for (const side of BOTH) settle(side);
            syncVisibleLayouts();
        });
    };

    /** `onCommit` 在松手时调用一次；拖着的时候 PDF 不重排，松手才按新宽度排 */
    const onDividerDown = (
        e: PointerEvent,
        panesEl: HTMLDivElement,
        onCommit?: (pct: number) => void,
    ) => {
        const r = panesEl.getBoundingClientRect();
        setDividerDragging(true);
        dragBar(e, {
            move(x) {
                if (r.width <= 0) return;
                const frac = (x - r.left) / r.width;
                const logical = store.swapped() ? 1 - frac : frac;
                setSplitPct(clamp(logical, SPLIT_PCT_MIN, SPLIT_PCT_MAX));
            },
            end() {
                setDividerDragging(false);
                onCommit?.(splitPct());
                syncVisibleLayouts();
            },
        });
    };

    // ---------- 模式切换保位置 ----------
    const closeHiddenOverlays = (next: Mode) => {
        for (const s of ["original", "translated"] as const) {
            if (next === "split" || next === s) continue;
            const h = store.handles()[s];
            if (!h || !("escOpen" in h) || !("escClose" in h)) continue;
            for (const layer of ["lightbox", "cite", "find"] as const) {
                try {
                    if (h.escOpen?.(layer)) h.escClose?.(layer);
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

    /** 算好各栏换到 `next` 之后停在哪里 */
    const aimPanes = (next: Mode, place: Place) => {
        // 左右对照时，原来就看着的那一栏留在原处
        const sides =
            next === "split"
                ? BOTH.filter((id) => !("side" in place) || id !== place.side)
                : [next as DocId];
        const at = new Map<DocId, Pos>();
        crossed = "spot" in place ? { spot: place.spot, at } : null;
        for (const side of sides) {
            const to = crossing.toPane(place, side);
            if (!to) continue;
            at.set(side, to);
            store.setPendingPos(side, to);
        }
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
        const from = store.mode();
        // 从单栏换到左右对照，刚才看着的那一栏仍是正在看的
        if (from === "original" || from === "translated") store.setActive(from);
        const place = opts.at ?? here();
        // 要去的是链接指明的那一页，先前等着的位置都不算了
        if (opts.skipAutoJump) dropPending();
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
                aimPanes(next, place);
            }
        }
        // 从精读换回来，不等窗格排好就先记下，这之前离开也算数
        if (from === "insight") saveNow({ mode: next });
        onNavBegin();
        holdNextEngine = next === "split";
        store.setMode(next);
        // 跟着链接跳到原文页时换的不算，那不是人选的；译好之前也不算，那时只有进度可看
        if (!opts.skipAutoJump && store.info()) lastView.set(next);
        for (const side of BOTH) settle(side);
        engine?.holdAfterJump();
        scheduleModeSync();
        persistPosition();
    };

    // 换了一篇：上一篇的跳转和待发的镜像都不要了
    createEffect(
        on(
            () => store.taskId(),
            (id) => {
                clearNav();
                recallJumps(id);
            },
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
                dropPending();
                onNavBegin();
            } else {
                // 从重排、精读过来的人多半要对着译文看这一页
                const both = !isPaged(store.mode()) && !narrowWindow();
                planModeChange(both ? "split" : "original", {
                    skipAutoJump: true,
                });
            }
            store.setActive("original");
            if (pageRaf) window.cancelAnimationFrame(pageRaf);
            pageRaf = window.requestAnimationFrame(() => {
                pageRaf = window.requestAnimationFrame(() => {
                    pageRaf = 0;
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
                declined = null;
                setOwed();
                if (nextSeq == null || nextSeq === prevSeq) return;
                if (originalPage() != null) return; // 有效原文页优先
                clearAllMirrorTimers();
                navEpoch++;
                onNavBegin();
                if (store.mode() === "reading") {
                    store.reading()?.goTo(spotOfSeq(nextSeq));
                    return;
                }
                if (!jumpPanes(nextSeq)) oweSeq(nextSeq);
            },
            { defer: true },
        ),
    );

    // 句子对照算好了，把记着的那一块补上。期间翻过页、跳去过别处的就算了
    createEffect(() => {
        const waiting = owed();
        if (!waiting) return;
        const { seq, epoch } = waiting;
        const found = BOTH.some((side) => deepSeqTarget(side, seq));
        if (!found && seqComing()) return;
        untrack(() => {
            setOwed();
            if (!found || epoch !== navEpoch || originalPage() != null) return;
            onNavBegin();
            if (jumpPanes(seq)) persistPosition();
        });
    });

    // ---------- 浏览器事件与清理 ----------
    onMount(() => {
        // 程序带来的滚动也会发 scroll，只有这几样说明是人在动
        const onHand = (e: Event) => {
            if (!untrack(owed) || !(e.target instanceof Element)) return;
            const scrolls =
                e instanceof KeyboardEvent
                    ? NAV_SCROLL_KEYS.has(e.key) && !typing(e.target)
                    : !!e.target.closest(".panes");
            if (scrolls) declineSeq();
        };
        for (const type of HANDS)
            window.addEventListener(type, onHand, HAND_OPTIONS);
        onCleanup(() => {
            for (const type of HANDS)
                window.removeEventListener(type, onHand, HAND_OPTIONS);
        });
    });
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
        if (modeSyncRaf) window.cancelAnimationFrame(modeSyncRaf);
        if (pageRaf) window.cancelAnimationFrame(pageRaf);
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
        dividerDragging,
        navStack,
        navMuteUntil,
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
        linkedPos,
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
        jumpToSeq,
        stepPage,
        onDividerDown,
        planModeChange,
    };
}

export type NavController = ReturnType<typeof createNavController>;
