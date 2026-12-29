// @vitest-environment jsdom
// 分组与已读：先上屏再写入，做得到的都能撤销，撤销后与原来一模一样。
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError, api } from "../api/client";
import { cardOf } from "../library/card";
import { entryOf } from "../library/entries";
import {
    arrangeGroups,
    createGroup,
    deleteGroup,
    dismissSuggestion,
    loadShelf,
    markRead,
    moveTo,
    recolorGroup,
    renameGroup,
    shelf,
} from "../library/shelf";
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
