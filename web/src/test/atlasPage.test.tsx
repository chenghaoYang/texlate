// @vitest-environment jsdom
// 星图页：还没有图时自己去画，画不成说明原因；图重画以后接着看；没有 WebGL 时给列表。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    api,
    ApiError,
    type Atlas,
    type AtlasState,
    type TaskSnapshot,
} from "../api/client";
import { reportUnreachable } from "../api/reach";
import AtlasPage from "../explore/atlas/AtlasPage";
import { loadShelf } from "../library/shelf";
import { resetRouterForTest, route } from "../router";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { bindCommandKeys } from "../ui/commands";
import { MenuHost } from "../ui/menu";
import { atlasOf } from "./_atlas";
import { pass, press, pretendScreen, written } from "./_atlasDesk";
import { filed, group, libraryServer } from "./_librarykit";
import { snap } from "./_taskkit";
import { mountToBody, unmountLast } from "./helpers";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

const idle = { status: "idle", stage: "", progress: 0, error: "" } as const;
const state = (
    atlas: Atlas | null,
    job: Partial<AtlasState["job"]> = {},
): AtlasState => ({ atlas, job: { ...idle, ...job } });
const drawing = (stage: string) =>
    state(null, { status: "running", stage, progress: 0.4 });

const $ = <T extends HTMLElement = HTMLElement>(css: string) =>
    document.querySelector<T>(css) ?? undefined;
const text = (css: string) => $(css)?.textContent.replaceAll("\u200b", "");
const button = (name: string) =>
    [...document.querySelectorAll<HTMLElement>("button, a")].find(
        (el) => (el.getAttribute("aria-label") ?? el.textContent) === name,
    );

interface Given {
    /** 接口现在的答复，可以中途改；给出错误时读取失败 */
    now: AtlasState | Error;
    /** 答复要等多久，毫秒 */
    wait?: number;
    /** 对“重新计算”的答复，缺省是开始读取论文 */
    answer?: AtlasState | Error;
    /** 键为任务 ID，缺省一篇译好的 */
    tasks?: Record<string, Partial<TaskSnapshot>>;
    webgl?: boolean;
}

/** 打开星图页；返回的 server 可以中途改，决定接口之后怎么答复 */
async function open({
    now,
    wait = 0,
    answer = drawing("读取论文"),
    tasks = { 甲: {} },
    webgl = true,
}: Given) {
    pretendScreen(webgl);
    const server = { now, answer };
    const rows = Object.entries(tasks).map(([id, over]) =>
        snap(id, { published_rev: 1, ...over }),
    );
    const reply = async (it: AtlasState | Error) => {
        if (wait) await new Promise((done) => setTimeout(done, wait));
        if (it instanceof Error) throw it;
        return structuredClone(it);
    };
    const read = vi
        .spyOn(api, "atlas")
        .mockImplementation(() => reply(server.now));
    const build = vi.spyOn(api, "editAtlas").mockImplementation(() => {
        if (!(server.answer instanceof Error)) server.now = server.answer;
        return reply(server.answer);
    });
    vi.spyOn(api, "tasks").mockImplementation(() =>
        Promise.resolve(structuredClone(rows)),
    );
    const library = libraryServer({
        groups: [group("推理", "推理")],
        papers: Object.fromEntries(
            rows.map((row) => [row.task_id, filed(null)]),
        ),
    });
    window.location.hash = "#/atlas";
    resetRouterForTest();
    await taskStore.refresh();
    mountToBody(() => {
        bindCommandKeys();
        return (
            <>
                <AtlasPage />
                <MenuHost />
            </>
        );
    });
    await pass(300);
    return { server, read, build, rows, library };
}

