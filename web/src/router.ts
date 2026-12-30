// router —— 全站单一事实源 hash 路由状态与导航动作（零 App.tsx / solid-js/web 依赖，
// 纯 Node 测试环境导入安全）。对外提供 route/navSeq/immersive/lastNonReaderHref
// 信号与 parseHash/readerTaskIdOfHash/hrefOf/readerHrefWithFrom/navigate/goBack 动作。

import { batch, createSignal } from "solid-js";

export type Route =
    | { page: "home"; arxivId?: string }
    | { page: "tasks"; query?: string; group?: string }
    | { page: "discover"; date?: string; story?: string }
    | { page: "atlas"; focus?: string }
    | { page: "ask"; thread?: string; question?: string; scope?: string[] }
    | { page: "charts" }
    | {
          page: "reader";
          taskId: string;
          seq?: number;
          originalPage?: number;
          from?: string;
      }
    // item 是要指给人看的那一项，由 settingRoute 给出
    | { page: "settings"; section?: string; item?: string };

const READER_HASH_RE = /^#\/reader\/([A-Za-z0-9_-]+)(?:[/?#]|$)/;

/** 从 hash 精确解析当前正在浏览的 reader taskId，避免前缀误判 */
export function readerTaskIdOfHash(hash: string): string | null {
    const m = READER_HASH_RE.exec(hash);
    return m ? m[1] : null;
}

