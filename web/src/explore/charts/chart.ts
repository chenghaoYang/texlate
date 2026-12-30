// 榜单的数据：在看哪一张、取到了第几名、哪些和你有关。看过的榜十分钟内再看不重新取，
// 从别处回来还在原来的位置，搜的词也还在。选的排法、时间和方向刷新页面后也还在，
// 退出应用再打开时从热门看起。

import {
    batch,
    createEffect,
    createMemo,
    createRoot,
    createSignal,
} from "solid-js";
import {
    api,
    FEED_INTERVALS,
    type Chart,
    type ChartSort,
    type ChartSpan,
    type PaperCard,
} from "../../api/client";
import { navigate } from "../../router";
import { readableTask } from "../papers";

export interface Choice {
    sort: ChartSort;
    span: ChartSpan;
    topics: readonly string[];
}

/** 摆在外面的三种排法；另外三种在菜单里，选中时才露出来 */
export const SORTS: readonly ChartSort[] = ["Hot", "Recent", "Likes"];
export const MORE_SORTS: readonly ChartSort[] = ["Views", "GitHub", "Comments"];
export const SPANS: readonly ChartSpan[] = FEED_INTERVALS;

const LIVE_MS = 10 * 60_000;
/** 与接口一致：十分钟内取过的不重复取，比这更旧就是没有取到新的 */
const STALE_S = 15 * 60;
/** 只看有关的时，一次往后找这么多页，约一百二十篇；再往后由用户决定 */
const SEEK = 4;

export interface Listing extends Chart {
    /** 按什么排的。换榜时旧的一张还在眼前，不能跟着新选的走 */
    sort: ChartSort;
    /** 后面没有了 */
    end: boolean;
    /** 取第一页的时刻，毫秒 */
    read: number;
}

/** 一张榜取到哪一步 */
interface Status {
    listing?: Listing;
    busy?: boolean;
    /** 没取到的是第一页，还是接着往后的一页 */
    failed?: "first" | "next";
    /** 只看有关的时，找到第几页为止 */
    until?: number;
}

const KEPT = "texlate.chart";
type Kept = Choice & { onlyMine: boolean };

/** 刷新之前选的，没有就从热门看起 */
function kept(): Kept {
    let old: Partial<Kept> | null = null;
    try {
        old = JSON.parse(
            sessionStorage.getItem(KEPT) ?? "null",
        ) as Partial<Kept> | null;
    } catch {
        // 内容坏了，或存储不可用
    }
    const { sort, span, topics, onlyMine } = old ?? {};
    return {
        sort: [...SORTS, ...MORE_SORTS].find((one) => one === sort) ?? "Hot",
        span: SPANS.find((one) => one === span) ?? "7 Days",
        topics: Array.isArray(topics)
            ? topics.filter((one) => typeof one === "string")
            : [],
        onlyMine: onlyMine === true,
    };
}

const { onlyMine: mine, ...first } = kept();
const [choice, setChoice] = createSignal<Choice>(first);
/** 只看和自己有关的 */
const [onlyMine, setOnlyMine] = createSignal(mine);
createRoot(() =>
    createEffect(() => {
        const now = JSON.stringify({ ...choice(), onlyMine: onlyMine() });
        try {
            sessionStorage.setItem(KEPT, now);
        } catch {
            // 存不下时刷新就忘了
        }
    }),
);
const [query, setQuery] = createSignal("");
const [charts, setCharts] = createSignal<ReadonlyMap<string, Status>>(
    new Map(),
);
export { choice, onlyMine, query, setOnlyMine, setQuery };

/** 看到哪里，页面滚动的位置 */
export const place = { top: 0 };
/** 滚动不超过这么多，仍算在开头 */
const TOP = 40;

/** 新近的按时间排，没有名次 */
export const isRanked = (sort: ChartSort): boolean => sort !== "Recent";
/** 新近的一张由近到远一直列下去，别处选的时间范围不管它 */
const spanOf = ({ sort, span }: Choice): ChartSpan =>
    isRanked(sort) ? span : "All time";
const nameOf = (want: Choice): string =>
    [want.sort, spanOf(want), ...want.topics.toSorted()].join("|");
/** 眼前这张取的是多长时间里的 */
export const currentSpan = (): ChartSpan => spanOf(choice());