beforeEach(() => {
    HTMLElement.prototype.showPopover ??= () => {};
    HTMLElement.prototype.hidePopover ??= () => {};
});
afterEach(() => {
    toast.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("还没有图", () => {
    it("有论文就自己去画，说正在做哪一步，画好换成地图；只请求一次", async () => {
        const { server, build } = await open({ now: state(null) });
        expect(build).toHaveBeenCalledExactlyOnceWith({ action: "refresh" });
        expect(text(".atlas")).toContain("读取论文");
        expect(button("再试一次")).toBeUndefined();
        server.now = drawing("比对参考文献");
        await pass(1100);
        expect(text(".atlas")).toContain("比对参考文献");
        server.now = state(atlasOf(18));
        await pass(1500);
        expect($(".atlas-map")).toBeDefined();
        expect(text(".atlas-title")).toContain("18 篇论文");
        expect(build).toHaveBeenCalledTimes(1);
    });

    it("别处已经在画，就等着，不再请求", async () => {
        const { build } = await open({ now: drawing("读取论文") });
        await pass(2500);
        expect(build).not.toHaveBeenCalled();
        expect($(".atlas")?.getAttribute("aria-busy")).toBe("true");
    });

    it("没有画成时说明原因，点了再试才重来", async () => {
        const { build } = await open({
            now: state(null, { status: "error", error: "磁盘空间不足。" }),
        });
        expect(text(".atlas")).toContain("磁盘空间不足。");
        await pass(5000);
        expect(build).not.toHaveBeenCalled();
        button("再试一次")!.click();
        await pass(100);
        expect(build).toHaveBeenCalledTimes(1);
        expect(text(".atlas")).toContain("读取论文");
        expect(button("再试一次")).toBeUndefined();
    });

    it("自己去画的那次请求没有成功，说明原因，不会一直重试", async () => {
        const { build } = await open({
            now: state(null),
            answer: new ApiError(409, "后台正忙"),
        });
        await pass(6000);
        expect(text(".atlas")).toContain("后台正忙");
        expect(button("再试一次")).toBeDefined();
        expect(build).toHaveBeenCalledTimes(1);
    });

    it("一篇论文都没有时请人添加，不去计算", async () => {
        const { build } = await open({ now: state(null), tasks: {} });
        expect(button("添加论文")?.getAttribute("href")).toBe("#/");
        expect(build).not.toHaveBeenCalled();
    });

    it("第一篇还在译就等它，译好以后自己画", async () => {
        const { rows, build } = await open({
            now: state(null),
            tasks: { 甲: { status: "translating" } },
        });
        expect(text(".atlas")).toContain("等第一篇论文译好");
        expect(build).not.toHaveBeenCalled();
        Object.assign(rows[0], { status: "done", progress: 100 });
        await taskStore.refresh();
        await pass(100);
        expect(build).toHaveBeenCalledTimes(1);
    });

    it("接口连不上时用自己的话说，不照抄浏览器的英文；再试一次，或者等服务恢复，就回来", async () => {
        for (const back of [
            () => button("再试一次")!.click(),
            () => {
                const fetch = vi.fn().mockRejectedValueOnce(new TypeError());
                fetch.mockResolvedValue(new Response());
                vi.stubGlobal("fetch", fetch);
                void reportUnreachable();
            },
        ]) {
            // 上一次看过的图会留着；论文库空了，就一张也不留
            await open({ now: state(null), tasks: {} });
            unmountLast();
            const { server, build } = await open({
                now: new TypeError("Load failed"),
            });
            expect(text(".atlas")).toContain("连不上TeXlate服务");
            expect(text(".atlas")).not.toContain("Load failed");
            expect(build).not.toHaveBeenCalled();
            server.now = state(atlasOf(5));
            back();
            await pass(1000);
            expect($(".atlas-map")).toBeDefined();
            unmountLast();
        }
    });

    it("服务说明了为什么读不了，就照着说", async () => {
        await open({ now: state(null), tasks: {} });
        unmountLast();
        await open({ now: new ApiError(500, "数据库被占用了。") });
        expect(text(".atlas")).toContain("数据库被占用了。");
    });
});

it("几百篇要分好几帧才整理得完：这期间说正在画，不当成没有图再去请求", async () => {
    await open({ now: state(null), tasks: {} });
    unmountLast();
    const { build } = await open({ now: state(atlasOf(18)), wait: 500 });
    // 每看一次钟就过去一帧那么久，一帧只做得了一步
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 16));
    await pass(210);
    expect($(".atlas-map")).toBeUndefined();
    expect($(".atlas")?.getAttribute("aria-busy")).toBe("true");
    await pass(200);
    expect(text(".atlas-title")).toContain("18 篇论文");
    expect(build).not.toHaveBeenCalled();
});

