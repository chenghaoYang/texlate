// 在 jsdom 里打开整张榜单页：后端是内存里的，状态与界面都是真的。榜单看过的不会重新取，
// 所以每次打开都换一个没用过的方向，用例之间互不影响。
import { vi } from "vitest";
import {
    api,
    type Chart,
    type DiscoverCategory,
    type PaperCard,
    type TaskSnapshot,
} from "../api/client";
import ChartsPage from "../explore/charts/ChartsPage";
import { choose, setOnlyMine, setQuery } from "../explore/charts/chart";
import { resetRouterForTest } from "../router";
import { taskStore } from "../stores/tasks";
import { bindCommandKeys } from "../ui/commands";
import { MenuHost } from "../ui/menu";
import { libraryServer } from "./_librarykit";
import { card } from "./_papers";
import { flush, snap } from "./_taskkit";
import { mountToBody } from "./helpers";

type Want = Parameters<typeof api.chart>[0];

/** 后端有什么；抛错就是没有连上 */
export interface Backend {
    /** 一页榜单 */
    chart?(want: Want): Partial<Chart>;
    /** alphaXiv 上搜到的 */
    search?(query: string): PaperCard[];
    topics?(): DiscoverCategory[];
    /** 自己论文库里的，键是任务编号 */
    tasks?: Record<string, Partial<TaskSnapshot>>;
}

export const numbered = (n: number) =>
    Array.from({ length: n }, (_, i) => card(`第${i + 1}篇`));
export const topic = (value: string, label: string) => ({
    value,
    label,
    count: 1,
});

let turn = 0;
const answer = <T,>(make: () => T) =>
    new Promise<T>((done) => done(structuredClone(make())));

/** 照这个后端打开榜单；server 中途可以改 */
export async function openCharts(first: Backend = {}, topics?: string[]) {
    const server = { now: first };
    vi.spyOn(api, "chart").mockImplementation((want) =>
        answer(() => ({
            page: want.page,
            papers: [],
            library: {},
            themes: [],
            hues: {},
            at: Date.now() / 1000,
            trouble: null,
            ...server.now.chart?.(want),
        })),
    );
    const search = vi.spyOn(api, "discoverSearch").mockImplementation((query) =>
        answer(() =>
            (server.now.search?.(query) ?? []).map((paper) => ({
                card: paper,
            })),
        ),
    );
    vi.spyOn(api, "discoverTopics").mockImplementation(() =>
        answer(() => server.now.topics?.() ?? []),
    );
    vi.spyOn(api, "savedPapers").mockResolvedValue({ papers: [] });
    vi.spyOn(api, "feedback").mockResolvedValue({ papers: [] });
    libraryServer({ groups: [], papers: {} });
    vi.spyOn(api, "tasks").mockResolvedValue(
        Object.entries(first.tasks ?? {}).map(([id, over]) =>
            snap(id, { published_rev: 1, ...over }),
        ),
    );
    await taskStore.refresh();
    setQuery("");
    setOnlyMine(false);
    choose({
        sort: "Hot",
        span: "7 Days",
        topics: topics ?? [`topic-${++turn}`],
    });
    window.location.hash = "#/charts";
    resetRouterForTest();
    showCharts();
    await flush();
    await flush();
    return { server, search };
}

/** 回到榜单页，前面选的都不动 */
export const showCharts = () =>
    mountToBody(() => {
        bindCommandKeys();
        return (
            <>
                <ChartsPage />
                <MenuHost />
            </>
        );
    });