/** 解析 hash 为结构化路由（保留 %2F 解码、精确路由段边界与 ?seq=&from=） */
export function parseHash(hash: string): Route {
    const m = READER_HASH_RE.exec(hash);
    if (m) {
        const fi = hash.indexOf("#", 1);
        const base = fi >= 0 ? hash.slice(0, fi) : hash;
        const qi = base.indexOf("?");
        const sp = qi >= 0 ? new URLSearchParams(base.slice(qi + 1)) : null;
        const seqRaw = sp?.get("seq");
        const seqNum =
            seqRaw && /^\d+$/.test(seqRaw) ? Number(seqRaw) : undefined;
        const seq =
            seqNum !== undefined && Number.isSafeInteger(seqNum)
                ? seqNum
                : undefined;
        const fromRaw = sp?.get("from");
        const from =
            fromRaw && /^[A-Za-z0-9_-]+$/.test(fromRaw) ? fromRaw : undefined;
        const pageRaw = sp?.get("originalPage");
        const pageNum =
            pageRaw && /^[1-9]\d*$/.test(pageRaw) ? Number(pageRaw) : NaN;
        const out: Route = { page: "reader", taskId: m[1] };
        if (seq !== undefined) out.seq = seq;
        if (Number.isSafeInteger(pageNum)) out.originalPage = pageNum;
        if (from !== undefined) out.from = from;
        return out;
    }
    // #/arxiv/{id} 深链：允许 % 供编码旧式 id（如 math%2F0601234）
    const a = hash.match(/^#\/arxiv\/([A-Za-z0-9][A-Za-z0-9._/%-]*)/);
    if (a) {
        try {
            return { page: "home", arxivId: decodeURIComponent(a[1]) };
        } catch {
            return { page: "home", arxivId: a[1] };
        }
    }
    if (/^#\/tasks(?:[/?#]|$)/.test(hash)) {
        const sp = new URLSearchParams(hash.split("?", 2)[1]);
        const out: Route = { page: "tasks" };
        const query = sp.get("q");
        const group = sp.get("group");
        if (query) out.query = query;
        if (group) out.group = group;
        return out;
    }
    const [path, qs] = hash.split("?", 2);
    const query = new URLSearchParams(qs);
    if (/^#\/discover(?:[/?#]|$)/.test(hash)) {
        const out: Route = { page: "discover" };
        const date = query.get("date");
        const story = query.get("story");
        if (date && /^\d{4}-\d\d-\d\d$/.test(date)) out.date = date;
        if (story) out.story = story;
        return out;
    }
    if (/^#\/charts(?:[/?#]|$)/.test(hash)) return { page: "charts" };
    if (/^#\/atlas(?:[/?#]|$)/.test(hash)) {
        const focus = query.get("focus");
        return focus ? { page: "atlas", focus } : { page: "atlas" };
    }
    if (/^#\/ask(?:[/?#]|$)/.test(hash)) {
        const out: Route = { page: "ask" };
        const thread = /^#\/ask\/([A-Za-z0-9_-]+)$/.exec(path);
        const question = query.get("q");
        const scope = query.getAll("paper");
        if (thread) out.thread = thread[1];
        if (question) out.question = question;
        if (scope.length) out.scope = scope;
        return out;
    }
    if (/^#\/settings(?:[/?#]|$)/.test(hash)) {
        const where = /^#\/settings\/([a-z]+)(?:\/([a-zA-Z]+))?$/.exec(path);
        const out: Route = { page: "settings" };
        if (where) out.section = where[1];
        if (where?.[2]) out.item = where[2];
        return out;
    }
    return { page: "home" };
}

/** 将结构化路由序列化为 hash URL */
export function hrefOf(to: Route): string {
    switch (to.page) {
        case "tasks": {
            const sp = new URLSearchParams();
            if (to.group) sp.set("group", to.group);
            if (to.query) sp.set("q", to.query);
            return sp.size ? `#/tasks?${sp}` : "#/tasks";
        }
        case "discover": {
            const sp = new URLSearchParams();
            if (to.date) sp.set("date", to.date);
            if (to.story) sp.set("story", to.story);
            return sp.size ? `#/discover?${sp}` : "#/discover";
        }
        case "charts":
            return "#/charts";
        case "atlas":
            return to.focus
                ? "#/atlas?" + new URLSearchParams({ focus: to.focus })
                : "#/atlas";
        case "ask": {
            const sp = new URLSearchParams();
            if (to.question) sp.set("q", to.question);
            for (const key of to.scope ?? []) sp.append("paper", key);
            const base = to.thread ? `#/ask/${to.thread}` : "#/ask";
            return sp.size ? `${base}?${sp}` : base;
        }
        case "settings":
            return ["#/settings", to.section, to.section && to.item]
                .filter(Boolean)
                .join("/");
        case "reader": {
            const sp = new URLSearchParams();
            if (to.seq !== undefined) sp.set("seq", String(to.seq));
            const n = to.originalPage ?? 0;
            if (n > 0 && Number.isSafeInteger(n))
                sp.set("originalPage", String(n));
            if (to.from) sp.set("from", to.from);
            const qs = sp.toString();
            return `#/reader/${to.taskId}${qs ? `?${qs}` : ""}`;
        }
        case "home":
            return to.arxivId
                ? `#/arxiv/${encodeURIComponent(to.arxivId)}`
                : "#/";
    }
}

const currentHash = () =>
    typeof window !== "undefined" ? window.location.hash : "";

interface TexlateHistoryState {
    texlateIdx?: number;
    texlateFrom?: string;
}

function readHistoryState(): TexlateHistoryState {
    if (typeof window === "undefined") return {};
    const st = window.history?.state;
    return st && typeof st === "object" ? (st as TexlateHistoryState) : {};
}

/** 读取当前历史条目的站内单调序号（直开深链或缺失时返回 0） */
export function currentHistoryIdx(): number {
    const idx = readHistoryState().texlateIdx;
    return typeof idx === "number" && Number.isFinite(idx) && idx >= 0
        ? idx
        : 0;
}

/** 读取当前历史条目记录的上游阅读器任务 ID（供 returnToSrc 精确回退） */
export function currentHistoryFrom(): string | undefined {
    const from = readHistoryState().texlateFrom;
    return typeof from === "string" && from ? from : undefined;
}

function stampInitialHistoryState(): void {
    if (
        typeof window === "undefined" ||
        typeof window.history?.replaceState !== "function"
    ) {
        return;
    }
    const prev = readHistoryState();
    if (
        typeof prev.texlateIdx === "number" &&
        Number.isFinite(prev.texlateIdx)
    ) {
        return;
    }
    window.history.replaceState(
        { ...prev, texlateIdx: 0 },
        "",
        window.location.href,
    );
}

stampInitialHistoryState();

let lastHash = currentHash();
const initRoute = parseHash(lastHash);
const [route, setRoute] = createSignal<Route>(initRoute);
/** 单调导航序号：每次 navigate()（含同 hash）及外部 hashchange/popstate 均自增 */
const [navSeq, setNavSeq] = createSignal(0);
/** 沉浸态：仅阅读器 Toolbar 挂载期间为 true，侧栏改用阅读时的收起状态 */
const [immersive, setImmersive] = createSignal(false);
/** 最近一次非阅读器路由 hash（纯内存，供直开深链时 goBack 回退离开阅读器） */
const [lastNonReaderHref, setLastNonReaderHref] = createSignal<string>(
    initRoute.page === "reader" ||
        (initRoute.page === "home" && !initRoute.arxivId)
        ? "#/"
        : lastHash || "#/",
);

function applyRoute(next: Route, href: string): void {
    batch(() => {
        setRoute(next);
        if (next.page !== "reader") {
            setLastNonReaderHref(
                next.page === "home" && !next.arxivId ? "#/" : href || "#/",
            );
        }
        setNavSeq((n) => n + 1);
    });
}

function syncFromLocation(): void {
    const h = currentHash();
    if (h === lastHash) return;
    lastHash = h;
    applyRoute(parseHash(h), h);
}

/** 若当前停留在另一篇阅读页，则附带 ?from=<curTaskId> 回程票 */
export function readerHrefWithFrom(taskId: string): string {
    const cur = route();
    if (cur.page === "reader" && cur.taskId !== taskId) {
        return hrefOf({ page: "reader", taskId, from: cur.taskId });
    }
    return hrefOf({ page: "reader", taskId });
}

/** 统一导航入口：维护 history.state.texlateIdx，归一重复路由，同步更新 route 与 navSeq */
export function navigate(
    to: Route | string,
    opts?: { replace?: boolean },
): void {
    const href = typeof to === "string" ? to : hrefOf(to);
    const nextRoute = parseHash(href);
    const curRoute = route();
    const sameRoute = hrefOf(nextRoute) === hrefOf(curRoute);
    if (typeof window !== "undefined") {
        const prev = readHistoryState();
        const idx = currentHistoryIdx();
        if (opts?.replace) {
            if (typeof window.history?.replaceState === "function") {
                if (!sameRoute || window.location.hash !== href) {
                    const nextState: TexlateHistoryState = {
                        texlateIdx: idx,
                    };
                    if (
                        nextRoute.page === "reader" &&
                        nextRoute.from &&
                        nextRoute.from === prev.texlateFrom
                    ) {
                        nextState.texlateFrom = prev.texlateFrom;
                    }
                    window.history.replaceState(nextState, "", href);
                }
            } else if (!sameRoute && window.location.hash !== href) {
                window.location.hash = href;
            }
        } else if (!sameRoute) {
            if (typeof window.history?.pushState === "function") {
                const nextState: TexlateHistoryState = {
                    texlateIdx: idx + 1,
                };
                if (curRoute.page === "reader") {
                    nextState.texlateFrom = curRoute.taskId;
                }
                window.history.pushState(nextState, "", href);
            } else if (window.location.hash !== href) {
                window.location.hash = href;
            }
        }
        lastHash = currentHash();
    }
    applyRoute(nextRoute, href);
}

/** 离开阅读器工作区：站内跳入时走浏览器后退，深链直开时替换为最近非阅读器页面 */
export function goBack(): void {
    if (typeof window !== "undefined" && currentHistoryIdx() > 0) {
        window.history.back();
        return;
    }
    navigate(lastNonReaderHref(), { replace: true });
}

/** 测试夹具重置：重读 window.location.hash，复位历史序号、回退目标与沉浸态 */
export function resetRouterForTest(): void {
    if (
        typeof window !== "undefined" &&
        typeof window.history?.replaceState === "function"
    ) {
        window.history.replaceState(
            { texlateIdx: 0 },
            "",
            window.location.href,
        );
    }
    const h = currentHash();
    lastHash = h;
    batch(() => {
        setRoute(parseHash(h));
        setLastNonReaderHref("#/");
        setImmersive(false);
    });
}

if (typeof window !== "undefined") {
    window.addEventListener("hashchange", syncFromLocation);
    window.addEventListener("popstate", syncFromLocation);
}

export { route, navSeq, immersive, setImmersive, lastNonReaderHref };