/** 眼前选的这一张 */
export const current = (): Status => charts().get(nameOf(choice())) ?? {};
export const isRelated = (paper: PaperCard): boolean =>
    !!readableTask(paper) || paper.reasons.length > 0;
/** 没有取到新的，给的是很久以前的那一份 */
export const isStale = ({ at, read }: Listing): boolean =>
    read / 1000 - at > STALE_S;

/** 换榜时原来那张留在眼前，新的到了才换下 */
export const shown = createRoot(() =>
    createMemo<Listing | undefined>((before) => {
        const { listing, failed } = current();
        return listing ?? (failed ? undefined : before);
    }),
);
/** 新选的一张还没到 */
export const turning = (): boolean => !current().listing;
export const related = createRoot(() =>
    createMemo(() => shown()?.papers.filter(isRelated) ?? []),
);
/** 每篇是第几名；只看一部分时名次照旧 */
export const ranks = createRoot(() =>
    createMemo(
        () => new Map(shown()?.papers.map(({ key }, i) => [key, i + 1])),
    ),
);
/** 该不该自己接着往后取。只看有关的时，找到一定的页数就停下来问 */
export function wantsMore(): boolean {
    const { listing, busy, failed, until = SEEK } = current();
    if (!listing || listing.end || busy || failed === "next") return false;
    return !onlyMine() || listing.page < until;
}

const note = (name: string, change: Status) =>
    setCharts((old) => new Map(old).set(name, { ...old.get(name), ...change }));

/**
 * 名次会动，后一页可能又出现前面的论文，只留头一次。整页都看过不算到头：答复是空的，
 * 或者往后要、给的还是这一页，才是后面没有了
 */
function append(
    old: Listing | undefined,
    got: Chart,
    sort: ChartSort,
): Listing {
    const papers = new Map(old?.papers.map((paper) => [paper.key, paper]));
    for (const paper of got.papers)
        if (!papers.has(paper.key)) papers.set(paper.key, paper);
    return {
        sort,
        papers: [...papers.values()],
        library: { ...old?.library, ...got.library },
        themes: got.themes,
        hues: { ...old?.hues, ...got.hues },
        at: old?.at ?? got.at,
        trouble: (old ?? got).trouble,
        read: old?.read ?? Date.now(),
        page: got.page,
        end: !got.papers.length || got.page === old?.page,
    };
}

async function take(want: Choice, page: number): Promise<void> {
    const name = nameOf(want);
    note(name, { busy: true, failed: undefined });
    try {
        const got = await api.chart({ ...want, span: spanOf(want), page });
        const before = page > 1 ? charts().get(name)?.listing : undefined;
        const listing = append(before, got, want.sort);
        note(name, { busy: false, listing });
    } catch {
        note(name, { busy: false, failed: page > 1 ? "next" : "first" });
    }
}

/** 眼前这张还没取、或取了很久时去取。正看着后面几名时不换，免得翻到的位置没了 */
export function open(): void {
    const { listing, busy } = current();
    const fresh = listing && Date.now() - listing.read < LIVE_MS;
    if (busy || fresh || (listing && place.top > TOP)) return;
    void take(choice(), 1);
}

/** 接着往后取一页 */
export function more(): void {
    const { listing, busy } = current();
    if (listing && !listing.end && !busy) void take(choice(), listing.page + 1);
}

/** 只看有关的时，再往后找几页 */
export function seek(): void {
    const { listing } = current();
    if (!listing) return;
    note(nameOf(choice()), { until: listing.page + SEEK });
    more();
}

/** 重新取，从头看起 */
export function reload(): void {
    if (current().busy) return;
    place.top = 0;
    void take(choice(), 1);
}

/** 换一种排法、时间或方向，从头看起 */
export const choose = (change: Partial<Choice>): void =>
    batch(() => {
        place.top = 0;
        setChoice((old) => ({ ...old, ...change }));
    });

export const toggleTopic = (value: string): void =>
    choose({
        topics: choice().topics.includes(value)
            ? choice().topics.filter((one) => one !== value)
            : [...choice().topics, value],
    });

/** 从别处来看某个方向的榜单 */
export function showTopic(value: string): void {
    choose({ topics: [value] });
    setQuery("");
    navigate({ page: "charts" });
}