describe("已经有图", () => {
    it("后台重画没成时，图还在，只提示一句", async () => {
        const { server } = await open({
            now: state(atlasOf(18)),
            answer: state(atlasOf(18), { status: "running", stage: "重画" }),
        });
        button("更多")!.click();
        await pass(50);
        button("重新计算")!.click();
        await pass(100);
        expect(text(".atlas-title")).toContain("重画");
        server.now = state(atlasOf(18), {
            status: "error",
            error: "读不到参考文献。",
        });
        await pass(1200);
        expect($(".atlas-map")).toBeDefined();
        expect(toast.toasts().at(-1)?.text).toBe("读不到参考文献。");
    });

    it("没重画成的原因只提示一次，离开再回来不重复；再失败时照样提示", async () => {
        const err = vi.spyOn(toast, "err");
        const failed = state(atlasOf(18), {
            status: "error",
            error: "磁盘满了。",
        });
        await open({ now: failed });
        expect(err.mock.calls).toEqual([["磁盘满了。"]]);
        unmountLast();
        const { server } = await open({
            now: failed,
            answer: state(atlasOf(18), { status: "running", stage: "重画" }),
        });
        expect(err).toHaveBeenCalledTimes(1);
        button("更多")!.click();
        await pass(50);
        button("重新计算")!.click();
        await pass(100);
        server.now = failed;
        await pass(1200);
        expect(err).toHaveBeenCalledTimes(2);
    });

    it("读取中断开了连接，图留着，自己再连", async () => {
        const { server, read } = await open({
            now: state(atlasOf(18), { status: "running", stage: "重画" }),
        });
        server.now = new Error("断开了");
        await pass(1100);
        expect($(".atlas-map")).toBeDefined();
        const calls = read.mock.calls.length;
        server.now = state(atlasOf(18));
        await pass(4200);
        expect(read.mock.calls.length).toBeGreaterThan(calls);
        expect(text(".atlas-title")).toContain("18 篇论文");
    });

    it("换了分组就去取新图，连着改几次只取一次", async () => {
        const { read, library } = await open({ now: state(atlasOf(18)) });
        const calls = read.mock.calls.length;
        for (const name of ["推理模型", "推理与搜索"]) {
            library.data.groups = [group("推理", name)];
            await loadShelf();
            await pass(100);
        }
        expect(read.mock.calls.length).toBe(calls);
        await pass(600);
        expect(read.mock.calls.length).toBe(calls + 1);
        await pass(3000);
        expect(read.mock.calls.length).toBe(calls + 1);
    });
});

/** 同一批论文，换个样子再来一张 */
const redrawn = (atlas: Atlas): Atlas => ({
    ...structuredClone(atlas),
    built_at: atlas.built_at + 1,
    nodes: atlas.nodes.map((node) => ({ ...node, x: node.x + 0.4 })),
});

describe("离开再回来", () => {
    const visit = async (now: AtlasState | Error) => {
        unmountLast();
        return open({ now, wait: 500 });
    };

    it("上次的图马上就在，不等接口；读到的还是那一版就不重画", async () => {
        await open({ now: state(atlasOf(18)) });
        const { read } = await visit(state(atlasOf(18)));
        const map = $(".atlas-map");
        expect(map).toBeDefined();
        await pass(500);
        await expect(read.mock.results[0].value).resolves.toBeDefined();
        expect($(".atlas-map")).toBe(map);
    });

    it("这期间论文库变了，就换成新的一张", async () => {
        const atlas = atlasOf(18);
        await open({ now: state(atlas) });
        const { nodes, ...rest } = redrawn(atlas);
        await visit(state({ ...rest, nodes: nodes.slice(1) }));
        expect(text(".atlas-title")).toContain("18 篇论文");
        await pass(500);
        expect(text(".atlas-title")).toContain("17 篇论文");
    });

    it("接口连不上也照样能看，自己再连", async () => {
        await open({ now: state(atlasOf(18)) });
        const { read } = await visit(new Error("连不上"));
        await pass(500);
        expect($(".atlas-map")).toBeDefined();
        const calls = read.mock.calls.length;
        await pass(4200);
        expect(read.mock.calls.length).toBeGreaterThan(calls);
    });

    it("论文库清空以后，不再给出从前的图", async () => {
        await open({ now: state(atlasOf(18)) });
        await visit(state(null));
        await pass(500);
        expect($(".atlas-map")).toBeUndefined();
        await visit(state(null));
        expect($(".atlas-map")).toBeUndefined();
    });
});

