// @vitest-environment jsdom
// 今日页：新一期写好时不打断、故事页的打开与返回、换一篇、请助手撰写。
import { describe, expect, it, vi } from "vitest";
import {
    api,
    type Story,
    type TaskRow,
    type TodayAction,
    type TodayState,
} from "../api/client";
import { varied } from "../explore/today/issue";
import { route } from "../router";
import { PAGE_KEYS } from "../shell/pageKeys";
import { settingsStore } from "../stores/settings";
import { taskStore } from "../stores/tasks";
import { undo } from "../stores/undo";
import { ty } from "../typography/strings";
import { unbound, unlisted } from "./_keys";
import { directionServer, theme } from "./_directionkit";
import { card } from "./_papers";
import { flush, snap } from "./_taskkit";
import {
    $,
    button,
    edition,
    idle,
    install,
    mountToday,
    running,
    story,
    texts,
    toasts,
} from "./_todaykit";
import { unmountLast } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const state = (over: Partial<TodayState> = {}): TodayState => ({
    edition: edition(1),
    dates: ["2026-12-30", "2026-12-29"],
    consent: true,
    agent: "claude",
    job: idle,
    ...over,
});

/** 打开今日页；server 是接口现在会答复的内容，可以中途改 */
async function open(first: TodayState, hash?: string) {
    const server = { now: first };
    vi.spyOn(api, "today").mockImplementation(() =>
        Promise.resolve(structuredClone(server.now)),
    );
    const build = vi
        .spyOn(api, "buildToday")
        .mockImplementation(() => Promise.resolve(structuredClone(server.now)));
    mountToday(hash);
    await flush();
    return { server, build };
}

/** 后台还在编排时打开，返回的 server 可以改成编排完的样子 */
async function openRunning() {
    vi.useFakeTimers();
    const opening = open(state({ job: running }));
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
        mountToday();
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

    it("论文库里有论文，自己排一期，等的时候不劝人去翻译", async () => {
        await library(5);
        const { build } = await open(none());
        let done!: (next: TodayState) => void;
        build.mockReturnValue(new Promise((resolve) => (done = resolve)));
        unmountLast();
        build.mockClear();
        mountToday();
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
        mountToday();
        await flush();
        expect(title()).toBe("这一期没有排成");
        expect($(".today-plaque p")?.textContent).toBe("读不了论文库");
        expect(button("翻译一篇论文")).toBeUndefined();
        button("再试一次")!.click();
        await flush();
        expect(build).toHaveBeenCalledTimes(2);
        expect(texts(".story h2")).toHaveLength(3);
    });
});

