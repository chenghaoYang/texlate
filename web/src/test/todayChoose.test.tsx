// @vitest-environment jsdom
// 论文库排不出一期时：选几个方向当场排，也可以跳过；没有联网时说清楚，连上了再试。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, type TaskRow } from "../api/client";
import { AREAS } from "../explore/interests/areas";
import { taskStore } from "../stores/tasks";
import { canUndo } from "../stores/undo";
import { directionServer, theme } from "./_directionkit";
import { flush, snap } from "./_taskkit";
import {
    $,
    button,
    edition,
    idle,
    mountToday,
    Press,
    running,
    texts,
    toasts,
} from "./_todaykit";
import { unmountLast } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const names = AREAS.map(({ name }) => name);
const [first, second, third] = names;
const START = "排出今天这一期";

let desk: Press;
let server: ReturnType<typeof directionServer>;
let build: ReturnType<typeof answers>;
const answers = () =>
    vi
        .spyOn(api, "buildToday")
        .mockImplementation(() => Promise.resolve(desk.state()));

/** 论文库里有这么几篇译好的 */
const library = async (count: number) => {
    const rows = Array.from({ length: count }, (_, i) =>
        snap(`t${i}`, { status: "done" }),
    );
    vi.spyOn(api, "tasks").mockResolvedValue(rows as TaskRow[]);
    await taskStore.refresh();
};
const open = async () => {
    mountToday();
    await flush();
};
const reopen = () => {
    unmountLast();
    return open();
};

beforeEach(async () => {
    desk = new Press();
    desk.consent = true;
    vi.spyOn(api, "today").mockImplementation(() =>
        Promise.resolve(desk.state()),
    );
    build = answers();
    server = directionServer();
    await library(0);
});

const piece = (name: string) =>
    [...document.querySelectorAll<HTMLButtonElement>(".choose-piece")].find(
        (el) => el.querySelector("b")?.textContent === name,
    )!;
const pick = (...picks: string[]) => {
    for (const name of picks) piece(name).click();
};
const dyed = () => texts('.choose-piece[aria-pressed="true"] > :first-child b');
const press = async (name: string) => {
    button(name)!.click();
    await flush();
};
const heading = () => texts("main h2")[0];

describe("选方向", () => {
    it("论文库空着时给出十二个方向，一个都没替人选，也不去编排", async () => {
        await open();
        expect(heading()).toBe("先选几个方向");
        expect(texts(".choose-piece > :first-child b")).toEqual(names);
        expect(dyed()).toEqual([]);
        expect(button(START)?.disabled).toBe(true);
        expect(build).not.toHaveBeenCalled();
    });

    it("点一块就染上，再点一次褪掉，写明选了几个", async () => {
        await open();
        pick(first, third);
        expect(dyed()).toEqual([first, third]);
        expect($(".choose-bar p")?.textContent).toBe("已选2个");
        pick(first);
        expect(dyed()).toEqual([third]);
        expect(button(START)?.disabled).toBe(false);
        expect(server.actions).toEqual([]);
    });

    it("选好就排，排的时候写着进度，排好换上这一期", async () => {
        await open();
        pick(third, first);
        desk.job = { ...running, stage: "正在查arXiv上的新论文" };
        await press(START);
        expect(server.actions).toEqual([
            { action: "add", name: third },
            { action: "add", name: first },
        ]);
        expect(build.mock.calls).toEqual([[{ mode: "local" }]]);
        expect(heading()).toBe("正在编排第一期");
        expect($(".today-progress")?.textContent).toContain(
            "正在查arXiv上的新论文",
        );
        expect(dyed()).toEqual([first, third]);
        pick(second);
        expect(dyed()).toEqual([first, third]);
        desk.job = idle;
        desk.file(edition(1));
        await vi.waitFor(() => expect(texts(".story h2")).toHaveLength(3), {
            timeout: 4000,
        });
        expect($(".choose")).toBeUndefined();
        expect(document.activeElement?.className).toBe("story-open");
    });

    it("加的先后照着颜色排，后端分到的就是眼前染上的", async () => {
        await open();
        pick(first, second, third);
        // 让出来的那种颜色给了后选的
        pick(second);
        pick(names[3]);
        await press(START);
        expect(server.actions.map(({ name }) => name)).toEqual([
            first,
            names[3],
            third,
        ]);
    });

    it("不进撤销，这一页自己能改", async () => {
        await open();
        pick(first);
        await press(START);
        expect(canUndo()).toBe(false);
    });

    it("没写成时留在原处说明原因，选的还在", async () => {
        await open();
        server.edit.mockRejectedValueOnce(new Error("连不上"));
        pick(first);
        await press(START);
        expect(toasts()).toEqual(["连不上"]);
        expect(heading()).toBe("先选几个方向");
        expect(dyed()).toEqual([first]);
        expect(build).not.toHaveBeenCalled();
    });

    it("论文库里有几篇、只是还排不出来时，说明还差什么", async () => {
        await library(1);
        await open();
        expect(build).toHaveBeenCalledTimes(1);
        expect(heading()).toBe("论文还少，先选几个方向");
    });
});

describe("跳过", () => {
    it("跳过以后请人放进几篇，记得住，也还能回来选", async () => {
        await open();
        await press("先跳过");
        expect(heading()).toBe("今日从你的论文库出发");
        expect(button("翻译一篇论文")).toBeDefined();
        await reopen();
        expect(heading()).toBe("今日从你的论文库出发");
        await press("选几个方向");
        expect(heading()).toBe("先选几个方向");
    });

    it("还不知道关注了哪些时先不问，也不留空白", async () => {
        server.read.mockRejectedValue(new Error("断了"));
        await open();
        expect($(".choose")).toBeUndefined();
        expect(heading()).toBe("今日从你的论文库出发");
        expect(button("选几个方向")).toBeUndefined();
    });
});

describe("没有查到论文", () => {
    beforeEach(() => {
        server = directionServer([
            theme("own", { name: second, queries: ["reasoning"], hue: 45 }),
        ]);
    });

    it("多半是没有联网，照实说，连上了再试一次就排", async () => {
        await open();
        expect(heading()).toBe("没有查到新论文");
        expect($(".today-plaque p")?.textContent).toContain("没有联网");
        desk.job = running;
        await press("再试一次");
        expect(build.mock.calls).toEqual([[{ mode: "local" }]]);
        expect(heading()).toBe("正在编排第一期");
        desk.job = idle;
        desk.file(edition(1));
        await vi.waitFor(() => expect(texts(".story h2")).toHaveLength(3), {
            timeout: 4000,
        });
    });

    it("改选方向时，原来选的还染着，去掉的不再关注", async () => {
        await open();
        await press("改选方向");
        expect(dyed()).toEqual([second]);
        pick(second, third);
        await press(START);
        expect(server.actions).toEqual([
            { action: "remove", theme_id: "own" },
            { action: "add", name: third },
        ]);
    });
});