describe("图重画以后", () => {
    it("仍选中原来那一篇，正在找的词和光标都还在", async () => {
        const atlas = atlasOf(18);
        const { server } = await open({
            now: state(atlas, { status: "running", stage: "重画" }),
        });
        const { key } = atlas.nodes[3];
        window.location.hash = `#/atlas?focus=${encodeURIComponent(key)}`;
        window.dispatchEvent(new HashChangeEvent("hashchange"));
        await pass();
        const title = text(".atlas-panel h2");
        expect(title).toBeTruthy();
        const field = $<HTMLInputElement>(".atlas-finder input")!;
        field.focus();
        field.value = "搜索";
        field.dispatchEvent(new InputEvent("input", { bubbles: true }));
        server.now = state(redrawn(atlas));
        await pass(1500);
        expect($(".atlas-finder input")).not.toBe(field);
        expect(text(".atlas-panel h2")).toBe(title);
        expect($<HTMLInputElement>(".atlas-finder input")!.value).toBe("搜索");
        expect(document.activeElement).toBe($(".atlas-finder input"));
    });

    it("作业进度变了、内容没变时，不重新画", async () => {
        const { server } = await open({
            now: state(atlasOf(18), { status: "running", stage: "读取论文" }),
        });
        const map = $(".atlas-map");
        server.now = state(atlasOf(18), { status: "running", stage: "标注" });
        await pass(1100);
        expect(text(".atlas-title")).toContain("标注");
        expect($(".atlas-map")).toBe(map);
    });
});

describe("没有 WebGL", () => {
    const rows = () => [
        ...document.querySelectorAll<HTMLElement>("[role=option]"),
    ];

    it("给出内容相同的列表，按方向分组，能用键盘选、能打开", async () => {
        const atlas = atlasOf(18);
        await open({ now: state(atlas), webgl: false });
        expect($(".atlas-map")).toBeUndefined();
        expect(rows()).toHaveLength(18);
        const groups = [...document.querySelectorAll("[role=listbox]")].map(
            (el) => el.getAttribute("aria-label"),
        );
        for (const { name } of atlas.clusters) expect(groups).toContain(name);
        // 没有地图可换，也就没有切换按钮
        expect(button("地图")).toBeUndefined();
        rows()[0].focus();
        await press("ArrowDown");
        await press("ArrowDown");
        expect(document.activeElement).toBe(rows()[1]);
        expect(rows()[1].getAttribute("aria-selected")).toBe("true");
        await press("ArrowDown", { shiftKey: true });
        expect(
            rows().filter((row) => row.ariaSelected === "true"),
        ).toHaveLength(2);
    });

    it("↩ 打开选中的库内论文", async () => {
        const atlas = atlasOf(18);
        await open({ now: state(atlas), webgl: false });
        const own = atlas.nodes.find(({ kind }) => kind === "library")!;
        window.location.hash = `#/atlas?focus=${encodeURIComponent(own.key)}`;
        window.dispatchEvent(new HashChangeEvent("hashchange"));
        await pass();
        await press("Enter");
        expect(route()).toMatchObject({
            page: "reader",
            taskId: atlas.papers[own.key].task_id,
        });
    });
});

it("地图与列表按 L 互换，选中的东西不变", async () => {
    const atlas = atlasOf(18);
    await open({ now: state(atlas) });
    $(".atlas-map")!.focus();
    await press("ArrowRight");
    const title = text(".atlas-panel h2");
    expect(written().length).toBeGreaterThan(0);
    await press("L");
    expect($(".atlas-map")).toBeUndefined();
    expect(text("[role=option][aria-selected=true] b")).toBe(title);
    await press("L");
    expect($(".atlas-map")).toBeDefined();
    expect(text(".atlas-panel h2")).toBe(title);
});
