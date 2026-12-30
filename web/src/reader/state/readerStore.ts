// state/readerStore —— 阅读器核心状态仓库（Strict DAG 第 1 层，零上游控制器依赖）。
// 收拢原 pages/Reader.tsx 数据装载 + host/paneRegistry + host/derives + 文献元数据增强 +
// P0 #4 published_rev 原子重载与 store 托管 retranslateChunk(seq)（彻底消除 btn.click() DOM hack
// 与 retxPending 卸载泄漏）。

import {
    batch,
    createEffect,
    createMemo,
    createSignal,
    onCleanup,
    onMount,
} from "solid-js";
import {
    api,
    ApiError,
    apiErrText,
    errText,
    isTerminal,
    REQUEST_TIMEOUT_MS,
    type AlignResponse,
    type DualChunk,
    type DualJson,
    type FileKind,
    type FileManifest,
    type ReaderInfo,
    type ReadingState,
    type TaskSnapshot,
} from "../../api/client";
import { keptRefs } from "../../stores/keptRefs";
import { consumePreloadedReader, preloadedAt } from "../../prefetch";
import { settingsStore } from "../../stores/settings";
import { mergeTaskError, taskStore } from "../../stores/tasks";
import { toast } from "../../stores/toastStore";
import { entryOf, type Entry } from "../../library/entries";
import { paperOf } from "../../library/shelf";
import { readingEntry } from "../../shell/reading";
import { downloadItems, type TaskDownload } from "../../taskFiles";
import { mergeResultStats } from "../../taskStats";
import { bracketTag, currentLang, t } from "../../i18n";
import {
    createPositionMapper,
    type Alignment,
    type DocId,
    type Pos,
} from "../logic/alignment";
import { capturePos, type NavEntry } from "../logic/sync";
import { resolveReaderView, type ReaderViewState } from "../logic/paneUtils";
import { buildCiteIndex } from "../cite/citations";
import type { UsageIndex } from "../cite/usages";
import { buildSeqIndex, seqPairs, type SeqIndex } from "../pdf/pdfSeq";
import {
    buildSentMapIndex,
    parseSentMap,
    type SentMap,
    type SentMapIndex,
} from "../pdf/pdfSentOverlay";
import type { PaneHandle } from "../pdf/pdfAnchors";
import type { HtmlPaneHandle } from "../panes/HtmlPane";
import type { DomPaneHandle } from "../panes/DomPane";
import type { ReadingHandle } from "../reading/ReadingPane";
import type { HitCtx } from "../cmd/hitContext";
import { createCiteMeta } from "./citeMeta";
import { openHighlights } from "./highlights";
import { createReflow } from "./reflow";
import {
    createSharePack,
    createTaskRetry,
    pollChunkRetranslate,
} from "./terminalActions";
import { openingView, viewsBefore, viewsOf, type Mode } from "./views";

/** 三种窗格上报的 handle 联合 */
export type AnyHandle = PaneHandle | HtmlPaneHandle | DomPaneHandle;

/** 计算终态任务的版本指纹，用于原子重载 reader 视图。 */
export function revKeyOf(snap: TaskSnapshot | null | undefined): string | null {
    if (!snap || !isTerminal(snap.status)) return null;
    return `rev:${snap.published_rev}:${snap.status}`;
}

/**
 * 合并 taskStore.task(id) → 本地 task：保护富 TaskSnapshot 字段
 * （usage / warnings / artifacts / options / glossary），避免稀疏
 * /api/tasks 列表刷新（缺席这些键）抹掉已有字段；显式传键的完整快照
 * 可正常更新/清空；终态→非终态重跑时绝不继承旧轮次的 usage / warnings / artifacts。
 */
export function mergeRichTask(
    cur: TaskSnapshot | null,
    incoming: TaskSnapshot,
): TaskSnapshot {
    if (!cur || cur.task_id !== incoming.task_id) return incoming;
    const isRerun = isTerminal(cur.status) && !isTerminal(incoming.status);
    return {
        ...incoming,
        error: mergeTaskError(incoming, cur, isRerun),
        usage: isRerun
            ? incoming.usage
            : Object.hasOwn(incoming, "usage")
              ? incoming.usage
              : cur.usage,
        warnings: isRerun
            ? incoming.warnings
            : Object.hasOwn(incoming, "warnings")
              ? incoming.warnings
              : cur.warnings,
        artifacts: isRerun
            ? incoming.artifacts
            : Object.hasOwn(incoming, "artifacts")
              ? incoming.artifacts
              : cur.artifacts,
        options: Object.hasOwn(incoming, "options")
            ? incoming.options
            : cur.options,
        glossary: Object.hasOwn(incoming, "glossary")
            ? incoming.glossary
            : cur.glossary,
    };
}

const docSides = ["original", "translated"] as const;
const EMPTY_SEQPOS: NonNullable<ReaderInfo["seqpos"]> = Object.freeze({});

function sameEdition(prev: ReaderInfo, next: ReaderInfo): boolean {
    return (
        prev.view === next.view &&
        prev.dual_url === next.dual_url &&
        docSides.every((side) => {
            const a = prev.documents[side];
            const b = next.documents[side];
            return a?.version === b?.version && a?.url === b?.url;
        })
    );
}

