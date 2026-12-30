// 在排好的文章里查找。对查找条来说它和 PDF 的查找控制器是一样的：收 `find` 与 `findbarclose`，
// 报 `updatefindmatchescount` 与 `updatefindcontrolstate`。

import type { DocId } from "../logic/alignment";
import { matcherOf, type FindRules, type Span } from "../logic/findText";
import { FIND_STATE } from "../logic/paneUtils";
import type { Sight } from "../logic/sight";
import type { EventBusLike } from "../panes/FindBar";
import { foldedIn, topOf } from "./bring";
import { createHitMarks } from "./hitMarks";
import { readPage, type PageText } from "./pageText";

type Handler = Parameters<EventBusLike["on"]>[1];

interface Query extends FindRules {
    /** 没有是重新查，`again` 是下一处，`highlightallchange` 只重画 */
    type?: string;
    query?: string;
    highlightAll?: boolean;
    findPrevious?: boolean;
}

/** 命中再多也只画离眼前最近的这些，往下滚时跟着换 */
const PAINTED = 1200;
/** 正文一直在变时，隔这么久才重查一次 */
const SETTLE = 120;
/** 自己画上去的色块不算正文变了 */
const LAYERS = ".ty-picked, .read-hits";

export interface FindPlace {
    /** 题头和正文，按阅读的先后 */
    root(): HTMLElement;
    sight(): Sight;
    /** 带到眼前。边打字边查时不滑动，跟得上手 */
    reveal(range: Range, smooth: boolean): void;
    /** 眼前的语言里一处也没有时，另一种语言里有它的译块；两种语言都看得见就不用问 */
    elsewhere(
        query: string,
        rules: FindRules,
    ): { side: DocId; seqs: readonly number[] } | undefined;
}

export interface Finder extends EventBusLike {
    /** 滚动过 */
    look(): void;
    /** 换了语言：哪些字看得见变了 */
    changed(): void;
    /** 选中的文字，写成查得到的样子；没有选中正文时是空的 */
    picked(): string;
    dispose(): void;
}

const same = (a: Query, b: Query): boolean =>
    a.query === b.query &&
    !a.caseSensitive === !b.caseSensitive &&
    !a.entireWord === !b.entireWord &&
    !a.matchDiacritics === !b.matchDiacritics;

