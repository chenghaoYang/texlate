// 今日刊的状态：正在看的这一期、写好待换的一期、往期，以及编排进行到哪一步。

import {
    batch,
    createEffect,
    createSignal,
    on,
    onCleanup,
    onMount,
    untrack,
} from "solid-js";
import { unwrap } from "solid-js/store";
import {
    api,
    errText,
    type AgentName,
    type Edition,
    type Job,
    type Story,
    type TodayState,
} from "../../api/client";
import { canRead } from "../../library";
import { settingsStore } from "../../stores/settings";
import { taskStore } from "../../stores/tasks";
import { toast } from "../../stores/toastStore";
import { tidySpaces } from "../../text/typeset";
import { createPolled } from "../polled";
import { createOpened } from "./opened";
import { s } from "./strings";

/** 离开这么久再回来时重新读一次，也许已经是新的一天 */
const STALE_MS = 10 * 60_000;
/** 改了关注方向之后，这么久内排好的书架就是读者在等的，直接换上 */
const AWAITED_MS = 10_000;

/** 与设计规范里研究方向的八种颜色相同，相邻两种分得清 */
const HUES = [255, 45, 165, 85, 350, 145, 295, 25];
/** 一屏里能同时看到的上下左右几张 */
const NEAR = 2;

/** 挨着的几张不用同一种颜色；重了就按固定次序换下一种 */
export function varied(stories: readonly Story[]): Story[] {
    const used: number[] = [];
    return stories.map((story) => {
        const near = used.slice(-NEAR);
        const from = HUES.indexOf(story.art.hue) + 1;
        const hue = near.includes(story.art.hue)
            ? [...HUES.slice(from), ...HUES].find((one) => !near.includes(one))!
            : story.art.hue;
        used.push(hue);
        return { ...story, art: { ...story.art, hue } };
    });
}

/** 轮询会就地改写同一份数据，正在看的这一期要留一份不变的。说明文字里的书名不拆成两行 */
const keep = (edition: Edition): Edition => {
    const copy = structuredClone(unwrap(edition));
    return {
        ...copy,
        headline: tidySpaces(copy.headline),
        intro: tidySpaces(copy.intro),
        stories: varied(copy.stories).map((story) => ({
            ...story,
            dek: tidySpaces(story.dek),
        })),
        shelves: copy.shelves.map((shelf) => ({
            ...shelf,
            note: tidySpaces(shelf.note),
        })),
    };
};

/** 哪一期；同一期里故事不会变 */
const stampOf = (edition: Edition) => `${edition.date} ${edition.built_at}`;
/** 书架上有什么。查到新论文、或改了关注方向，故事不动，书架会换 */
const stockOf = (edition: Edition) =>
    edition.shelves.map(({ id, papers }) => `${id}:${papers.join()}`).join();

/** 没有一期可看时处在哪一步 */
export type Blank =
    "waiting" | "composing" | "empty" | "few" | "failed" | "down";

/** 论文库里有没有能读的论文；还不知道时为空 */
function stocked(): boolean | undefined {
    const { tasks, loaded, loadError } = taskStore.state;
    return tasks.some(canRead) || (loaded && !loadError ? false : undefined);
}

export interface Issue {
    /** 正在看的这一期 */
    shown(): Edition | undefined;
    /** 看的时候又写好了一期 */
    fresh(): Edition | undefined;
    /** 换上写好的那一期 */
    turn(): void;
    /** 正在看的这一期，书架上有了新论文 */
    restocked(): boolean;
    /** 换上新的书架，故事不动 */
    restock(): void;
    /** 改了关注方向之后重新读，书架直接换上 */
    reread(): Promise<void>;
    dates(): string[];
    /** 看某一天的，空串回到最近一期 */
    visit(date: string): void;
    /** 正在看往期时是那一天，否则为空串 */
    date(): string;
    job(): Job;
    agent(): AgentName;
    /** 已允许助手每天撰写 */
    daily(): boolean;
    build(mode: "local" | "agent"): Promise<void>;
    /** 同意或停止每天撰写；同意时马上写一期 */
    allow(on: boolean, agent?: AgentName): Promise<void>;
    /** 接口应答过了，不论有没有内容 */
    ready(): boolean;
    blank(): Blank;
    /** 没排成的原因 */
    reason(): string;
    /** 没连上就重新读，没排成就再排一次 */
    retry(): void;
    opened: ReturnType<typeof createOpened>;
}

const IDLE: Job = { status: "idle", stage: "", progress: 0, error: "" };

