// @vitest-environment jsdom
// 研究方向：改动立刻上屏，写入依次送出，每一步都能撤销，没写成时回到服务端的样子。
import { beforeEach, expect, it, vi } from "vitest";
import {
    directionCalled,
    edited,
    follow,
    followAll,
    interests,
    loadDirections,
    mute,
    nameOf,
    pin,
    rename,
    resetDirections,
    settle,
    unfollow,
    unweigh,
    weigh,
} from "../explore/interests/directions";
import { loadShelf, resetShelf } from "../library/shelf";
import { toast } from "../stores/toastStore";
import { canUndo, clearUndo, redo, undo } from "../stores/undo";
import { directionServer, theme } from "./_directionkit";
import { group, libraryServer } from "./_librarykit";
import { flush } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

let server: ReturnType<typeof directionServer>;
const names = () => interests.list.map(({ name }) => name);
const toasts = () => toast.toasts().map(({ text }) => text);

beforeEach(async () => {
    vi.restoreAllMocks();
    resetDirections();
    resetShelf();
    clearUndo();
    toast.clear();
    server = directionServer([
        theme("g1", { name: "视频理解", weight: 0.9, hue: 255 }),
        theme("g2", { name: "强化学习", weight: 0.4, hue: 45 }),
    ]);
    await loadDirections();
});

it("关注以后立刻出现，写成以后还是原来那一格", async () => {
    const done = follow("自博弈");
    await flush();
    expect(names()).toEqual(["视频理解", "自博弈", "强化学习"]);
    const row = directionCalled("自博弈");
    await done;
    expect(directionCalled("自博弈")).toBe(row);
    expect(row).toMatchObject({ id: "own-自博弈", key: "name:自博弈" });
    expect(toasts()).toEqual(["已关注「自博弈」"]);
});

it("新方向的颜色取用得最少的一种，与后端一致", async () => {
    let answer!: () => void;
    server.edit.mockReturnValueOnce(
        new Promise((_, reject) => (answer = () => reject(new Error("断了")))),
    );
    const done = follow("自博弈");
    await flush();
    expect(directionCalled("自博弈")?.hue).toBe(165);
    answer();
    await done;
});

it("还没写完就撤销，等写成了再按真正的编号移除", async () => {
    const done = follow("自博弈");
    await Promise.resolve();
    undo();
    expect(directionCalled("自博弈")).toBeUndefined();
    await done;
    await flush();
    expect(server.actions).toEqual([
        { action: "add", name: "自博弈" },
        { action: "remove", theme_id: "own-自博弈" },
    ]);
    expect(names()).toEqual(["视频理解", "强化学习"]);
    redo();
    await flush();
    expect(directionCalled("自博弈")?.id).toBe("own-自博弈");
});

it("没写成时撤下来，说明原因，也不留下撤销记录", async () => {
    server.edit.mockRejectedValueOnce(new Error("连不上"));
    expect(await follow("自博弈")).toBe(false);
    expect(names()).toEqual(["视频理解", "强化学习"]);
    expect(toasts()).toEqual(["连不上"]);
    expect(canUndo()).toBe(false);
});

it("已经在关注的不再加，大小写和空格不同也算同一个", async () => {
    await follow("KV cache");
    server.actions.length = 0;
    expect(await follow("kv Cache")).toBe(true);
    expect(server.actions).toEqual([]);
    expect(toasts().at(-1)).toBe("「KV cache」已经在你的方向里");
});

it("静音着的再关注一次就是恢复", async () => {
    await mute(directionCalled("强化学习")!);
    expect(directionCalled("强化学习")?.muted).toBe(true);
    await follow("强化学习");
    expect(directionCalled("强化学习")?.muted).toBe(false);
    expect(server.actions.at(-1)).toEqual({
        action: "unmute",
        theme_id: "g2",
    });
});

it("不再关注之后撤销，带着原来的设置回来", async () => {
    await unfollow(directionCalled("视频理解")!);
    expect(names()).toEqual(["强化学习"]);
    undo();
    expect(names()).toEqual(["视频理解", "强化学习"]);
    expect(directionCalled("视频理解")).toMatchObject({
        weight: 0.9,
        hue: 255,
    });
    await flush();
    expect(server.actions.at(-1)).toEqual({
        action: "add",
        name: "视频理解",
        theme_id: "g1",
    });
});

it("移除后又按名字加回来，再撤销和重做认的都是同一个", async () => {
    await follow("自博弈");
    await unfollow(directionCalled("自博弈")!);
    await follow("自博弈");
    expect(names()).toEqual(["视频理解", "自博弈", "强化学习"]);
    for (const step of [undo, undo, undo]) {
        step();
        await flush();
    }
    expect(names()).toEqual(["视频理解", "强化学习"]);
    for (const step of [redo, redo, redo]) {
        step();
        await flush();
    }
    expect(names()).toEqual(["视频理解", "自博弈", "强化学习"]);
});

it("一次选几个，撤销也是一步", async () => {
    await followAll(["智能体", "强化学习", "后训练"]);
    expect(names()).toEqual(["视频理解", "智能体", "后训练", "强化学习"]);
    expect(directionCalled("智能体")?.id).toBe("own-智能体");
    expect(directionCalled("后训练")?.id).toBe("own-后训练");
    expect(toasts()).toEqual(["已关注2个方向"]);
    undo();
    await flush();
    expect(names()).toEqual(["视频理解", "强化学习"]);
    expect(canUndo()).toBe(false);
});

