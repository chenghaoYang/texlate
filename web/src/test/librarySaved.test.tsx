// @vitest-environment jsdom
// 论文库里的「稍后读」：还没收进来的论文和库里的并排，能看、能翻译，也能移出去。
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type PaperCard } from "../api/client";
import { closePeek, peek } from "../explore/papers";
import { sort } from "../library/view";
import { takePapers } from "../shell/inbox";
import { redo, undo } from "../stores/undo";
import { filed, group } from "./_librarykit";
import {
    $$,
    cargo,
    choose,
    click,
    doubleClick,
    drag,
    here,
    item,
    lastToast,
    listed,
    menuGroups,
    openLibrary,
    picked,
    press,
    rightClick,
    text,
    type,
} from "./_librarypage";
import { card } from "./_papers";
import { flush } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
afterEach(() => {
    closePeek();
    vi.restoreAllMocks();
});

const outside = (id: string, over: Partial<PaperCard> = {}): PaperCard =>
    card(`arxiv:${id}`, {
        arxiv_id: id,
        title: `Paper ${id}`,
        published: "2026-11-20",
        ...over,
    });
const video = outside("2611.00001", {
    title: "Video Diffusion",
    title_zh: "视频扩散",
    authors: ["Lin"],
});
const agents = outside("2611.00002", { title: "Agents", published: "" });
const mine = card("task:mine", { task_id: "mine", arxiv_id: "2612.00001" });

const chips = () => $$(".lib-chip").map(text);
const later = () => choose(chips().find((name) => name.startsWith("稍后读"))!);
/** 库里两篇，其中一篇存过；另外存着两篇没收进来的 */
const open = async (over: Partial<Parameters<typeof openLibrary>[0]> = {}) => {
    const app = await openLibrary({
        tasks: { mine: { arxiv_id: "2612.00001" }, other: {} },
        saved: [video, mine, agents],
        ...over,
    });
    return app;
};

describe("在清单里", () => {
    it("平时不列，看「稍后读」时与库里的按存入先后排在一起，数字也算上", async () => {
        await open();
        expect(listed().sort()).toEqual(["mine", "other"]);
        expect(chips()).toEqual(["未读2", "稍后读3"]);
        await later();
        expect(listed()).toEqual([video.key, "mine", agents.key]);
        // 它们没有状态，再加一个状态就只剩库里的
        await choose("未读2");
        expect(listed()).toEqual(["mine"]);
    });

    it("封面和列表都写明未收入，封面用剪纸", async () => {
        await open();
        await later();
        const note = (key: string) =>
            text(item(key).querySelector(".lib-cover-note > span"));
        expect(note(video.key)).toBe("未收入 · 2026 年 11 月");
        expect(note(agents.key)).toBe("未收入");
        expect(item(video.key).querySelector("img")).toBeNull();
        expect(item(video.key).getAttribute("aria-label")).toBe(
            "视频扩散，未收入",
        );

        await choose("列表");
        const cell = (css: string) =>
            text(item(video.key).querySelector(`.lib-row-${css}`));
        expect(cell("text")).toBe("视频扩散Video Diffusion");
        expect(cell("date")).toBe("2026.11");
        expect(cell("state")).toBe("未收入");
    });

    it("换别的排法时，它们没有的那一项排在最后", async () => {
        await open({
            groups: [group("g1", "视频理解")],
            tasks: {
                mine: { arxiv_id: "2612.00001", paper: filed("g1") },
                other: {},
            },
        });
        await later();
        expect(text($$(".lib-sort")[0])).toBe("最近存入");
        sort.set("group");
        await flush();
        expect($$(".lib-section-head").map(text)).toEqual([
            "视频理解1",
            "未收入2",
        ]);
        sort.set("published");
        await flush();
        expect($$(".lib-section-head").map(text)).toEqual([
            "2026 年 12 月1",
            "2026 年 11 月1",
            "时间不详1",
        ]);
        sort.set("read");
        await flush();
        expect(listed()).toEqual(["mine", video.key, agents.key]);
    });

    it("译名、原题、作者和编号都搜得到", async () => {
        await open();
        await later();
        for (const word of ["扩散", "diffusion", "lin", "2611.00001"]) {
            await type(".ui-search input", word);
            expect(listed()).toEqual([video.key]);
        }
    });

    it("在库里的和删掉的都不另列一份", async () => {
        const known = ["2612.1", "2612.2", "2612.3"].map((id) => outside(id));
        await openLibrary({
            tasks: {
                running: { arxiv_id: "2612.1v2", status: "translating" },
                broken: {
                    arxiv_id: "2612.2",
                    status: "fault",
                    published_rev: 0,
                },
                gone: { arxiv_id: "2612.3" },
            },
            saved: [...known, video],
            gone: ["gone"],
        });
        await later();
        expect(listed()).toEqual(["running", "broken", video.key]);
    });

    it("论文库空着时指向存过的，点了就列出来，再点标签回到空的样子", async () => {
        await openLibrary({ tasks: {}, saved: [video] });
        const empty = () => text($$(".today-plaque")[0]);
        expect(empty()).toContain("存下的1篇在「稍后读」里");
        expect(chips()).toEqual([]);
        await choose("看看稍后读");
        expect(listed()).toEqual([video.key]);
        await later();
        expect(listed()).toEqual([]);
        expect(empty()).toContain("论文库还是空的");
    });

    it("看某一组时没有它们", async () => {
        await open({
            groups: [group("g1", "视频理解")],
            tasks: { mine: { arxiv_id: "2612.00001", paper: filed("g1") } },
            at: "#/tasks?group=g1",
        });
        expect(chips()).toEqual(["未读1", "稍后读1"]);
    });
});

