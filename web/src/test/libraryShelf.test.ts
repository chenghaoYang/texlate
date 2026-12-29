// @vitest-environment jsdom
// 分组与已读：先上屏再写入，做得到的都能撤销，撤销后与原来一模一样。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError, api } from "../api/client";
import { createRoot } from "solid-js";
import { cardOf } from "../library/card";
import { entryOf } from "../library/entries";
import {
    arrangeGroups,
    createGroup,
    deleteGroup,
    dismissSuggestion,
    markRead,
    moveTo,
    recolorGroup,
    renameGroup,
} from "../library/filing";
import { keepShelfFresh, loadShelf, shelf } from "../library/shelf";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { canUndo, redo, undo } from "../stores/undo";
import { filed, group, libraryServer, paper } from "./_librarykit";
import { flush, snap } from "./_taskkit";

const place = { page: 9, fraction: 0.4, section: "方法" };
let server: ReturnType<typeof libraryServer>;

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

beforeEach(async () => {
    server = libraryServer({
        groups: [group("g1", "视频理解"), group("g2", "强化学习", 45)],
        papers: {
            a: filed("g1", { title_zh: "图像优先视频编码" }),
            b: filed(null),
            c: paper({
                suggestion: { name: "强化学习", group_id: "g2", reason: "" },
            }),
            d: filed("g2", { place }),
        },
    });
    for (const id of ["a", "b", "c", "d"])
        taskStore.upsert(snap(id, { title: id.toUpperCase() }));
    await loadShelf();
});
afterEach(() => vi.restoreAllMocks());

const state = () => structuredClone(JSON.parse(JSON.stringify(shelf)));
const lastToast = () => toast.toasts().at(-1)?.text;
/** 做一步，再撤销、重做、撤销，每次都与应有的样子比对 */
async function roundTrip(act: () => Promise<boolean>) {
    const before = state();
    expect(await act()).toBe(true);
    const after = state();
    expect(after).not.toEqual(before);
    undo();
    await flush();
    expect(state()).toEqual(before);
    redo();
    await flush();
    expect(state()).toEqual(after);
    undo();
    await flush();
    expect(state()).toEqual(before);
}

it("几篇一起移组，撤销后各回各的分组，没归过类的仍会得到建议", async () => {
    await roundTrip(() => moveTo(["a", "b", "c"], "g2"));
    expect(shelf.papers.c.suggestion?.name).toBe("强化学习");
});

it("没有首页图时封面用题目定的图案，颜色跟着所在的分组", () => {
    const art = { motif: "orbit", hue: 295, seed: 7 } as const;
    const colorIn = (id: string) => {
        const row = { ...taskStore.task(id)!, art };
        return cardOf(entryOf(row, shelf.papers[id])).art;
    };
    expect(colorIn("d")).toEqual({ ...art, hue: 45 });
    expect(colorIn("b")).toEqual(art);
});

it("提示写明是哪一篇、移到了哪里", async () => {
    await moveTo(["a"], "g2");
    expect(lastToast()).toBe("《图像优先视频编码》移到「强化学习」");
    await moveTo(["a", "b"], null);
    expect(lastToast()).toBe("2 篇移出分组");
});

it("删除分组后撤销，颜色、顺序和里面的论文都回来", async () => {
    await roundTrip(() => deleteGroup("g1"));
    expect(shelf.groups.map((item) => item.id)).toEqual(["g1", "g2"]);
});

it("新建、改名、换色、排序与忽略建议都能撤销", async () => {
    await roundTrip(() => createGroup("推理加速", ["a", "c"]));
    await roundTrip(() => renameGroup("g1", " 多模态 "));
    await roundTrip(() => recolorGroup("g1", 295));
    await roundTrip(() => arrangeGroups(["g2", "g1"]));
    await roundTrip(() => dismissSuggestion("c"));
});

it("读到一半的论文标为已读再撤销，仍停在原来读到的地方", async () => {
    await roundTrip(() => markRead(["a", "d"], true));
    expect(shelf.papers.d.place).toEqual(place);
});