async function fetchIndex<T>(
    url: string,
    signal?: AbortSignal,
): Promise<T | null> {
    try {
        const timeout = AbortSignal.timeout?.(REQUEST_TIMEOUT_MS);
        const sig =
            signal && timeout && typeof AbortSignal.any === "function"
                ? AbortSignal.any([signal, timeout])
                : (signal ?? timeout);
        const res = await fetch(url, { signal: sig });
        return res.ok ? ((await res.json()) as T) : null;
    } catch {
        return null;
    }
}

/** 句子对照没取到时，隔这么久再取 */
const ALIGN_AGAIN_MS = [3_000, 15_000, 60_000];

/** 取句子对照。服务答了说没有，或者几次都没取到，就等下次打开 */
async function askAlign(
    taskId: string,
    signal: AbortSignal,
): Promise<AlignResponse | undefined> {
    for (const wait of [...ALIGN_AGAIN_MS, undefined]) {
        try {
            return await api.align(taskId);
        } catch (e) {
            if (e instanceof ApiError && e.status < 500) return undefined;
        }
        if (wait === undefined) return undefined;
        await new Promise((next) => setTimeout(next, wait));
        if (signal.aborted) return undefined;
    }
}

const RETX_POLL_MS = 1500;
const RETX_MAX_POLLS = 45;
const READING_CACHE_MAX = 20;

export interface ReadingCacheEntry {
    reading: ReadingState;
    navEntries?: NavEntry[];
    navIdx?: number;
    /** 交给服务去存的那一次。`at` 是它收下的时刻，还没收下、没存成时没有 */
    save?: { at?: number };
}

const readingCache = new Map<string, ReadingCacheEntry>();

export function readReadingCache(
    taskId: string,
): ReadingCacheEntry | undefined {
    const hit = readingCache.get(taskId);
    if (!hit) return undefined;
    readingCache.delete(taskId);
    readingCache.set(taskId, hit);
    return hit;
}

export function writeReadingCache(
    taskId: string,
    entry: ReadingCacheEntry,
): void {
    readingCache.delete(taskId);
    readingCache.set(taskId, entry);
    if (readingCache.size > READING_CACHE_MAX) {
        const oldest = readingCache.keys().next().value;
        if (oldest !== undefined) readingCache.delete(oldest);
    }
}

/**
 * 再打开时停在哪里。这里记着的服务还没收下，或者 `askedAt` 去问的时候它还没收下，就以这里的
 * 为准；除此之外听服务的，别的窗口可能又往下读过。
 */
function lastReading(
    taskId: string,
    info: ReaderInfo,
    askedAt: number,
): ReadingState | undefined {
    const here = readReadingCache(taskId);
    const version = info.documents.translated?.version;
    if (!here || here.reading.document_version !== version) return info.reading;
    const keptAt = here.save?.at;
    return keptAt !== undefined && keptAt <= askedAt
        ? info.reading
        : here.reading;
}

export function clearReadingCacheForTest(): void {
    readingCache.clear();
}

export interface ReaderStoreDeps {
    taskId(): string;
}