export function createIssue(): Issue {
    const [date, setDate] = createSignal("");
    const [shown, setShown] = createSignal<Edition>();
    const [fresh, setFresh] = createSignal<Edition>();
    const [stock, setStock] = createSignal<Edition>();
    let turning = false;
    let edited = -Infinity;
    let read = 0;
    const polled = createPolled<TodayState>(
        () => {
            read = Date.now();
            return api.today(date());
        },
        (state) => state.job.status === "running",
    );
    const state = polled.data;
    /** 论文库里有论文、却还没有这一期时，自动排一次本机版 */
    const [first, setFirst] = createSignal<"" | "asking" | "answered">("");
    const [refused, setRefused] = createSignal("");

    const show = (edition: Edition | undefined) => {
        turning = false;
        batch(() => {
            setShown(edition);
            setFresh(undefined);
            setStock(undefined);
        });
    };
    createEffect(
        on(
            () => {
                const edition = state()?.edition;
                return edition && stampOf(edition);
            },
            (stamp) => {
                const next = state()?.edition;
                const now = shown();
                if (!next && date()) {
                    // 那天的一期已经不在了，留在原来那一期
                    turning = false;
                    setDate("");
                    toast.err(s.gonePast, { key: "today-past" });
                    return void polled.refresh();
                }
                if (!stamp || !next) return show(undefined);
                if (now && stamp === stampOf(now)) return;
                if (!now || turning) show(keep(next));
                else setFresh(keep(next));
            },
            { defer: true },
        ),
    );

    const restock = () => {
        const next = stock();
        const now = shown();
        if (!next || !now) return;
        const { shelves, sources } = next;
        const papers = { ...now.papers, ...next.papers };
        batch(() => {
            setShown({ ...now, shelves, sources, papers });
            setStock(undefined);
        });
    };
    createEffect(
        on(
            () => {
                const edition = state()?.edition;
                return edition && stockOf(edition);
            },
            (held) => {
                const next = state()?.edition;
                const now = shown();
                const later = fresh();
                if (!next || !now) return;
                if (later && stampOf(next) === stampOf(later))
                    return void setFresh(keep(next));
                if (stampOf(next) !== stampOf(now)) return;
                setStock(held === stockOf(now) ? undefined : keep(next));
                if (Date.now() - edited < AWAITED_MS) restock();
            },
            { defer: true },
        ),
    );

    const compose = async () => {
        setFirst("asking");
        setRefused("");
        try {
            polled.accept(await api.buildToday({ mode: "local" }));
        } catch (cause) {
            setRefused(errText(cause));
        }
        setFirst("answered");
    };
    createEffect(() => {
        const now = state();
        if (!now || now.edition || date() || now.job.status !== "idle") return;
        if (stocked() && !untrack(first)) void compose();
    });

    // 要不要出邀请得看装了哪些助手；一起到齐再显示，免得邀请后插进来把卡片挤开
    const settled = () => settingsStore.loaded();
    const blank = (): Blank => {
        const now = state();
        if (!now) return polled.error() ? "down" : "waiting";
        if (!settled()) return "waiting";
        if (now.job.status === "running") return "composing";
        if (now.job.status === "error" || refused()) return "failed";
        const has = stocked();
        if (has === undefined)
            return taskStore.state.loadError ? "down" : "waiting";
        if (!has) return "empty";
        return first() === "answered" ? "few" : "waiting";
    };

    onMount(() => {
        void polled.refresh();
        void taskStore.ensureFresh();
        if (!settled()) void settingsStore.refresh();
        const back = () => {
            if (!document.hidden && Date.now() - read > STALE_MS)
                void polled.refresh();
        };
        document.addEventListener("visibilitychange", back);
        onCleanup(() => document.removeEventListener("visibilitychange", back));
    });

    const act = async (call: () => Promise<TodayState>) => {
        try {
            polled.accept(await call());
        } catch (cause) {
            toast.err(errText(cause), { key: "today-build" });
        }
    };
    return {
        shown: () => (settled() ? shown() : undefined),
        fresh,
        turn: () => show(fresh()),
        restocked: () => !!stock(),
        restock,
        reread: () => {
            edited = Date.now();
            return polled.refresh();
        },
        dates: () => state()?.dates ?? [],
        date,
        visit: (next) => {
            turning = true;
            setDate(next === state()?.dates[0] ? "" : next);
            void polled.refresh();
        },
        job: () => state()?.job ?? IDLE,
        agent: () => state()?.agent ?? "claude",
        daily: () => state()?.consent ?? false,
        build: (mode) => act(() => api.buildToday({ mode })),
        allow: async (on, agent) => {
            if (on)
                return act(() =>
                    api.buildToday({ mode: "agent", consent: true, agent }),
                );
            await act(async () => {
                await settingsStore.save({ explore_daily: false });
                return api.today(date());
            });
        },
        ready: () => !!state(),
        blank,
        reason: () => refused() || (state()?.job.error ?? ""),
        retry: () => {
            if (blank() === "failed") return void compose();
            void polled.refresh();
            void taskStore.refresh();
        },
        opened: createOpened(() => shown()?.date ?? ""),
    };
}