it("写入失败时还原并说明原因，也不留下可撤销的一步", async () => {
    const before = state();
    server.edit.mockRejectedValueOnce(new ApiError(409, "同名分组已存在"));
    expect(await renameGroup("g1", "强化学习")).toBe(false);
    await flush();
    expect(state()).toEqual(before);
    expect(lastToast()).toBe("同名分组已存在");
    expect(canUndo()).toBe(false);
});

it("接连改动时，先到的旧结果不会盖住后来的改动", async () => {
    const answers: (() => void)[] = [];
    const real = server.edit.getMockImplementation()!;
    server.edit.mockImplementation(async (action) => {
        const next = await real(action);
        await new Promise<void>((done) => answers.push(done));
        return next;
    });
    const first = moveTo(["a"], "g2");
    const second = moveTo(["b"], "g1");
    expect(shelf.papers.b.group_id).toBe("g1");
    await flush();
    answers.shift()!();
    await first;
    expect(shelf.papers.b.group_id).toBe("g1");
    await flush();
    answers.shift()!();
    await second;
    expect(server.edits.map((action) => action.task_ids)).toEqual([
        ["a"],
        ["b"],
    ]);
    expect(api.library).toHaveBeenCalledTimes(1);
});

it("没读到会自己再读，读到为止，期间分组不消失", async () => {
    vi.useFakeTimers();
    const load = server.read.getMockImplementation()!;
    server.read.mockRejectedValue(new DOMException("超时", "TimeoutError"));
    await loadShelf();
    expect(shelf.failed).toBe(true);
    expect(shelf.groups).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(12_000);
    server.read.mockImplementation(load);
    server.data.groups.push(group("g3", "推理加速"));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(shelf.failed).toBe(false);
    expect(shelf.groups).toHaveLength(3);
    const reads = server.read.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.read).toHaveBeenCalledTimes(reads);
    vi.useRealTimers();
});

it("第一次打开要逐篇整理：先用上已经好的，再接着读剩下的", async () => {
    server.read.mockClear();
    const { a, b, c, d } = server.data.papers;
    const answer = (papers: typeof server.data.papers, pending: number) =>
        Promise.resolve(
            structuredClone({ groups: server.data.groups, papers, pending }),
        );
    let more = () => {};
    server.read
        .mockImplementationOnce(() =>
            answer({ a: { ...a, title_zh: "" }, b, c, d }, 3),
        )
        .mockImplementationOnce(async () => {
            await new Promise<void>((go) => (more = go));
            return answer({ a, b, c, d }, 0);
        });
    const done = loadShelf();
    await flush();
    expect(shelf.pending).toBe(3);
    expect(shelf.papers.a.title_zh).toBe("");
    expect(shelf.papers.a.group_id).toBe("g1");
    more();
    await done;
    expect(shelf.pending).toBe(0);
    expect(shelf.papers.a.title_zh).toBe("图像优先视频编码");
    // 第一次不等，之后才等久一点
    expect(server.read.mock.calls).toEqual([[0], [2]]);
});

it("读到一半又改了归类，读到的旧样子不算数", async () => {
    const real = server.read.getMockImplementation()!;
    let release = () => {};
    server.read.mockImplementationOnce(async () => {
        const old = await real();
        await new Promise<void>((go) => (release = go));
        return old;
    });
    const reading = loadShelf();
    await flush();
    await moveTo(["a"], "g2");
    release();
    await reading;
    expect(shelf.papers.a.group_id).toBe("g2");
});

it("来了新译稿或放回论文时重新读取，进度变化与删除都不触发", async () => {
    const dispose = createRoot((end) => {
        keepShelfFresh();
        return end;
    });
    const rows = (...ids: string[]) =>
        ids.map((id) => snap(id, { published_rev: 1 }));
    const list = vi.spyOn(api, "tasks");
    const after = async (tasks: ReturnType<typeof rows>) => {
        server.read.mockClear();
        list.mockResolvedValue(tasks);
        await taskStore.refresh();
        await flush();
        return server.read.mock.calls.length;
    };
    await after(rows("a", "b"));
    expect(await after(rows("a", "b"))).toBe(0);
    expect(await after([...rows("a"), snap("b", { published_rev: 2 })])).toBe(
        1,
    );
    expect(await after(rows("a"))).toBe(0);
    expect(await after(rows("a", "b"))).toBe(1);
    dispose();
});
