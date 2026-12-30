// 论文库的共享状态：分组，以及每篇论文的译名、索引、归属与阅读位置。全站只有一份，
// 侧栏、论文库和星图读的都是它。屏幕上永远是「服务端最近说的」加上「还没写完的」，
// 所以改动立刻上屏，没写成、连着改几次、读到一半又改，都不会错位。

import {
    batch,
    createEffect,
    createMemo,
    createRoot,
    on,
    onMount,
} from "solid-js";
import { createStore, reconcile, unwrap } from "solid-js/store";
import {
    api,
    type LibraryAction,
    type LibraryChange,
    type LibraryGroup,
    type LibraryPaper,
    type LibraryResponse,
} from "../api/client";
import { createLine } from "../stores/line";
import { taskStore } from "../stores/tasks";
import { entriesOf, stateOf } from "./entries";
import { inLibrary } from "./trash";

/** 八种主题色相，与后端一致；新分组依次取用得最少的一种 */
export const HUES = [255, 45, 165, 85, 350, 145, 295, 25] as const;

/** 地址与计数里代表「未分组」和「待确认」的写法 */
export const UNFILED = "none";
export const REVIEW = "review";

interface Shelf {
    groups: LibraryGroup[];
    /** 键为任务 ID；在最近删除里的也留着，放回时不必等 */
    papers: Record<string, LibraryPaper>;
    /** 至少读到过一次；在那之前不知道论文原来归在哪里 */
    loaded: boolean;
    /** 还没整理完的篇数，它们暂时没有译名、摘要和阅读位置 */
    pending: number;
    /** 最近一次没有读到，过一会儿会自己再读 */
    failed: boolean;
}

const EMPTY: Shelf = {
    groups: [],
    papers: {},
    loaded: false,
    pending: 0,
    failed: false,
};
const [shelf, setShelf] = createStore<Shelf>(structuredClone(EMPTY));
export { shelf };

export const paperOf = (taskId: string): LibraryPaper | undefined =>
    shelf.papers[taskId];
export const groupOf = (id: string | null | undefined) =>
    id ? shelf.groups.find((group) => group.id === id) : undefined;
export const hueOf = (id: string | null | undefined): number | undefined =>
    groupOf(id)?.hue;

/** 论文库里的每一篇 */
export const entries = createRoot(() =>
    createMemo(() => entriesOf(inLibrary(), paperOf)),
);
/** 每一篇是在译、没读还是读完了。一处算好，筛选、计数与说明都来这里取 */
export const states = createRoot(() =>
    createMemo(
        () => new Map(entries().map((entry) => [entry.id, stateOf(entry)])),
    ),
);
/** 每个分组、未分组和待确认各有几篇 */
export const counts = createRoot(() =>
    createMemo(() => {
        const at = new Map<string, number>();
        const add = (key: string) => at.set(key, (at.get(key) ?? 0) + 1);
        for (const { paper } of entries()) {
            add(paper?.group_id ?? UNFILED);
            if (paper?.suggestion) add(REVIEW);
        }
        return at;
    }),
);

// ---------------------------------------------------------------- 服务端的样子与屏幕上的样子

/** 论文里随归类和阅读变化的几项 */
const STANDING = [
    "group_id",
    "decided",
    "suggestion",
    "reading",
    "place",
    "marked",
] as const;
export type Standing = Pick<LibraryPaper, (typeof STANDING)[number]>;

export interface Layout {
    groups: LibraryGroup[];
    papers: Record<string, Standing>;
}
/** 屏幕上怎么变。换掉整项，不改动其中的对象 */
export type Change = (draft: Layout) => void;

/** 改几篇的归类或已读 */
export function assign(
    { papers }: Layout,
    ids: Iterable<string>,
    next: Partial<Standing>,
): void {
    for (const id of ids)
        if (papers[id]) papers[id] = { ...papers[id], ...next };
}

export const standingOf = (paper: LibraryPaper): Standing => ({
    group_id: paper.group_id,
    decided: paper.decided,
    suggestion: paper.suggestion,
    reading: paper.reading,
    place: paper.place,
    marked: paper.marked,
});

/** 服务端最近说的 */
let stored: Layout = { groups: [], papers: {} };
/** 已经上屏、还没写完的，按先后。同一个改法可能用上几次，所以各包一层 */
const ahead = new Set<{ change: Change }>();
/** 上一次画上屏的。改动总是换掉整项，还是同一个对象就没有变 */
let drawn: Layout["papers"] = {};

const alike = (a: unknown, b: unknown): boolean =>
    a === b || (!!a && !!b && JSON.stringify(a) === JSON.stringify(b));

