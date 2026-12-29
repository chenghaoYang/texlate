// 今日刊的状态：正在看的这一期、写好待换的一期、往期，以及编排进行到哪一步。

import { createEffect, createSignal, on, onCleanup, onMount } from "solid-js";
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
import { settingsStore } from "../../stores/settings";
import { toast } from "../../stores/toastStore";
import { createPolled } from "../polled";
import { createOpened } from "./opened";

/** 离开这么久再回来时重新读一次，也许已经是新的一天 */
const STALE_MS = 10 * 60_000;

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

/** 轮询会就地改写同一份数据，正在看的这一期要留一份不变的 */
const keep = (edition: Edition): Edition => {
    const copy = structuredClone(unwrap(edition));
    return { ...copy, stories: varied(copy.stories) };
};

export interface Issue {
    /** 正在看的这一期 */
    shown(): Edition | undefined;
    /** 看的时候又写好了一期 */
    fresh(): Edition | undefined;
    /** 换上写好的那一期 */
    turn(): void;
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
    /** 接口没有应答，还没有内容可看 */
    down(): boolean;
    retry(): void;
    opened: ReturnType<typeof createOpened>;
}

const IDLE: Job = { status: "idle", stage: "", progress: 0, error: "" };

export function createIssue(): Issue {
    const [date, setDate] = createSignal("");
    const [shown, setShown] = createSignal<Edition>();
    const [fresh, setFresh] = createSignal<Edition>();
    let turning = false;
    let read = 0;
    const polled = createPolled<TodayState>(
        () => {
            read = Date.now();
            return api.today(date());
        },
        (state) => state.job.status === "running",
    );
    const state = polled.data;

    const show = (edition: Edition | undefined) => {
        turning = false;
        setShown(edition);
        setFresh(undefined);
    };
    createEffect(
        on(
            () => {
                const edition = state()?.edition;
                return edition && `${edition.date} ${edition.built_at}`;
            },
            (stamp) => {
                const next = state()?.edition;
                const now = shown();
                if (!stamp || !next) return show(undefined);
                if (stamp === (now && `${now.date} ${now.built_at}`)) return;
                if (!now || turning) show(keep(next));
                else setFresh(keep(next));
            },
            { defer: true },
        ),
    );

    onMount(() => {
        void polled.refresh();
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
        shown,
        fresh,
        turn: () => show(fresh()),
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
        down: () => !state() && !!polled.error(),
        retry: () => void polled.refresh(),
        opened: createOpened(() => shown()?.date ?? ""),
    };
}
