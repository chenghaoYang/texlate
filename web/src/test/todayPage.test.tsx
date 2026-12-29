// @vitest-environment jsdom
// 今日页：新一期写好时不打断、故事页的打开与返回、换一篇、请助手撰写。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    api,
    type AgentName,
    type Edition,
    type Health,
    type Story,
    type TaskRow,
    type TodayAction,
    type TodayState,
} from "../api/client";
import { varied } from "../explore/today/issue";
import TodayPage from "../explore/today/TodayPage";
import { resetRouterForTest } from "../router";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { clearUndo, undo } from "../stores/undo";
import { MenuHost } from "../ui/menu";
import { card } from "./_papers";
import { flush, snap } from "./_taskkit";
import { mountToBody, unmountLast } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const story = (id: string, over: Partial<Story> = {}): Story => ({
    id,
    format: "question",
    kicker: "想一想",
    title: `问题${id}`,
    dek: "",
    minutes: 2,
    art: { motif: "field", hue: 255, seed: 1 },
    papers: ["甲"],
    blocks: [],
    by: "local",
    ...over,
});

const edition = (built_at: number, title = "旧的一期"): Edition => ({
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
});

const idle = { status: "idle", stage: "", progress: 0, error: "" } as const;
const state = (over: Partial<TodayState> = {}): TodayState => ({
    edition: edition(1),
    dates: ["2026-12-30", "2026-12-29"],
    consent: true,
    agent: "claude",
    job: idle,
    ...over,
});

const $ = (selector: string) =>
    document.querySelector<HTMLElement>(selector) ?? undefined;
const button = (name: string) =>
    [...document.querySelectorAll<HTMLElement>("button")].find(
        (el) => (el.getAttribute("aria-label") ?? el.textContent) === name,
    );
const texts = (selector: string) =>
    [...document.querySelectorAll(selector)].map((el) =>
        el.textContent.replaceAll("\u200b", ""),
    );

/** 这台电脑上装了这些助手 */
const install = (...agents: AgentName[]) => {
    const health = { ok: true, compilers: {}, agents } as unknown as Health;
    vi.spyOn(api, "health").mockResolvedValue(health);
    vi.spyOn(api, "getSettings").mockResolvedValue({});
    vi.spyOn(api, "getChannels").mockRejectedValue(new Error("403"));
    return settingsStore.refresh();
};

/** 打开今日页；server 是接口现在会答复的内容，可以中途改 */
async function open(first: TodayState, hash = "#/discover") {
    const server = { now: first };
    vi.spyOn(api, "today").mockImplementation(() =>
        Promise.resolve(structuredClone(server.now)),
    );
    const build = vi
        .spyOn(api, "buildToday")
        .mockImplementation(() => Promise.resolve(structuredClone(server.now)));
    window.location.hash = hash;
    resetRouterForTest();
    mountToBody(() => (
        <>
            <TodayPage />
            <MenuHost />
        </>
    ));
    await flush();
    return { server, build };
}

