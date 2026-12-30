// _todaykit —— 今日页用例共用的一期刊物、假服务，以及挂载与取件的办法。

import { Match, Switch } from "solid-js";
import { afterEach, beforeEach, vi } from "vitest";
import {
    api,
    type AgentName,
    type Edition,
    type Health,
    type Job,
    type Story,
    type TodayState,
} from "../api/client";
import { resetDirections } from "../explore/interests/directions";
import TodayPage from "../explore/today/TodayPage";
import { resetRouterForTest, route } from "../router";
import { settingsStore } from "../stores/settings";
import { toast } from "../stores/toastStore";
import { clearUndo } from "../stores/undo";
import { MenuHost } from "../ui/menu";
import { directionServer } from "./_directionkit";
import { card } from "./_papers";
import { mountToBody } from "./helpers";

export const story = (id: string, over: Partial<Story> = {}): Story => ({
    id,
    format: "question",
    kicker: "想一想",
    title: `问题${id}`,
    dek: "",
    minutes: 2,
    art: { motif: "field", hue: 255, seed: 1 },
    papers: ["甲"],
    blocks: [],
    values: [],
    beside: null,
    by: "local",
    ...over,
});

export const edition = (
    built_at: number,
    title = "旧的一期",
    over: Partial<Edition> = {},
): Edition => ({
    date: "2026-12-30",
    lang: "zh",
    headline: title,
    intro: "",
    stories: [story("一"), story("二"), story("三")],
    shelves: [
        {
            id: "similar",
            kind: "similar",
            title: "接着往下读",
            note: "",
            papers: ["甲", "乙", "丙"],
        },
    ],
    papers: Object.fromEntries(
        ["甲", "乙", "丙"].map((key) => [key, card(key, { topics: ["推理"] })]),
    ),
    built_at,
    agent: "",
    model: "",
    sources: ["本机论文库 3 篇"],
    ...over,
});

export const idle: Job = { status: "idle", stage: "", progress: 0, error: "" };
export const running: Job = { ...idle, status: "running", stage: "撰写" };

export const $ = (selector: string) =>
    document.querySelector<HTMLElement>(selector) ?? undefined;
export const texts = (selector: string) =>
    [...document.querySelectorAll(selector)].map((el) =>
        el.textContent.replaceAll("\u200b", ""),
    );
/** 按名字找按钮或菜单项 */
export const button = (name: string) =>
    [
        ...document.querySelectorAll<HTMLButtonElement>(
            "button, [role^=menuitem]",
        ),
    ].find(
        (el) =>
            (
                el.getAttribute("aria-label") ??
                el.textContent.replaceAll("\u200b", "")
            ).trim() === name,
    );
export const toasts = () => toast.toasts().map(({ text }) => text);

/** 这台电脑上装了这些助手 */
export const install = (...agents: AgentName[]) => {
    const health = { ok: true, compilers: {}, agents } as unknown as Health;
    vi.spyOn(api, "health").mockResolvedValue(health);
    vi.spyOn(api, "getSettings").mockResolvedValue({});
    vi.spyOn(api, "getChannels").mockRejectedValue(new Error("403"));
    return settingsStore.refresh();
};

/** 照 server/explore/today.py 答复：给了日期答那一天的，没给答最近一期 */
export class Press {
    editions: Edition[] = [];
    job = idle;
    consent = false;
    state(date = ""): TodayState {
        const dates = this.editions
            .map((it) => it.date)
            .toSorted()
            .reverse();
        const wanted = date || dates[0];
        return structuredClone({
            edition: this.editions.find((it) => it.date === wanted) ?? null,
            dates,
            consent: this.consent,
            agent: "claude" as const,
            job: this.job,
        });
    }
    /** 换上某一天的一期 */
    file(next: Edition) {
        this.editions = [
            ...this.editions.filter(({ date }) => date !== next.date),
            next,
        ];
    }
}

/** 今日页挂在路由上，去别的页面时照样拆掉 */
export function mountToday(hash = "#/discover") {
    window.location.hash = hash;
    resetRouterForTest();
    mountToBody(() => (
        <>
            <Switch>
                <Match when={route().page === "discover"}>
                    <TodayPage />
                </Match>
            </Switch>
            <MenuHost />
        </>
    ));
}

beforeEach(async () => {
    await install("codex", "claude");
    resetDirections();
    directionServer();
    for (const key of ["declined", "read", "wishes", "skipped"])
        localStorage.removeItem(`texlate-today-${key}`);
    Element.prototype.scrollIntoView = () => {};
    Element.prototype.scrollTo = () => {};
    // 直接到终点，动画本身在 todayUnfold 里测
    vi.stubGlobal("matchMedia", () => ({
        matches: true,
        addEventListener: () => {},
        removeEventListener: () => {},
    }));
});
afterEach(() => {
    clearUndo();
    toast.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});