export function createReaderStore(deps: ReaderStoreDeps) {
    const taskId = () => deps.taskId();

    // ---------- 核心数据与阅读态信号 ----------
    const [task, setTask] = createSignal<TaskSnapshot | null>(null);
    const [info, setInfo] = createSignal<ReaderInfo | null>(null);
    const [seqpos, setSeqpos] =
        createSignal<NonNullable<ReaderInfo["seqpos"]>>(EMPTY_SEQPOS);
    const [sentmapUrl, setSentmapUrl] = createSignal<string | null>(null);
    const [alignPending, setAlignPending] = createSignal(false);
    // undefined = dual.json 未拉完；null = 无文件/拉取失败
    const [dual, setDual] = createSignal<DualJson | null | undefined>(
        undefined,
    );
    const [sentmap, setSentmap] = createSignal<SentMap | null>(null);
    const [manifest, setManifest] = createSignal<FileManifest | null>(null);

    const [picked, setMode] = createSignal<Mode>("split");
    const [syncing, setSyncing] = createSignal(true);
    const [zoom, setZoom] = createSignal("page-width");
    const [activePref, setActivePref] = createSignal<DocId>("original");
    const [swapped, setSwapped] = createSignal(false);
    const [fatal, setFatal] = createSignal("");
    /** 「部分译成」那一条提示，关掉后这次打开不再出现 */
    const [noticeShut, setNoticeShut] = createSignal(false);
    const [readerGone, setReaderGone] = createSignal(false);
    const [pdfSettled, setPdfSettled] = createSignal(false);
    const [wantSecondary, setWantSecondary] = createSignal(false);
    const [docTitles, setDocTitles] = createSignal<
        Partial<Record<DocId, string>>
    >({});

    // ---------- 窗格注册表 + per-instance UsageIndex（取代全局 paneIndexes） ----------
    const [handles, setHandles] = createSignal<
        Partial<Record<DocId, AnyHandle>>
    >({});
    const [reading, setReading] = createSignal<ReadingHandle | null>(null);
    const restoredSides = new Set<DocId>();
    const pendingPos: Partial<Record<DocId, Pos>> = {};
    const setPendingPos = (side: DocId, pos: Pos | undefined) => {
        if (pos) pendingPos[side] = pos;
        else delete pendingPos[side];
    };
    const takePendingPos = (side: DocId): Pos | undefined => {
        const p = pendingPos[side];
        delete pendingPos[side];
        return p;
    };
    const clearPendingPos = () => {
        delete pendingPos.original;
        delete pendingPos.translated;
    };
    const paneUsageIndexes = new Map<DocId, UsageIndex>();

    const setUsageIndex = (side: DocId, idx: UsageIndex | null) => {
        if (idx) paneUsageIndexes.set(side, idx);
        else paneUsageIndexes.delete(side);
    };
    const usageIndexOf = (side: DocId): UsageIndex | undefined =>
        paneUsageIndexes.get(side);

    const sideOfHit = (hit: HitCtx): DocId =>
        hit.paneSide === "en"
            ? "original"
            : hit.paneSide === "zh"
              ? "translated"
              : active();

    const bodyOf = (side: DocId): HTMLElement | null => {
        const h = handles()[side];
        return h && "bodyEl" in h && typeof h.bodyEl === "function"
            ? h.bodyEl()
            : null;
    };

    const paneVisible = (side: DocId) => mode() === "split" || mode() === side;

    // ---------- 原子版本装载（P0 #4：revKeyOf + loadEpoch + preserveReading） ----------
    let alive = true;
    let loadEpoch = 0;
    let inFlightEpoch = 0;
    let loadedRevKey: string | null = null;
    let inFlightRevKey: string | null = null;
    let secondaryGen = 0;
    let deferredSnapshot = false;
    let secondaryDualKey: string | null = null;
    let secondarySentmapKey: string | null = null;
    let keptLoadedFor: string | null = null;
    let manifestReqId = 0;
    let manifestInFlightKey: string | null = null;
    let manifestTriedKey: string | null = null;

    const resetManifest = () => {
        manifestReqId++;
        manifestInFlightKey = null;
        manifestTriedKey = null;
        setManifest(null);
    };

    const ensureManifest = () => {
        const id = taskId();
        const key = `${id}:${loadedRevKey ?? ""}`;
        if (
            manifestInFlightKey === key ||
            (manifest() !== null && manifestTriedKey === key)
        )
            return;
        const reqId = ++manifestReqId;
        manifestInFlightKey = key;
        manifestTriedKey = key;
        void api
            .files(id)
            .then((m) => {
                if (reqId === manifestReqId && alive && taskId() === id) {
                    setManifest(m);
                }
            })
            .catch(() => {
                if (reqId === manifestReqId && manifestTriedKey === key) {
                    manifestTriedKey = null;
                }
            })
            .finally(() => {
                if (reqId === manifestReqId) manifestInFlightKey = null;
            });
    };

    onCleanup(() => {
        alive = false;
        loadEpoch++;
        inFlightEpoch = 0;
        manifestReqId++;
        manifestInFlightKey = null;
        clearPendingPos();
        paneUsageIndexes.clear();
    });

    const loadReader = async (opts?: {
        preserveReading?: boolean;
        revKey?: string | null;
        skipSnapshot?: boolean;
        snapPromise?: Promise<TaskSnapshot | null>;
    }) => {
        if (!alive) return;
        const preserveReading = opts?.preserveReading ?? false;
        const rk = opts?.revKey ?? revKeyOf(task());
        if (
            rk &&
            (rk === loadedRevKey || rk === inFlightRevKey) &&
            !preserveReading
        )
            return;
        const epoch = ++loadEpoch;
        inFlightEpoch = epoch;
        inFlightRevKey = rk;
        const id = taskId();
        const current = () => alive && epoch === loadEpoch;
        const snapPromise =
            opts?.snapPromise ??
            (opts?.skipSnapshot
                ? Promise.resolve(null)
                : api.snapshot(id).catch(() => null));

        const askedAt = preloadedAt(id) ?? Date.now();
        const reader =
            (!preserveReading ? consumePreloadedReader(id) : null) ??
            api.reader(id);
        const awaitSnap = !!opts?.snapPromise || !opts?.skipSnapshot;

        try {
            const r = await reader;
            if (!current()) return;
            const prev = info();
            const reuse = preserveReading && prev && sameEdition(prev, r);
            const effectiveReading = preserveReading
                ? r.reading
                : lastReading(id, r, askedAt);
            const nextInfo =
                effectiveReading !== r.reading
                    ? { ...r, reading: effectiveReading }
                    : r;
            // 版本号变化会导致 PdfPane/DomPane 通过 keyed 重挂，提前快照各侧滚动位以便恢复
            if (preserveReading) {
                for (const side of docSides) {
                    const h = handles()[side];
                    if (!h) continue;
                    const prevVer = prev?.documents[side]?.version;
                    const nextVer = r.documents[side]?.version;
                    if (prevVer !== nextVer) {
                        try {
                            setPendingPos(side, capturePos(h));
                        } catch {
                            /* 拆解期跳过 */
                        }
                    }
                }
            }
            batch(() => {
                // 允许 PDF 先显示，但不能让旧句框、译块跟着新页面挂载。
                // html 无独立文档版本号，preserveReading 重载须重拉 dual.json（不提前清空防闪烁）
                if (!reuse || r.view === "html") {
                    secondaryDualKey = null;
                }
                if (!reuse) {
                    setDual(undefined);
                    resetManifest();
                }
                if (
                    !reuse ||
                    !r.sentmap_url ||
                    sentmapUrl() !== r.sentmap_url
                ) {
                    setSentmap(null);
                    secondarySentmapKey = null;
                }
                setSeqpos(r.seqpos ?? EMPTY_SEQPOS);
                setSentmapUrl(r.sentmap_url ?? null);
                setAlignPending(!!r.align_pending);
                setInfo(nextInfo);
                setReaderGone(false);
                if (!preserveReading) {
                    if (r.documents.translated) {
                        taskStore.patch(id, {
                            last_read_at: Date.now() / 1000,
                        });
                        // 只读第一页就返回也要记入最近阅读。服务端合并字段，
                        // 只传版本以保留已有页码、缩放和滚动位置。
                        void api
                            .putPosition(
                                id,
                                {
                                    document_version:
                                        r.documents.translated.version,
                                },
                                { keepalive: true },
                            )
                            .catch(() => undefined);
                    }
                    const rd = effectiveReading;
                    const can = viewsOf(r, settingsStore.serverMode());
                    // 译完时正在看精读的，接着看
                    if (picked() !== "insight" || !can.includes("insight"))
                        setMode(openingView(rd?.mode, can));
                    if (rd) {
                        if (rd.sync !== undefined) setSyncing(rd.sync);
                        if (rd.zoom) setZoom(rd.zoom);
                        if (rd.active) setActivePref(rd.active);
                        if (typeof rd.swapped === "boolean")
                            setSwapped(rd.swapped);
                    }
                }
                if (!awaitSnap) {
                    loadedRevKey = rk ?? revKeyOf(task()) ?? "loaded";
                    inFlightEpoch = 0;
                    inFlightRevKey = null;
                }
            });

            if (!awaitSnap) return;
            const freshSnap = await snapPromise;
            if (!current()) return;
            const freshRk = revKeyOf(freshSnap);
            // 先落 loadedRevKey 与 inFlightRevKey，再写 taskStore/task：
            // 若 freshSnap 携带更新的终态 rev，按本次实际加载的 rk 标记，
            // 让响应式 effect 正常触发新一轮重载而非误盖成新 rev。
            if (freshSnap && !isTerminal(freshSnap.status)) {
                inFlightEpoch = 0;
                inFlightRevKey = null;
                taskStore.upsert(freshSnap);
                setTask((cur) =>
                    cur ? mergeRichTask(cur, freshSnap) : freshSnap,
                );
                taskStore.watch(id);
                return;
            }
            const claimedRk = inFlightEpoch === epoch ? inFlightRevKey : null;
            loadedRevKey =
                rk ?? claimedRk ?? freshRk ?? revKeyOf(task()) ?? "loaded";
            inFlightEpoch = 0;
            inFlightRevKey = null;
            if (freshSnap) {
                taskStore.upsert(freshSnap);
                setTask((cur) =>
                    cur ? mergeRichTask(cur, freshSnap) : freshSnap,
                );
            }
        } catch (e) {
            if (!alive || epoch !== loadEpoch) return;
            inFlightEpoch = 0;
            inFlightRevKey = null;
            if (!preserveReading) setSentmap(null);
            if (e instanceof ApiError && e.status === 404) {
                if (opts?.skipSnapshot) deferredSnapshot = false;
                const freshSnap = opts?.skipSnapshot
                    ? await api.snapshot(id).catch(() => null)
                    : await snapPromise;
                if (!alive || epoch !== loadEpoch) return;
                const s = freshSnap?.status ?? task()?.status;
                const isTerminalGone = !!s && isTerminal(s);
                if (isTerminalGone) {
                    loadedRevKey = rk ?? revKeyOf(freshSnap) ?? "gone";
                    setReaderGone(true);
                    // 没有论文可读，只剩文件可以下载，马上就要列出来
                    ensureManifest();
                }
                if (freshSnap) {
                    taskStore.upsert(freshSnap);
                    setTask((cur) =>
                        cur ? mergeRichTask(cur, freshSnap) : freshSnap,
                    );
                    if (!isTerminal(freshSnap.status)) {
                        taskStore.watch(id);
                    }
                }
                if (isTerminalGone || (s && !isTerminal(s))) return;
            } else if (opts?.snapPromise) {
                // 冷启动并行探测期间若任务尚未终态或 snapshot 自身失败，交由 boot() 接管
                const freshSnap = await snapPromise;
                if (!alive || epoch !== loadEpoch) return;
                if (!freshSnap || !isTerminal(freshSnap.status)) return;
            }
            setFatal(errText(e));
        }
    };

    const boot = async () => {
        const id = taskId();
        const cached = taskStore.task(id);
        if (cached && isTerminal(cached.status)) {
            setTask((cur) => (cur ? mergeRichTask(cur, cached) : cached));
            // 富快照已在内存则跳过 snapshot；/api/tasks 列表稀疏行延后至次级资源门控补拉
            deferredSnapshot = !taskStore.isRich(id);
            await loadReader({
                preserveReading: false,
                revKey: revKeyOf(cached),
                skipSnapshot: true,
            });
            return;
        }
        if (cached) {
            // 已知未终态任务不推测拉取 reader，避免触发 404 或提前刷入旧版 published_rev
            setTask((cur) => (cur ? mergeRichTask(cur, cached) : cached));
            taskStore.watch(id);
            const bootEpoch = loadEpoch;
            try {
                const snap = await api.snapshot(id);
                if (!alive || loadEpoch !== bootEpoch) return;
                taskStore.upsert(snap);
                setTask((cur) => (cur ? mergeRichTask(cur, snap) : snap));
                if (isTerminal(snap.status)) {
                    deferredSnapshot = false;
                    await loadReader({
                        preserveReading: false,
                        revKey: revKeyOf(snap),
                        skipSnapshot: true,
                    });
                }
            } catch (e) {
                if (!alive || loadEpoch !== bootEpoch) return;
                setFatal(errText(e));
            }
            return;
        }
        const snapPromise = api.snapshot(id);
        const readerEpoch = loadEpoch + 1;
        const readerTask = loadReader({
            preserveReading: false,
            revKey: null,
            snapPromise: snapPromise.catch(() => null),
        });
        try {
            const snap = await snapPromise;
            if (!alive) return;
            if (isTerminal(snap.status)) {
                const snapRev = revKeyOf(snap);
                // 在 upsert 触发响应式 effect 前认领仍在途的并行 loadReader 版本键，防同版本重发
                if (inFlightEpoch === readerEpoch && inFlightRevKey === null) {
                    inFlightRevKey = snapRev;
                }
                taskStore.upsert(snap);
                setTask((cur) => (cur ? mergeRichTask(cur, snap) : snap));
                await readerTask;
                return;
            }
            if (inFlightEpoch === readerEpoch) {
                loadEpoch++;
                inFlightEpoch = 0;
                inFlightRevKey = null;
                setInfo(null);
                setSeqpos(EMPTY_SEQPOS);
                setSentmapUrl(null);
                setAlignPending(false);
                setDual(undefined);
                setSentmap(null);
                resetManifest();
                setReaderGone(false);
            }
            taskStore.upsert(snap);
            setTask((cur) => (cur ? mergeRichTask(cur, snap) : snap));
            taskStore.watch(id);
        } catch (e) {
            if (
                !alive ||
                (loadEpoch !== readerEpoch && inFlightEpoch !== readerEpoch)
            ) {
                return;
            }
            if (inFlightEpoch === readerEpoch) {
                loadEpoch++;
                inFlightEpoch = 0;
                inFlightRevKey = null;
            }
            setFatal(errText(e));
        }
    };

    // ---------- 终态编排：分享 / 重试 / HTML 换链 ----------
    const share = createSharePack(taskId);
    // 整任务重试才废弃在途重译。另一段发布新版时会临时清空并整体替换 dual。
    let retryEpoch = 0;
    const retxPending = new Set<number>();
    const [retxTick, setRetxTick] = createSignal(0);
    const retry = createTaskRetry({
        taskId,
        onAccepted: (status) => {
            retryEpoch++;
            secondaryGen++;
            deferredSnapshot = false;
            secondaryDualKey = null;
            secondarySentmapKey = null;
            retxPending.clear();
            setRetxTick((n) => n + 1);
            loadEpoch++;
            loadedRevKey = null;
            inFlightEpoch = 0;
            inFlightRevKey = null;
            clearPendingPos();
            setPdfSettled(false);
            setWantSecondary(false);
            setInfo(null);
            setSeqpos(EMPTY_SEQPOS);
            setSentmapUrl(null);
            setAlignPending(false);
            setDual(undefined);
            setSentmap(null);
            resetManifest();
            setReaderGone(false);
            setNoticeShut(false);
            setTask((cur) =>
                cur
                    ? {
                          ...cur,
                          status,
                          stage: undefined,
                          message: "",
                          error: null,
                          progress: 0,
                          warnings: [],
                          usage: undefined,
                          artifacts: {},
                      }
                    : cur,
            );
            share.reset();
        },
    });

    const cancelCurrent = () => {
        void api.cancel(taskId()).catch((e) => toast.err(apiErrText(e)));
    };

    const reload = () => {
        setFatal("");
        secondaryGen++;
        deferredSnapshot = false;
        secondaryDualKey = null;
        secondarySentmapKey = null;
        setPdfSettled(false);
        setWantSecondary(false);
        loadedRevKey = null;
        inFlightEpoch = 0;
        inFlightRevKey = null;
        void boot();
    };

    // ---------- P0 #4 Store 托管单段重译（try/finally + 原子 patch + PDF 版本刷新） ----------
    const isRetxPending = (seq: number): boolean => {
        retxTick();
        return retxPending.has(seq);
    };

    const retranslateChunk = async (seq: number): Promise<void> => {
        if (retxPending.has(seq)) return;
        const id = taskId();
        const initialRow = dual()?.chunks?.find((c) => c.seq === seq);
        const dualUrl = info()?.dual_url;
        const dualVersion = dualUrl
            ? (new URL(dualUrl, document.baseURI).searchParams.get("version") ??
              undefined)
            : undefined;
        const epoch = retryEpoch;
        const current = () => alive && taskId() === id && retryEpoch === epoch;
        retxPending.add(seq);
        setRetxTick((n) => n + 1);
        try {
            const updated = await pollChunkRetranslate({
                taskId: id,
                seq,
                chunkId: initialRow?.chunk_id,
                dualVersion,
                prevZh: initialRow?.zh ?? "",
                prevStatus: initialRow?.status,
                pollMs: RETX_POLL_MS,
                maxPolls: RETX_MAX_POLLS,
                alive: current,
            });
            if (!current()) return;
            if (updated) {
                const currentId = dual()?.chunks?.find(
                    (c) => c.seq === seq,
                )?.chunk_id;
                if (currentId && currentId !== updated.chunk_id) return;
                // 版本化 HTML 也要换新 dual_url，为下一次提交提供已发布身份。
                if (dualVersion || view() === "pdf" || view() === "dom") {
                    void loadReader({ preserveReading: true });
                } else {
                    setDual((cur) => {
                        if (!cur?.chunks) return cur;
                        return {
                            ...cur,
                            chunks: cur.chunks.map((c) =>
                                c.seq === seq
                                    ? {
                                          ...c,
                                          zh: updated.zh,
                                          status: updated.status,
                                      }
                                    : c,
                            ),
                        };
                    });
                }
                toast.ok(t.live.retxDone);
            } else {
                toast.err(t.live.retxTimeout);
            }
        } catch (e) {
            if (current()) toast.err(apiErrText(e) || t.live.retxFail);
        } finally {
            if (retryEpoch === epoch) {
                retxPending.delete(seq);
                setRetxTick((n) => n + 1);
            }
        }
    };

    // ---------- 生命周期与 SSE/published_rev 同步 ----------
    onMount(() => {
        void boot();
    });
    onCleanup(() => taskStore.unwatch(taskId()));

    createEffect(() => {
        const id = taskId();
        const done = taskStore.live(id)?.done;
        const snap = taskStore.task(id);
        if (snap) setTask((cur) => mergeRichTask(cur, snap));
        const cur = snap ?? task();
        const rk = revKeyOf(cur);
        if (rk && rk !== loadedRevKey && rk !== inFlightRevKey) {
            if (
                loadedRevKey === null &&
                inFlightEpoch !== 0 &&
                inFlightEpoch === loadEpoch &&
                inFlightRevKey === null
            ) {
                // 认领 boot() 并行预发的 reader 请求，避免 /api/tasks 先返回时重复发第 2 次
                inFlightRevKey = rk;
            } else {
                void loadReader({
                    preserveReading: loadedRevKey !== null,
                    revKey: rk,
                    skipSnapshot: true,
                });
            }
        } else if (done && !info() && !inFlightRevKey && !readerGone()) {
            void loadReader({ preserveReading: false });
        }
    });

    // ---------- 派生 memos（单一事实源） ----------
    const pdfTitle = () => docTitles().original || docTitles().translated || "";
    const title = () =>
        task()?.title || pdfTitle() || task()?.arxiv_id || taskId();
    /** 这篇论文连同它的几个译本；论文库还没取到时只有正在读的这一个 */
    const entry = createMemo<Entry | undefined>(() => {
        const now = task();
        return now
            ? (readingEntry() ?? entryOf(now, paperOf(taskId())))
            : undefined;
    });
    /** 界面语言的题目：中文界面有译名就用译名 */
    const name = () =>
        (currentLang() === "zh" && entry()?.paper?.title_zh) || title();
    const view = (): ReaderViewState =>
        resolveReaderView(info(), dual(), readerGone());
    const live = () => taskStore.live(taskId());
    const activeTask = () => {
        const s = task();
        return !!s && !isTerminal(s.status);
    };
    /** 有译稿可读，不是只有下载，也不是还没取到 */
    const hasPaper = () =>
        !fatal() && !activeTask() && /^(pdf|html|dom)$/.test(view());

    // ---------- 视图 ----------
    /** 现在能看的几个视图，按工具栏里的先后；打不开、还没取到时为空 */
    const views = createMemo<Mode[]>(
        () => {
            const now = task();
            const found = info();
            const server = settingsStore.serverMode();
            if (fatal()) return [];
            if (now && activeTask()) return viewsBefore(now.kind, server);
            return found && hasPaper() ? viewsOf(found, server) : [];
        },
        [],
        { equals: (a, b) => a.join() === b.join() },
    );
    /** 正在看的视图。选中的那个这时没有内容，就换成有的 */
    const mode = createMemo<Mode>(() =>
        !views().length || views().includes(picked())
            ? picked()
            : openingView(undefined, views()),
    );

    /** 正在用的那一栏。只看一栏时就是它，否则是最后点过、滚过的那一栏 */
    const active = createMemo<DocId>(() => {
        const now = mode();
        return now === "original" || now === "translated" ? now : activePref();
    });

    // ---------- 次要的几样：第一页 PDF 画出来，或者有人要用了，再去取 ----------
    /** 眼前有一页 PDF 要画，先让它 */
    const pdfFirst = createMemo(
        () =>
            info()?.view === "pdf" &&
            docSides.some(
                (side) =>
                    paneVisible(side) && !!info()?.documents[side]?.version,
            ),
    );
    const shouldLoadSecondary = createMemo(
        () => !!info() && (!pdfFirst() || pdfSettled() || wantSecondary()),
    );

    createEffect(() => {
        const r = info();
        if (!r || !shouldLoadSecondary()) return;
        const id = taskId();
        const gen = secondaryGen;
        const ac = new AbortController();
        const isCurrent = () => alive && !ac.signal.aborted && taskId() === id;

        if (keptLoadedFor !== id) {
            keptLoadedFor = id;
            void keptRefs.load(id);
        }
        if (!settingsStore.loaded()) void settingsStore.refresh();

        let snapInFlight = false;
        if (deferredSnapshot) {
            deferredSnapshot = false;
            snapInFlight = true;
            void api
                .snapshot(id)
                .then((freshSnap) => {
                    snapInFlight = false;
                    if (!isCurrent()) return;
                    if (!isTerminal(freshSnap.status)) {
                        inFlightEpoch = 0;
                        inFlightRevKey = null;
                        taskStore.upsert(freshSnap);
                        setTask((cur) =>
                            cur ? mergeRichTask(cur, freshSnap) : freshSnap,
                        );
                        taskStore.watch(id);
                        return;
                    }
                    taskStore.upsert(freshSnap);
                    setTask((cur) =>
                        cur ? mergeRichTask(cur, freshSnap) : freshSnap,
                    );
                })
                .catch(() => {
                    snapInFlight = false;
                });
        }

        const sentKey = `${id}:${r.sentmap_url ?? (r.align_pending ? "align" : "")}`;
        let sentInFlight = false;
        if (r.align_pending && secondarySentmapKey !== sentKey) {
            secondarySentmapKey = sentKey;
            sentInFlight = true;
            void askAlign(id, ac.signal).then((al) => {
                if (!isCurrent()) return;
                batch(() => {
                    setAlignPending(false);
                    if (al?.seqpos) setSeqpos(al.seqpos);
                    if (al?.sentmap_url) setSentmapUrl(al.sentmap_url);
                });
                if (!al?.sentmap_url) {
                    sentInFlight = false;
                    return;
                }
                void fetchIndex<unknown>(al.sentmap_url, ac.signal).then(
                    (raw) => {
                        sentInFlight = false;
                        const sm = parseSentMap(raw);
                        if (isCurrent() && sm) setSentmap(sm);
                    },
                );
            });
        } else if (r.sentmap_url && secondarySentmapKey !== sentKey) {
            secondarySentmapKey = sentKey;
            sentInFlight = true;
            void fetchIndex<unknown>(r.sentmap_url, ac.signal).then((raw) => {
                sentInFlight = false;
                const sm = parseSentMap(raw);
                if (isCurrent() && sm) setSentmap(sm);
            });
        }

        const dualUrl = r.dual_url ?? api.fileUrl(id, "dual.json");
        const dualKey = `${id}:${dualUrl}:${r.documents.original?.version ?? ""}:${r.documents.translated?.version ?? ""}`;
        let dualInFlight = false;
        if (secondaryDualKey !== dualKey) {
            secondaryDualKey = dualKey;
            dualInFlight = true;
            void fetchIndex<DualJson>(dualUrl, ac.signal).then((dj) => {
                dualInFlight = false;
                if (!isCurrent()) return;
                // html 直接由 chunks 渲染。PDF/DOM 另有独立文件，版本须与双侧页面匹配。
                const mismatch =
                    r.view !== "html" &&
                    dj?.documents &&
                    docSides.some(
                        (side) =>
                            dj.documents[side]?.version !==
                            r.documents[side]?.version,
                    );
                setDual((cur) => (dj && !mismatch ? dj : (cur ?? null)));
            });
        }

        onCleanup(() => {
            ac.abort();
            if (gen === secondaryGen) {
                if (dualInFlight && secondaryDualKey === dualKey) {
                    secondaryDualKey = null;
                }
                if (sentInFlight && secondarySentmapKey === sentKey) {
                    secondarySentmapKey = null;
                }
                if (snapInFlight) {
                    deferredSnapshot = true;
                }
            }
        });
    });

    const seqposMap = () => seqpos();
    const seqIndexEn = createMemo<SeqIndex>(() =>
        buildSeqIndex(seqposMap(), "en"),
    );
    const seqIndexZh = createMemo<SeqIndex>(() =>
        buildSeqIndex(seqposMap(), "zh"),
    );
    const sentmapIndex = createMemo<SentMapIndex | null>(() => {
        const m = sentmap();
        return m ? buildSentMapIndex(m) : null;
    });

    const dualByKey = createMemo(() => {
        const m = new Map<string, DualChunk>();
        for (const c of dual()?.chunks ?? []) {
            m.set(String(c.seq), c);
            if (c.chunk_id) m.set(c.chunk_id, c);
        }
        return m;
    });

    const pageCounts = createMemo(
        () => {
            const i = info();
            if (!i) return { original: 1, translated: 1 };
            if (i.view === "html") {
                const d = dual();
                const n = Math.max(d?.chunks?.length ?? 1, 1);
                return { original: n, translated: n };
            }
            return {
                original: i.documents.original?.pages ?? 1,
                translated: i.documents.translated?.pages ?? 1,
            };
        },
        undefined,
        {
            equals: (a, b) =>
                a.original === b.original && a.translated === b.translated,
        },
    );

    const mapper = createMemo(() => {
        const al = info()?.alignment;
        const sp = seqPairs(seqposMap());
        if (!sp.length) return createPositionMapper(al, pageCounts());
        const merged: Alignment = {
            kind: al?.kind === "pages" || !al ? "landmarks" : al.kind,
            heights: al?.heights,
            regions: al?.regions,
            pairs: [...(al?.pairs ?? []), ...sp],
        };
        return createPositionMapper(merged, pageCounts());
    });

    // 看 PDF 时，等 PDF 出来了再取重排稿，不和它抢
    const reflow = createReflow({
        taskId,
        version: () => info()?.dual_url ?? "",
        wanted: () =>
            !!info()?.reflow &&
            (mode() === "reading" || Object.keys(handles()).length > 0),
        watched: () => mode() === "reading",
    });

    const highlights = createMemo(() => openHighlights(taskId()));
    const citeIndex = createMemo(() => buildCiteIndex(dual()));

    const downloads = createMemo<TaskDownload[]>(() => {
        // 清单还没取到，或者是空的，就看任务自己带着哪些文件
        const listed = Object.entries(manifest()?.artifacts ?? {});
        const arts: Record<string, string> = listed.length
            ? Object.fromEntries(listed.map(([kind, { url }]) => [kind, url]))
            : (live()?.done?.artifacts ?? task()?.artifacts ?? {});
        const items: TaskDownload[] = downloadItems(arts);
        if (citeIndex().size > 0 || keptRefs.count() > 0) {
            items.push({
                kind: "refs.bib",
                label: t.files["refs.bib"],
                url: api.refsBibUrl(taskId(), { download: true }),
            });
        }
        return items;
    });

    const resultStatus = () => {
        const s = task()?.status;
        return s && isTerminal(s) && s !== "done" ? s : null;
    };

    /** 没有配好密钥，译文是拿占位的字充数的 */
    const mocked = () =>
        (task()?.warnings ?? []).some((w) => w.includes("mock_translator"));

    const resultStats = () =>
        mergeResultStats(live()?.done?.stats, task()?.counters, task()?.usage);

    const canShare = () => {
        const s = task();
        return (
            !!s &&
            (s.status === "done" || s.status === "partial") &&
            s.kind !== "share" &&
            s.kind !== "arxiv_html" &&
            !!s.arxiv_id
        );
    };

    const canRetranslate = () => {
        const st = task()?.status;
        return st === "done" || st === "partial";
    };

    const docUrl = (side: DocId) => {
        const i = info();
        const doc = i?.documents[side];
        if (!i || !doc) return "";
        const kind: FileKind =
            i.view === "dom"
                ? side === "original"
                    ? "en.html"
                    : "zh.html"
                : side === "original"
                  ? "en.pdf"
                  : "zh.pdf";
        return doc.url || api.fileUrl(taskId(), kind, { version: doc.version });
    };

    const isPdf = () => view() !== "html" && view() !== "dom";

    /** 有 arXiv 编号的公开论文；没有的是用户自己的文件，它引用了什么不外传 */
    const published = () => {
        const now = task();
        // 刚换到另一篇时这里还是上一篇的
        return now?.task_id === taskId() && !!now.arxiv_id;
    };
    const cites = createCiteMeta({
        taskId,
        published,
        entries: () => citeIndex().entries(),
    });

    // ---------- document.title（进度可见 + 后台完成闪烁） ----------
    const baseTitle = document.title;
    let flashTimer = 0;
    const stopFlash = () => {
        if (flashTimer) {
            window.clearInterval(flashTimer);
            flashTimer = 0;
        }
    };
    const computeTitle = () => {
        const s = task();
        if (!s) return baseTitle;
        return activeTask() ? `${Math.round(s.progress)}% · ${name()}` : name();
    };
    createEffect(() => {
        if (flashTimer) return;
        document.title = computeTitle();
    });

    let wasActive = false;
    const startFlash = () => {
        if (flashTimer) return;
        let on = false;
        flashTimer = window.setInterval(() => {
            on = !on;
            document.title = on ? bracketTag(t.status.done, name()) : name();
        }, 1000);
    };
    createEffect(() => {
        if (activeTask()) {
            wasActive = true;
            return;
        }
        if (
            wasActive &&
            task() &&
            isTerminal(task()!.status) &&
            document.hidden
        ) {
            startFlash();
        }
        wasActive = false;
    });

    onMount(() => {
        const onVis = () => {
            if (document.hidden) return;
            stopFlash();
            document.title = computeTitle();
        };
        document.addEventListener("visibilitychange", onVis);
        onCleanup(() =>
            document.removeEventListener("visibilitychange", onVis),
        );
    });
    onCleanup(() => {
        stopFlash();
        document.title = baseTitle;
    });

    return {
        taskId,
        task,
        info,
        dual,
        manifest,
        ensureManifest,
        views,
        mode,
        setMode,
        syncing,
        setSyncing,
        zoom,
        setZoom,
        active,
        setActive: setActivePref,
        swapped,
        setSwapped,
        fatal,
        noticeShut,
        setNoticeShut,
        readerGone,
        pdfSettled,
        setPdfSettled,
        wantSecondary,
        setWantSecondary,
        shouldLoadSecondary,
        docTitles,
        setDocTitles,
        handles,
        setHandles,
        reading,
        setReading,
        reflow,
        highlights,
        restoredSides,
        setPendingPos,
        takePendingPos,
        setUsageIndex,
        usageIndexOf,
        sideOfHit,
        bodyOf,
        paneVisible,
        loadReader,
        reload,
        cancelCurrent,
        share,
        retry,
        retxPending,
        isRetxPending,
        retranslateChunk,
        entry,
        title,
        name,
        view,
        hasPaper,
        live,
        activeTask,
        seqposMap,
        sentmapUrl,
        alignPending,
        seqIndexEn,
        seqIndexZh,
        sentmap,
        sentmapIndex,
        dualByKey,
        pageCounts,
        mapper,
        citeIndex,
        citeMeta: cites.of,
        citeLookUp: cites.lookUp,
        published,
        downloads,
        resultStatus,
        mocked,
        resultStats,
        canShare,
        canRetranslate,
        docUrl,
        isPdf,
    };
}

export type ReaderStore = ReturnType<typeof createReaderStore>;