describe("能做的事", () => {
    it("双击、空格和回车都是速览，方向键在两种论文之间走", async () => {
        await open();
        await later();
        doubleClick(item(video.key));
        expect(peek()?.paper).toEqual(video);
        closePeek();
        click(video.key);
        for (const key of ["Enter", " "]) {
            press(key);
            expect(peek()?.paper).toEqual(video);
            if (key === "Enter") closePeek();
        }
        expect(peek()!.step!("ArrowRight")?.paper.task_id).toBe("mine");
        expect(peek()!.step!("ArrowRight")?.paper).toEqual(agents);
        expect(picked()).toEqual([agents.key]);
    });

    it("右键能翻译、提问和移出；归类、已读与删除要有译本，不列", async () => {
        await open();
        await later();
        rightClick(video.key);
        expect(menuGroups()).toEqual([
            ["速览", "翻译", "就这篇提问"],
            ["移出稍后读"],
            ["复制链接", "复制引用"],
        ]);
        press("Escape");
        // 和库里的一起选中，只剩都能做的
        click("mine", { metaKey: true });
        expect(picked()).toHaveLength(2);
        rightClick("mine");
        expect(menuGroups()).toEqual([
            ["翻译未收入的 1 篇", "对比这 2 篇", "就这 2 篇提问"],
            ["移出稍后读"],
            ["复制 2 个链接", "复制 2 篇的引用"],
        ]);
    });

    it("提问带着它们的键", async () => {
        await open();
        await later();
        click(video.key);
        click("mine", { metaKey: true });
        await choose("提问");
        expect(here()).toMatchObject({
            page: "ask",
            scope: [video.key, "task:mine"],
        });
    });

    it("翻译只是去翻译页把它们摆好，不替人开始", async () => {
        const start = vi.spyOn(api, "translate");
        const handed = () => takePapers().map(({ key }) => key);
        await open();
        await later();
        rightClick(video.key);
        await choose("翻译");
        expect(here()).toEqual({ page: "home" });
        expect(handed()).toEqual([video.key]);

        await open();
        await later();
        click(video.key);
        click(agents.key, { metaKey: true });
        await choose("翻译");
        expect(here()).toEqual({ page: "home" });
        expect(handed()).toEqual([video.key, agents.key]);
        expect(start).not.toHaveBeenCalled();
    });

    it("S 和删除键都是移出，马上不见；撤销后回来并亮一下，重做又不见", async () => {
        const { saved } = await open();
        await later();
        for (const key of ["s", "Backspace"]) {
            click(agents.key);
            press(key);
            expect(listed()).toEqual([video.key, "mine"]);
            expect(lastToast()).toBe("《Agents》移出稍后读");
            await flush();
            expect(saved()).toEqual([video.key, "task:mine"]);
            undo();
            expect(listed()).toContain(agents.key);
            expect(item(agents.key).dataset.flash).toBe("");
            await flush();
            expect(saved()).toContain(agents.key);
        }
        redo();
        expect(listed()).not.toContain(agents.key);
        await flush();
    });

    it("几篇没收入的一起按删除键也是移出；和库里的混在一起时不动", async () => {
        const { saved, trashed } = await open();
        await later();
        click(video.key);
        click("mine", { metaKey: true });
        press("Backspace");
        press("Backspace", { metaKey: true });
        press("e");
        await flush();
        expect(saved()).toHaveLength(3);
        expect(trashed.size).toBe(0);
        click("mine", { metaKey: true });
        click(agents.key, { metaKey: true });
        press("Backspace", { metaKey: true });
        await flush();
        expect(saved()).toEqual(["task:mine"]);
        expect(lastToast()).toBe("2 篇移出稍后读");
    });

    it("拖到分组上，说明要先翻译", async () => {
        await open({ groups: [group("g1", "视频理解")] });
        await later();
        const data = cargo();
        drag(item(video.key), "dragstart", data);
        const row = $$(".side-group.hued")[0];
        drag(row, "dragover", data);
        drag(row, "drop", data);
        await flush();
        expect(lastToast()).toBe("还没有收入论文库的论文不能分组，先翻译它");
    });
});