beforeEach(async () => {
    await install("codex", "claude");
    localStorage.removeItem("texlate-today-declined");
    localStorage.removeItem("texlate-today-opened");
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

/** 后台还在编排时打开，返回的 server 可以改成编排完的样子 */
async function openRunning() {
    vi.useFakeTimers();
    const job = { ...idle, status: "running", stage: "撰写" } as const;
    const opening = open(state({ job }));
    await vi.advanceTimersByTimeAsync(10);
    return opening;
}

describe("新的一期", () => {
    it("写好后不换掉正在看的，点了才换", async () => {
        const { server } = await openRunning();
        expect($(".today-job")?.textContent).toContain("撰写");
        server.now = state({ edition: edition(2, "新的一期") });
        await vi.advanceTimersByTimeAsync(1100);
        expect($(".ui-page-title")?.textContent).toContain("旧的一期");
        button("新一期写好了")!.click();
        expect($(".ui-page-title")?.textContent).toContain("新的一期");
        expect(button("新一期写好了")).toBeUndefined();
    });

    it("没连上时说明原因，再试一次就回来", async () => {
        const today = vi
            .spyOn(api, "today")
            .mockRejectedValueOnce(new Error("503"));
        mountToBody(() => <TodayPage />);
        await flush();
        expect($(".today-plaque h2")?.textContent).toContain("没有连上");
        today.mockResolvedValue(state());
        button("再试一次")!.click();
        await flush();
        expect(texts(".story h2")).toHaveLength(3);
    });

    it("相邻的卡片不用同一种颜色", () => {
        const hues = varied([1, 2, 3, 4, 5].map((n) => story(String(n)))).map(
            ({ art }) => art.hue,
        );
        hues.forEach((hue, i) =>
            expect(hues.slice(Math.max(0, i - 2), i)).not.toContain(hue),
        );
    });
});

describe("还没有这一期时", () => {
    /** 论文库里有这么几篇译好的 */
    const library = async (count: number) => {
        const rows = Array.from({ length: count }, (_, i) =>
            snap(`t${i}`, { status: "done" }),
        );
        vi.spyOn(api, "tasks").mockResolvedValue(rows as TaskRow[]);
        await taskStore.refresh();
    };
    const none = () => state({ edition: null, dates: [] });
    const title = () => texts(".today-plaque h2")[0];

    it("论文库是空的，请人放进几篇，不去编排", async () => {
        await library(0);
        const { build } = await open(none());
        expect(title()).toBe("今日从你的论文库出发");
        expect(button("翻译一篇论文")).toBeDefined();
        expect(build).not.toHaveBeenCalled();
    });

    it("论文库里有论文，自己排一期，等的时候不劝人去翻译", async () => {
        await library(5);
        const { build } = await open(none());
        let done!: (next: TodayState) => void;
        build.mockReturnValue(new Promise((resolve) => (done = resolve)));
        unmountLast();
        build.mockClear();
        mountToBody(() => <TodayPage />);
        await flush();
        expect($(".today-waiting")?.textContent).toBe("正在排今天这一期");
        expect(button("翻译一篇论文")).toBeUndefined();
        expect(build.mock.calls).toEqual([[{ mode: "local" }]]);
        done(state());
        await flush();
        expect(texts(".story h2")).toHaveLength(3);
    });

    it("没排成时说清原因，再试一次就排", async () => {
        await library(5);
        vi.spyOn(api, "today").mockResolvedValue(none());
        const build = vi
            .spyOn(api, "buildToday")
            .mockRejectedValueOnce(new Error("读不了论文库"))
            .mockResolvedValue(state());
        mountToBody(() => <TodayPage />);
        await flush();
        expect(title()).toBe("这一期没有排成");
        expect($(".today-plaque p")?.textContent).toBe("读不了论文库");
        expect(button("翻译一篇论文")).toBeUndefined();
        button("再试一次")!.click();
        await flush();
        expect(build).toHaveBeenCalledTimes(2);
        expect(texts(".story h2")).toHaveLength(3);
    });

    it("论文太少排不出来时照实说", async () => {
        await library(1);
        const { build } = await open(none());
        expect(build).toHaveBeenCalledTimes(1);
        expect(title()).toBe("论文还少，排不出一期");
    });
});

describe("故事页", () => {
    it("点卡片打开，网址跟着变，返回后焦点回到那张卡", async () => {
        await open(state());
        button("打开故事：问题二")!.click();
        await flush();
        expect(window.location.hash).toBe("#/discover?story=%E4%BA%8C");
        expect($("#story-title")?.textContent).toContain("问题二");
        expect($("main.today")?.inert).toBe(true);
        button("返回今日")!.click();
        await vi.waitFor(() => expect($("#story-title")).toBeUndefined());
        expect(window.location.hash).toBe("#/discover");
        expect(document.activeElement?.getAttribute("aria-label")).toBe(
            "打开故事：问题二",
        );
    });

    it("直接打开网址也能返回今日，看过的不再算没看", async () => {
        await open(state(), "#/discover?story=一");
        expect($("#story-title")?.textContent).toContain("问题一");
        button("下一则")!.click();
        await flush();
        expect($("#story-title")?.textContent).toContain("问题二");
        button("返回今日")!.click();
        await flush();
        expect(window.location.hash).toBe("#/discover");
        expect($(".today-end h2")?.textContent).toContain("还有 1 则没看");
    });

    it("网址里的故事不在这一期时回到今日并说明", async () => {
        await open(state(), "#/discover?story=没有");
        expect(window.location.hash).toBe("#/discover");
        expect(toast.toasts()[0].text).toContain("不在这一期里");
    });
});

describe("故事后面", () => {
    /** 打开第一则，stories 是这一期的全部故事 */
    const read = async (...stories: Story[]) => {
        await open(
            state({ edition: { ...edition(1), stories } }),
            `#/discover?story=${stories[0].id}`,
        );
    };

    it("提问框说清接着问什么：问题、一篇还是几篇", async () => {
        const wanted: [Story["format"], string][] = [
            ["question", "就这个问题继续问"],
            ["cover", "继续问这篇"],
            ["versus", "继续问这几篇"],
        ];
        for (const [format, label] of wanted) {
            await read(story("一", { format }));
            expect($(".story-ask h2")?.textContent).toBe(label);
            unmountLast();
        }
    });

    it("下一则写出栏目名和导语的头一句", async () => {
        await read(
            story("一"),
            story("二", { kicker: "补一课", dek: "五篇都引用了它。还没收。" }),
        );
        expect(texts(".story-next strong + span")).toEqual([
            "补一课五篇都引用了它。",
        ]);
    });
});

describe("书架", () => {
    const shelf = () => texts(".today-shelf .paper-lockup-open");

    it("少推荐一篇，空位由最后一篇补上，说明影响了什么，可以撤销", async () => {
        vi.spyOn(api, "feedback").mockResolvedValue({ papers: [] });
        await open(state());
        expect(shelf()).toEqual(["甲", "乙", "丙"]);
        const { react } = await import("../explore/papers");
        await react(card("甲", { topics: ["推理"] }), "less");
        expect(shelf()).toEqual(["丙", "乙"]);
        expect(toast.toasts()[0].text).toBe("以后少推荐“推理”");
        undo();
        await vi.waitFor(() => expect(shelf()).toEqual(["甲", "乙", "丙"]));
    });
});

describe("故事没变、书架换了", () => {
    const shelf = () => texts(".today-shelf .paper-lockup-open");
    const stories = () => [...document.querySelectorAll(".story")];
    /** 还是这一期，联网之后书架上多了一篇 */
    const restocked = () => {
        const next = edition(1);
        next.shelves[0].papers = ["丁", "甲"];
        next.papers["丁"] = card("丁");
        return state({ edition: next });
    };

    it("书架不在眼前就直接换上，故事一张也不重画", async () => {
        const { server } = await openRunning();
        const before = stories();
        server.now = restocked();
        await vi.advanceTimersByTimeAsync(1100);
        expect(shelf()).toEqual(["丁", "甲"]);
        expect(stories().every((card, i) => card === before[i])).toBe(true);
        expect(button("书架有新论文")).toBeUndefined();
    });

    it("书架正在眼前就先说一声，点了才换", async () => {
        const { server } = await openRunning();
        vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
            new DOMRect(0, 0, 100, 100),
        );
        server.now = restocked();
        await vi.advanceTimersByTimeAsync(1100);
        expect(shelf()).toEqual(["甲", "乙", "丙"]);
        button("书架有新论文")!.click();
        expect(shelf()).toEqual(["丁", "甲"]);
        expect(button("书架有新论文")).toBeUndefined();
    });
});

describe("请本机助手撰写", () => {
    it("第一次用时问一次，同意后当场写一期", async () => {
        const { build } = await open(state({ consent: false }));
        expect($(".story-invite")?.textContent).toContain("让Claude来写这一页");
        button("每天写一期")!.click();
        await flush();
        expect(build).toHaveBeenCalledWith({
            mode: "agent",
            consent: true,
            agent: "claude",
        } satisfies TodayAction);
    });

    it("只列装了的几家，选了别家就请那一家", async () => {
        const { build } = await open(state({ consent: false }));
        button("换一家")!.click();
        await flush();
        const listed = [...document.querySelectorAll(".ui-menu [role^=menu]")];
        expect(listed.map((el) => el.textContent.trim())).toEqual([
            "Claude",
            "Codex",
        ]);
        (listed[1] as HTMLElement).click();
        await flush();
        button("每天写一期")!.click();
        expect(build.mock.lastCall?.[0].agent).toBe("codex");
    });

    it("只装了一家时就请它，不问换不换", async () => {
        await install("zcode");
        const { build } = await open(state({ consent: false }));
        expect(button("换一家")).toBeUndefined();
        button("每天写一期")!.click();
        expect(build.mock.lastCall?.[0].agent).toBe("zcode");
    });

    it("一家都没装时不邀请，结尾说明缘由并指去设置", async () => {
        await install();
        await open(state({ consent: false }));
        expect($(".story-invite")).toBeUndefined();
        expect($(".today-end")?.textContent).toContain("没有装助手");
        button("去设置里看看")!.click();
        expect(window.location.hash).toBe("#/settings/general");
    });

    it("没写成时照原样说出缘由", async () => {
        const error = "Codex 额度用完了，1 月 5 日 07:43 恢复";
        await open(state({ job: { ...idle, status: "error", error } }));
        expect($(".today-notice")?.textContent).toContain(
            `${error}。下面是本机编排的一期。`,
        );
    });

    it("助手没写成时可以直接换一家来写", async () => {
        vi.spyOn(api, "agentTrials").mockResolvedValue({ trials: {} });
        const chosen = { explore_agent: "codex" } as const;
        vi.spyOn(api, "getSettings").mockResolvedValue(chosen);
        await settingsStore.refresh();
        const save = vi.spyOn(api, "putSettings").mockResolvedValue({});
        const error = "Codex 额度用完了，1 月 5 日 07:43 恢复";
        const { build } = await open(
            state({
                agent: "codex",
                job: { ...idle, status: "error", error },
            }),
        );
        button("换 Claude 写")!.click();
        await flush();
        expect(save).toHaveBeenCalledWith({ explore_agent: "claude" });
        expect(build).toHaveBeenCalledWith({ mode: "agent" });
    });

    it("说了先不用，下次打开也不再出现", async () => {
        await open(state({ consent: false }));
        button("先不用")!.click();
        expect($(".story-invite")).toBeUndefined();
        unmountLast();
        await open(state({ consent: false }));
        expect(texts(".story h2")).toHaveLength(3);
        expect($(".story-invite")).toBeUndefined();
    });
});