export function createFinder(place: FindPlace): Finder {
    const handlers = new Map<string, Set<Handler>>();
    const marks = createHitMarks(place.root);
    let page: PageText | undefined;
    let last: Query | undefined;
    /** 按阅读的先后 */
    let hits: readonly Span[] = [];
    /** 停在第几处 */
    let at = -1;
    /** 已经带到眼前；正文重排之后换了一处，还没去 */
    let arrived = false;
    /** 眼前的语言里没有，`hits` 是与另一种语言里的命中对应的整段 */
    let elsewhere: DocId | undefined;
    let now: Range | undefined;
    /** 从第几处开始画 */
    let painted = 0;

    // ---------- 读正文 ----------

    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = () => {
        page = undefined;
        if (last) timer ??= setTimeout(refresh, SETTLE);
    };
    const ours = ({ type, target, addedNodes, removedNodes }: MutationRecord) =>
        type === "childList" &&
        ((target as Element).closest(LAYERS) !== null ||
            [...addedNodes, ...removedNodes].every(
                (node) => node instanceof Element && node.matches(LAYERS),
            ));
    // 还在一段一段排、译文换了版、展开作者名单、补写原文，都从这里知道
    const watcher = new MutationObserver((records) => {
        if (!records.every(ours)) changed();
    });
    const text = (): PageText => {
        if (page) return page;
        const root = place.root();
        watcher.observe(root, {
            childList: true,
            characterData: true,
            subtree: true,
        });
        page = readPage(root);
        return page;
    };

    // ---------- 命中的地方 ----------

    /** 收着的按那一块露在外面的标题算 */
    const heightOf = (span: Span): number => {
        const range = text().range(span);
        return foldedIn(range)?.getBoundingClientRect().top ?? topOf(range);
    };
    /** 眼前和往下的第一处；后面没有时等于总数 */
    const nearest = (): number => {
        const { top } = place.sight();
        let low = 0;
        let high = hits.length;
        while (low < high) {
            const middle = (low + high) >>> 1;
            if (heightOf(hits[middle]) < top) low = middle + 1;
            else high = middle;
        }
        return low;
    };
    /** 不滚动时画哪里：停着的那一处可能早就滚开了，要看眼前 */
    const inView = () => (hits.length > PAINTED ? nearest() : at);
    const search = (query: Query) => {
        const words = query.query ?? "";
        const match = matcherOf(words, query);
        elsewhere = undefined;
        hits = match?.(text().folded(query)) ?? [];
        if (!match || hits.length) return;
        const other = place.elsewhere(words, query);
        if (!other) return;
        const { passages } = text();
        hits = other.seqs
            .flatMap((seq) => passages.get(seq) ?? [])
            .sort((a, b) => a.from - b.from);
        if (hits.length) elsewhere = other.side;
    };

    const stopped = () => (at < 0 ? undefined : text().range(hits[at]));
    /** 命中太多、只画得下一部分时，画 `around` 前后的那些 */
    const paint = (around: number) => {
        const spare = Math.max(hits.length - PAINTED, 0);
        painted = Math.min(Math.max(around - PAINTED / 2, 0), spare);
        const { range } = text();
        now = stopped();
        if (!hits.length) return marks.clear();
        const near =
            last?.highlightAll === false
                ? []
                : hits.slice(painted, painted + PAINTED);
        marks.paint(near.map(range), now);
    };
    const tell = (state: number) => {
        const matchesCount = { current: at + 1, total: hits.length };
        const emit = (event: string, detail: object) =>
            handlers.get(event)?.forEach((handler) => handler(detail));
        emit("updatefindmatchescount", { matchesCount });
        emit("updatefindcontrolstate", { state, matchesCount, elsewhere });
    };
    const outcome = () =>
        last?.query?.trim() && !hits.length
            ? FIND_STATE.notFound
            : FIND_STATE.found;

    /** 正文变过之后重查。停着的那一处还在就不动，不在了就换成眼前的一处，不滚动 */
    function refresh() {
        clearTimeout(timer);
        timer = undefined;
        if (!last) return;
        const [node, offset] = [now?.startContainer, now?.startOffset ?? 0];
        page = undefined;
        search(last);
        const from = node && text().offsetOf(node, offset);
        const kept =
            from === undefined
                ? -1
                : hits.findIndex((hit) => hit.from === from);
        if (kept < 0) arrived = false;
        at = kept < 0 ? Math.min(nearest(), hits.length - 1) : kept;
        paint(inView());
        tell(outcome());
    }

    /** 重新查。还停在上一处眼前时从那里接着，不然从读到的地方开始 */
    const start = (query: Query) => {
        const { top, bottom } = place.sight();
        const old = at < 0 ? undefined : hits[at];
        const height = old ? heightOf(old) : top - 1;
        const from = height >= top && height <= bottom ? old?.from : undefined;
        search(query);
        const past =
            from === undefined
                ? nearest()
                : hits.filter((hit) => hit.from < from).length;
        const next = query.findPrevious ? past - 1 : past;
        at = hits.length ? (next + hits.length) % hits.length : -1;
        return at === next;
    };
    /** 前一处、后一处，到头了从另一头接着 */
    const step = (back: boolean) => {
        if (!arrived || !hits.length) return true;
        const next = at + (back ? -1 : 1);
        at = (next + hits.length) % hits.length;
        return at === next;
    };
    const find = (query: Query) => {
        if (timer) refresh();
        const known = !!last && same(last, query);
        if (known && query.type === "highlightallchange") {
            last = query;
            return paint(inView());
        }
        const stepping = known && query.type === "again";
        const straight = stepping ? step(!!query.findPrevious) : start(query);
        last = query;
        now = stopped();
        const state = outcome();
        const wrapped = hits.length > 0 && !straight;
        tell(wrapped ? FIND_STATE.wrapped : state);
        arrived = !!now;
        if (now) place.reveal(now, stepping);
        // 展开了收着的、横着滑过了宽表，之后的位置才作数
        paint(at);
    };

    const clear = () => {
        clearTimeout(timer);
        timer = undefined;
        watcher.disconnect();
        page = last = now = elsewhere = undefined;
        hits = [];
        at = -1;
        arrived = false;
        marks.clear();
    };

    return {
        on(event, handler) {
            const set = handlers.get(event) ?? new Set();
            handlers.set(event, set.add(handler));
        },
        off(event, handler) {
            handlers.get(event)?.delete(handler);
        },
        dispatch(event, detail) {
            if (event === "find") find(detail as Query);
            else if (event === "findbarclose") clear();
        },
        look() {
            // 正文刚变过，旧的位置对不上，等重查
            if (timer || hits.length <= PAINTED) return;
            const here = nearest();
            const end = painted + PAINTED;
            const margin = PAINTED / 4;
            if (
                (painted > 0 && here < painted + margin) ||
                (end < hits.length && here > end - margin)
            )
                paint(here);
        },
        changed,
        picked() {
            const selection = document.getSelection();
            if (!selection?.rangeCount || selection.isCollapsed) return "";
            const range = selection.getRangeAt(0);
            return range.intersectsNode(place.root())
                ? text().written(range)
                : "";
        },
        dispose() {
            clear();
            handlers.clear();
        },
    };
}