it("一次定下来：该加的加，该去的去，静音的恢复，不在挑选范围里的不动", async () => {
    server.data.themes.push(theme("g3", { name: "扩散模型", muted: true }));
    await loadDirections();
    const wanted = ["扩散模型", "自博弈"];
    expect(await settle(wanted, [...wanted, "强化学习"])).toBe(true);
    expect(names()).toEqual(["视频理解", "自博弈", "扩散模型"]);
    expect(interests.list.some(({ muted }) => muted)).toBe(false);
    expect(canUndo()).toBe(false);
});

it("定下来时有一项没写成，说明原因，写成的留着", async () => {
    server.edit.mockRejectedValueOnce(new Error("连不上"));
    expect(await settle(["甲", "乙"], ["甲", "乙"])).toBe(false);
    await flush();
    expect(toasts()).toEqual(["连不上"]);
    expect(names()).toEqual(["视频理解", "乙", "强化学习"]);
});

it("还没读到过时先读一次再关注", async () => {
    resetDirections();
    await follow("视频理解");
    expect(server.actions).toEqual([]);
    expect(toasts()).toEqual(["「视频理解」已经在你的方向里"]);
});

it("重新读到的盖不住还没写完的改动", async () => {
    const reading = loadDirections();
    const done = follow("自博弈");
    await reading;
    expect(names()).toContain("自博弈");
    await done;
    expect(names()).toContain("自博弈");
});

it("没读到时留着原来的，并说明没有读到", async () => {
    server.read.mockRejectedValueOnce(new Error("断了"));
    await loadDirections();
    expect(interests).toMatchObject({ loaded: true, failed: true });
    expect(names()).toEqual(["视频理解", "强化学习"]);
    await loadDirections();
    expect(interests.failed).toBe(false);
});

it("每写成一次就说一声，没写成的不算", async () => {
    const before = edited();
    await follow("自博弈");
    server.edit.mockRejectedValueOnce(new Error("断了"));
    await follow("智能体");
    expect(edited()).toBe(before + 1);
});

/** 当前的权重，以及是不是自己定的 */
const weightOf = (name: string) => {
    const { weight, tuned } = directionCalled(name)!;
    return [weight, tuned];
};

it("自己定了权重，撤销后交还给论文库自动算", async () => {
    await weigh(directionCalled("强化学习")!, 0.95);
    expect(names()).toEqual(["强化学习", "视频理解"]);
    expect(weightOf("强化学习")).toEqual([0.95, true]);
    expect(toasts()).toEqual(["今日里多看「强化学习」"]);
    undo();
    expect(weightOf("强化学习")).toEqual([0.4, false]);
    await flush();
    expect(server.actions).toEqual([
        { action: "weight", weight: 0.95, theme_id: "g2" },
        { action: "weight", weight: null, theme_id: "g2" },
    ]);
});

it("连着调几下合成一步，撤销回到最初", async () => {
    const row = directionCalled("强化学习")!;
    await weigh(row, 0.45);
    await weigh(row, 0.5);
    await weigh(row, 0.55);
    undo();
    await flush();
    expect(weightOf("强化学习")).toEqual([0.4, false]);
    expect(canUndo()).toBe(false);
});

it("改回自动时，答复来之前先留在原处", async () => {
    await weigh(directionCalled("强化学习")!, 0.95);
    const done = unweigh(directionCalled("强化学习")!);
    expect(weightOf("强化学习")).toEqual([0.95, false]);
    await done;
    expect(weightOf("强化学习")).toEqual([0.4, false]);
});

it("静音着的抽出来就是恢复，撤销又回到静音", async () => {
    await mute(directionCalled("强化学习")!);
    await weigh(directionCalled("强化学习")!, 0.6);
    expect(directionCalled("强化学习")).toMatchObject({
        muted: false,
        weight: 0.6,
    });
    expect(toasts()).toEqual(["已恢复「强化学习」"]);
    undo();
    await flush();
    expect(directionCalled("强化学习")).toMatchObject({
        muted: true,
        weight: 0.4,
        tuned: false,
    });
});

it("固定的排到最前面，没有变化就不写", async () => {
    await pin(directionCalled("强化学习")!);
    expect(names()).toEqual(["强化学习", "视频理解"]);
    server.actions.length = 0;
    expect(await pin(directionCalled("强化学习")!)).toBe(true);
    expect(server.actions).toEqual([]);
    await pin(directionCalled("强化学习")!, false);
    expect(names()).toEqual(["视频理解", "强化学习"]);
});

it("改名时去掉两头的空格，空的和没变的不算", async () => {
    const row = directionCalled("强化学习")!;
    await rename(row, "  ");
    await rename(row, " 强化学习 ");
    expect(server.actions).toEqual([]);
    await rename(row, " 后训练 ");
    expect(names()).toEqual(["视频理解", "后训练"]);
    expect(toasts()).toEqual(["已改名为「后训练」"]);
    undo();
    await flush();
    expect(names()).toEqual(["视频理解", "强化学习"]);
});

it("不能和别的方向重名，只改大小写可以", async () => {
    expect(await rename(directionCalled("强化学习")!, "视频 理解")).toBe(false);
    expect(toasts()).toEqual(["已经有一个方向叫「视频理解」"]);
    await follow("kv cache");
    expect(await rename(directionCalled("kv cache")!, "KV Cache")).toBe(true);
    expect(names()).toContain("KV Cache");
});

it("由分组得来的方向改名，改的是那个分组，今日也跟着重读", async () => {
    const library = libraryServer({
        groups: [group("g2", "强化学习", 45)],
        papers: {},
    });
    await loadShelf();
    const before = edited();
    expect(await rename(directionCalled("强化学习")!, "后训练")).toBe(true);
    expect(library.edits).toEqual([
        expect.objectContaining({ action: "rename", name: "后训练" }),
    ]);
    expect(server.actions).toEqual([]);
    expect(nameOf(interests.list[1])).toBe("后训练");
    expect(edited()).toBe(before + 1);
});