function draw(): void {
    const next: Layout = {
        groups: [...stored.groups],
        papers: { ...stored.papers },
    };
    for (const { change } of ahead) change(next);
    const now = unwrap(shelf.papers);
    batch(() => {
        setShelf(
            "groups",
            reconcile(structuredClone(next.groups), { key: "id" }),
        );
        for (const id in next.papers) {
            const paper = next.papers[id];
            if (paper === drawn[id]) continue;
            const differs = STANDING.filter(
                (name) => !alike(now[id][name], paper[name]),
            ).map((name) => [name, paper[name]]);
            if (differs.length)
                setShelf(
                    "papers",
                    id,
                    Object.fromEntries(differs) as Partial<Standing>,
                );
        }
    });
    drawn = next.papers;
}

// ---------------------------------------------------------------- 读取

/** 一次最多等这么多秒，到时先给出已经整理好的 */
const PATIENCE = 10;
const RETRY_MS = 5000;

/** 每次改动加一；读取期间没有变过，读到的才算数 */
let edits = 0;
/** 只有最近一次读取算数 */
let reads = 0;
/** 上一次读到的是什么时候的样子（秒） */
let readAt = 0;
let retry: number | undefined;
let line = createLine();

function receive({ groups, papers, pending }: LibraryResponse): void {
    stored = { groups, papers: { ...stored.papers } };
    for (const id in papers) stored.papers[id] = standingOf(papers[id]);
    batch(() => {
        // 每篇整份换新。各处记着的文字认的是这个对象，换了才知道要重取
        setShelf("papers", papers);
        setShelf({ loaded: true, pending, failed: false });
        draw();
    });
}

/**
 * 重新读取。分组与归类马上就有；译名、摘要这些第一次要逐篇整理，几百篇得等上一阵，
 * 所以分几次读，每次先用上已经整理好的。没读到就过几秒再来，直到读到为止。
 */
export async function loadShelf(): Promise<void> {
    const turn = ++reads;
    window.clearTimeout(retry);
    try {
        for (let wait = 0; ;) {
            const at = edits;
            const asked = Date.now() / 1000;
            // 前面的写完了再读；从这时起又改过，读到的就可能是改之前的，重来一次
            await line(() => Promise.resolve());
            if (turn !== reads) return;
            const next = await api.library(wait);
            if (turn !== reads) return;
            if (at !== edits) continue;
            receive(next);
            readAt = asked;
            if (!next.pending) return;
            wait = Math.min(PATIENCE, wait * 2 || 2);
        }
    } catch {
        if (turn !== reads) return;
        setShelf({ failed: true });
        retry = window.setTimeout(() => void loadShelf(), RETRY_MS);
    }
}

/** 上一次看到的任务与修订 */
let known: Set<string> | undefined;

/**
 * 须在组件内调用：来了新任务、新译稿或放回来的论文时重新读取，进度变化与删除都不触发。
 * 打开过阅读页再回来的也要重新读，读到哪里变了。
 */
export function keepShelfFresh(): void {
    onMount(() => {
        const { tasks } = taskStore.state;
        if (readAt && tasks.some((row) => (row.last_read_at ?? 0) > readAt))
            void loadShelf();
    });
    const editions = () =>
        taskStore.state.loaded
            ? taskStore.state.tasks.map(
                  (row) => `${row.task_id}:${row.published_rev}`,
              )
            : undefined;
    createEffect(
        on(editions, (now) => {
            if (!now) return;
            const before = known;
            known = new Set(now);
            if (!before || now.some((name) => !before.has(name)))
                void loadShelf();
        }),
    );
}

// ---------------------------------------------------------------- 写入

/** 答复说到的论文按它说的来；给出了建议时，没提到的就是没有建议 */
function accept({ groups, papers, suggestions }: LibraryChange): void {
    stored.groups = groups;
    for (const id in stored.papers) {
        const old = stored.papers[id];
        const now = papers[id] ?? old;
        const suggestion = suggestions
            ? (suggestions[id] ?? null)
            : now.decided
              ? null
              : old.suggestion;
        if (now !== old || !alike(suggestion, old.suggestion))
            stored.papers[id] = { ...now, suggestion };
    }
}

/**
 * 改一次：change 说明屏幕上怎么变，立刻生效；写入依次送出，要等前一次的结果才知道
 * 写什么时 action 给函数。没写成时屏幕回到服务端的样子，并抛出原因。
 */
export async function edit(
    action: LibraryAction | (() => Promise<LibraryAction>),
    change: Change,
): Promise<LibraryChange> {
    const shown = { change };
    edits += 1;
    ahead.add(shown);
    draw();
    try {
        const answer = await line(async () =>
            api.editLibrary(
                typeof action === "function" ? await action() : action,
            ),
        );
        accept(answer);
        return answer;
    } catch (cause) {
        // 断在半路的，究竟写没写进去，再读一次才知道
        void loadShelf();
        throw cause;
    } finally {
        ahead.delete(shown);
        draw();
    }
}

/** 测试用：回到还没读取的状态 */
export function resetShelf(): void {
    window.clearTimeout(retry);
    edits = 0;
    reads += 1;
    readAt = 0;
    known = undefined;
    stored = { groups: [], papers: {} };
    drawn = {};
    ahead.clear();
    line = createLine();
    setShelf(reconcile(structuredClone(EMPTY)));
}