describe("故事页", () => {
    /** 打开一则「一个数字」，封面上两级台阶都印在第 4 页；返回那张图 */
    const openStairs = async () => {
        const issue = edition(1);
        issue.papers["甲"] = card("甲", { task_id: "t_1" });
        issue.stories[0] = story("一", {
            format: "number",
            title: "提升到 3×",
            values: [2, 3].map((value, i) => ({
                label: i ? "乙组" : "甲组",
                value,
                lead: i === 1,
                shown: `${value}×`,
                cite: {
                    paper: "甲",
                    page: 4,
                    quote: "2× and 3×",
                    found: true,
                    numbers: true,
                    said: [],
                },
            })),
            beside: { label: "基线", values: [1, 2], shown: "2×" },
        });
        await open(state({ edition: issue }), "#/discover?story=一");
        return $(".bk-stairs .bk-plot")!;
    };
    const press = (el: Element, key: string) =>
        el.dispatchEvent(
            new KeyboardEvent("keydown", {
                key,
                bubbles: true,
                cancelable: true,
            }),
        );
    /** 点第 i 级；jsdom 没有 PointerEvent，手指另行标明 */
    const tap = (i: number, pointerType?: string) => {
        const e = new MouseEvent("click", { bubbles: true, cancelable: true });
        if (pointerType) Object.assign(e, { pointerType });
        document.querySelectorAll(".stair-marks > li")[i].dispatchEvent(e);
    };
    const atSource = () =>
        expect(route()).toMatchObject({
            page: "reader",
            taskId: "t_1",
            originalPage: 4,
        });

    it("数字封面展开后可以用键盘读台阶和对照，也能切到数据表", async () => {
        const plot = await openStairs();
        plot.focus();
        press(plot, "End");
        expect(texts(".bk-stairs .bk-reading b")).toEqual(["3×"]);
        expect(texts(".bk-stairs .bk-reading i")).toEqual(["基线：2×"]);
        plot.blur();
        expect(texts(".bk-stairs .bk-reading b")).toEqual([]);
        $(".bk-stairs .bk-swap")!.click();
        expect(texts(".bk-stairs tbody td")).toEqual(["2×", "1×", "3×", "2×"]);
    });

    it("点一级台阶，打开原文里印着它的那一页", async () => {
        await openStairs();
        tap(0);
        await vi.waitFor(atSource);
    });

    it("用键盘走到一级，按回车打开那一页；没走到哪一级时不动", async () => {
        const plot = await openStairs();
        plot.focus();
        press(plot, "Enter");
        await flush();
        expect(route().page).toBe("discover");
        press(plot, "Home");
        press(plot, "Enter");
        await vi.waitFor(atSource);
    });

    it("手指点第一下只看读数，再点同一级才离开故事", async () => {
        await openStairs();
        tap(0, "touch");
        tap(1, "touch");
        await flush();
        expect(route().page).toBe("discover");
        expect(texts(".bk-stairs .bk-reading b")).toEqual(["3×"]);
        tap(1, "touch");
        await vi.waitFor(atSource);
    });

    it("点卡片打开，网址跟着变，返回后焦点回到那张卡", async () => {
        await open(state());
        button("打开故事：问题二")!.click();
        await flush();
        expect(window.location.hash).toBe(
            "#/discover?date=2026-12-30&story=%E4%BA%8C",
        );
        expect($("#story-title")?.textContent).toContain("问题二");
        expect($("main.today")?.inert).toBe(true);
        button("返回今日")!.click();
        await vi.waitFor(() => expect($("#story-title")).toBeUndefined());
        expect(window.location.hash).toBe("#/discover");
        expect(document.activeElement?.getAttribute("aria-label")).toBe(
            "打开故事：问题二",
        );
    });

    it("能按的键都列在设置里，故事里的和论文上的合起来一个不少", async () => {
        await open(state(), "#/discover?story=一");
        expect(unlisted("today")).toEqual([]);
        const inStory = unbound(PAGE_KEYS.today.commands);
        // 调字号的键跟着故事里的「Aa」
        expect(inStory).not.toContain("⌘+");
        button("返回今日")!.click();
        await vi.waitFor(() => expect($("#story-title")).toBeUndefined());
        $(".today-shelf [data-roam]")!.focus();
        expect(unlisted("today")).toEqual([]);
        const onPaper = unbound(PAGE_KEYS.today.commands);
        expect(inStory.filter((key) => onPaper.includes(key))).toEqual([]);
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
        expect($(".today-end h2")?.textContent).toContain("还有1则没看");
    });

    it("看故事时才有调字体的“Aa”，今日页没有", async () => {
        await open(state());
        expect(button(ty.title)).toBeUndefined();
        button("打开故事：问题一")!.click();
        await flush();
        expect(button(ty.title)).toBeTruthy();
    });

    it("网址里的故事不在这一期时回到今日并说明", async () => {
        await open(state(), "#/discover?story=没有");
        expect(window.location.hash).toBe("#/discover");
        expect(toasts()[0]).toContain("不在这一期里");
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
            ["cover", "继续问“甲”"],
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
        expect(toasts()[0]).toBe("以后少推荐“推理”");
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

describe("我的兴趣", () => {
    const why = (text: string) => [
        { kind: "theme" as const, text, papers: [], quote: "" },
    ];
    const shelf = () => texts(".today-shelf .paper-lockup-open");

    it("从工具栏打开，改了方向，书架马上换上，⌘Z 也一样", async () => {
        const directions = directionServer([theme("t1", { name: "推理" })]);
        const { server } = await open(state());
        // 真的后端也是这样：方向改了，同一期的书架重新排
        directions.edit.mockImplementation(async ({ action }) => {
            const next = edition(1);
            if (action === "mute") next.shelves[0].papers = ["丙"];
            server.now = state({ edition: next });
            directions.data.themes[0].muted = action === "mute";
            return directions.read();
        });
        button("我的兴趣")!.click();
        await flush();
        expect(texts(".interests h2")).toEqual(["我的兴趣"]);
        button("静音")!.click();
        await vi.waitFor(() => expect(shelf()).toEqual(["丙"]));
        undo();
        await vi.waitFor(() => expect(shelf()).toEqual(["甲", "乙", "丙"]));
    });

    it("在看往期时，不拿那一天的书架当今天的", async () => {
        directionServer([theme("t1", { name: "推理" })]);
        const old = edition(1);
        old.papers["甲"] = card("甲", { reasons: why("属于“推理”") });
        await open(state({ edition: old }), "#/discover?date=2026-12-29");
        button("我的兴趣")!.click();
        await flush();
        expect(texts(".interest-papers")).toEqual([]);
        expect(texts(".interest-lists")[0]).not.toContain("今天");
    });
});

describe("请本机助手撰写", () => {
    it("第一次用时问一次，同意后当场写一期", async () => {
        const { build } = await open(state({ consent: false }));
        expect($(".story-invite")?.textContent).toContain(
            "让Claude Code来写这一页",
        );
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
            "Claude Code",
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
        expect($(".today-colophon")?.textContent).toContain("没有装助手");
        button("去设置里看看")!.click();
        expect(window.location.hash).toBe("#/settings/general");
    });

    it("没写成时照原样说出缘由", async () => {
        const error = "Codex额度用完了，1月5日07:43恢复";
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
        const error = "Codex额度用完了，1月5日07:43恢复";
        const { build } = await open(
            state({
                agent: "codex",
                job: { ...idle, status: "error", error },
            }),
        );
        button("换Claude Code写")!.click();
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
