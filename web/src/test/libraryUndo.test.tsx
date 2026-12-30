// @vitest-environment jsdom
// 写得慢、断了线、连着按的时候：屏幕、撤销与服务端始终对得上。
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../api/client";
import {
    createGroup,
    deleteGroup,
    enrichPaper,
    markRead,
    moveTo,
} from "../library/filing";
import { loadShelf, shelf } from "../library/shelf";
import { erase, restore } from "../library/trash";
import { provideGlobalCommands } from "../shell/globals";
import { canRedo, canUndo, redo, undo } from "../stores/undo";
import { filed, group } from "./_librarykit";
import {
    $$,
    choose,
    click,
    lastToast,
    listed,
    openLibrary,
    press,
    text,
} from "./_librarypage";
import { mountToBody } from "./helpers";
import { flush } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const given = () => ({
    groups: [
        group("g1", "视频理解"),
        group("g2", "强化学习", 45),
        group("g3", "高效推理", 165),
    ],
    tasks: {
        a: { paper: filed("g1"), created_at: 3 },
        b: { paper: filed("g1"), created_at: 2 },
        c: { paper: filed("g2"), created_at: 1 },
    },
});
/** 等排着队的写入都写完 */
const settle = async () => {
    for (let i = 0; i < 15; i++) await flush();
};
/** 让一个接口从现在起按住答复不放，返回放行的办法。先到的先放 */
function hold<A extends unknown[], R>(mock: {
    getMockImplementation(): ((...args: A) => Promise<R>) | undefined;
    mockImplementation(run: (...args: A) => Promise<R>): unknown;
}) {
    const real = mock.getMockImplementation()!;
    const waiting: (() => void)[] = [];
    mock.mockImplementation(async (...args) => {
        await new Promise<void>((go) => waiting.push(go));
        return real(...args);
    });
    return async () => {
        mock.mockImplementation(real);
        for (const go of waiting) go();
        await settle();
    };
}
const remove = async (id: string) => {
    click(id);
    press("Backspace");
    await flush();
};

describe("还没写完就撤销", () => {
    it("撤的是刚才那一步，不是更早的一步", async () => {
        const { data, edit } = await openLibrary(given());
        await moveTo(["c"], "g1");
        const release = hold(edit);
        click("a");
        press("e");
        expect(shelf.papers.a.reading).toBe("finished");
        undo();
        expect(shelf.papers.a.reading).toBe("unopened");
        await release();
        expect(data.papers.a.reading).toBe("unopened");
        expect(data.papers.c.group_id).toBe("g1");
        expect(canUndo()).toBe(true);
    });

    it("连删两篇马上撤销，回来的是后删的那篇", async () => {
        const { trash, trashed } = await openLibrary(given());
        await remove("a");
        await settle();
        const release = hold(trash);
        await remove("b");
        expect(listed()).toEqual(["c"]);
        undo();
        expect(listed().sort()).toEqual(["b", "c"]);
        await release();
        expect([...trashed]).toEqual(["a"]);
        expect(listed().sort()).toEqual(["b", "c"]);
    });

    it("连按两次撤销，两步依次还原，各回各的分组", async () => {
        const { data, edits } = await openLibrary(given());
        await moveTo(["b"], "g2");
        await moveTo(["a", "b"], "g3");
        const before = edits.length;
        undo();
        undo();
        expect(shelf.papers.b.group_id).toBe("g1");
        await settle();
        expect(data.papers.a.group_id).toBe("g1");
        expect(data.papers.b.group_id).toBe("g1");
        // 先还原后做的那一步，再还原先做的
        expect(edits.slice(before).map((edit) => edit.group_id)).toEqual([
            "g1",
            "g2",
            "g1",
        ]);
        redo();
        redo();
        await settle();
        expect(data.papers.b.group_id).toBe("g3");
    });

    it("提炼要点要等几分钟，这期间别的改动照常写入", async () => {
        const { edit, edits } = await openLibrary(given());
        const real = edit.getMockImplementation()!;
        edit.mockImplementation((action) =>
            action.action === "enrich" ? new Promise(() => {}) : real(action),
        );
        void enrichPaper("a");
        await moveTo(["b"], "g2");
        expect(edits.map(({ action }) => action)).toEqual(["move"]);
    });
});

describe("写不进去", () => {
    it("断线时移动会还原，恢复后屏幕与服务端一致", async () => {
        const { data, edit, read } = await openLibrary(given());
        const down = () => Promise.reject(new TypeError("Load failed"));
        const [write, load] = [edit, read].map((mock) =>
            mock.getMockImplementation()!,
        );
        edit.mockImplementation(down);
        read.mockImplementation(down);
        expect(await moveTo(["a"], "g2")).toBe(false);
        await settle();
        expect(shelf.papers.a.group_id).toBe("g1");
        expect(shelf.failed).toBe(true);
        edit.mockImplementation(write as never);
        read.mockImplementation(load as never);
        data.papers.a.group_id = "g3";
        await loadShelf();
        expect(shelf.failed).toBe(false);
        expect(shelf.papers.a.group_id).toBe("g3");
    });

    it("重做没写成，放回能重做的那一边", async () => {
        const { data, edit } = await openLibrary(given());
        await moveTo(["a"], "g2");
        undo();
        await settle();
        edit.mockRejectedValueOnce(new TypeError("Load failed"));
        redo();
        await settle();
        expect(data.papers.a.group_id).toBe("g1");
        expect(shelf.papers.a.group_id).toBe("g1");
        expect(canRedo()).toBe(true);
        redo();
        await settle();
        expect(data.papers.a.group_id).toBe("g2");
    });

    it("删除之后没读到新清单，从最近删除放回仍看得见", async () => {
        const { rows, trashed } = await openLibrary(given());
        vi.mocked(api.tasks).mockRejectedValue(new TypeError("Load failed"));
        await remove("a");
        await settle();
        expect(trashed.has("a")).toBe(true);
        await restore([rows[0]]);
        await settle();
        expect(trashed.has("a")).toBe(false);
        expect(listed()).toContain("a");
    });
});

describe("最近删除与撤销", () => {
    it("开着的清单跟着撤销变，全部清除不碰已经放回的", async () => {
        const { trashed } = await openLibrary(given());
        mountToBody(() => {
            provideGlobalCommands();
            return null;
        });
        const erased = vi.spyOn(api, "deleteTask").mockResolvedValue(undefined);
        await remove("a");
        await remove("b");
        await settle();
        await choose("更多");
        await choose("最近删除（2）");
        const sheet = () => $$(".lib-trash")[0];
        const inSheet = () => $$(".lib-trash li strong").map(text);
        await vi.waitFor(() => expect(inSheet().sort()).toEqual(["A", "B"]));
        await choose("全部清除", sheet());
        press("z", { metaKey: true });
        expect(inSheet()).toEqual(["A"]);
        expect(text($$("dialog[open]").at(-1))).toContain("永久删除《A》");
        await settle();
        expect([...trashed]).toEqual(["a"]);
        $$<HTMLButtonElement>("dialog[open] button")
            .filter((el) => text(el) === "立即删除")
            .at(-1)!
            .click();
        await settle();
        expect(erased.mock.calls).toEqual([["a"]]);
        expect(listed().sort()).toEqual(["b", "c"]);
    });

    it("动手清除前重新读一次，别处放回去的不删", async () => {
        const { rows, trashed } = await openLibrary(given());
        const erased = vi.spyOn(api, "deleteTask").mockResolvedValue(undefined);
        await remove("a");
        await remove("b");
        await settle();
        trashed.delete("a");
        await erase(rows.slice(0, 2));
        expect(erased.mock.calls).toEqual([["b"]]);
    });

    it("永久删掉一篇之后，撤不回来的那一步让开，更早的还能撤", async () => {
        const { data, trash, trashed } = await openLibrary(given());
        await markRead(["b"], true);
        await remove("a");
        await settle();
        vi.spyOn(api, "deleteTask").mockImplementation((id) => {
            trashed.delete(id);
            trash.mockRejectedValueOnce(new ApiError(404, "论文已经不在了"));
            return Promise.resolve(undefined);
        });
        vi.mocked(api.tasks).mockResolvedValueOnce([{ task_id: "a" } as never]);
        await erase([{ task_id: "a" } as never]);
        undo();
        await settle();
        expect(lastToast()).toContain("已经永久删除");
        undo();
        await settle();
        expect(data.papers.b.reading).toBe("unopened");
        expect(canUndo()).toBe(false);
    });

    it("连点两次放回只算一步", async () => {
        const { rows, trashed } = await openLibrary(given());
        await remove("a");
        await settle();
        undo();
        redo();
        await settle();
        void restore([rows[0]]);
        void restore([rows[0]]);
        await settle();
        undo();
        await settle();
        expect([...trashed]).toEqual(["a"]);
        undo();
        await settle();
        expect(canUndo()).toBe(false);
    });

    it("组里有一篇在最近删除里：删组再撤销，它也回到原来的组", async () => {
        const { data, trashed } = await openLibrary(given());
        await remove("a");
        await settle();
        await deleteGroup("g1");
        expect(data.papers.a.group_id).toBe(null);
        undo();
        undo();
        await settle();
        expect(trashed.size).toBe(0);
        expect(data.papers.a.group_id).toBe("g1");
        expect(data.papers.b.group_id).toBe("g1");
        expect(shelf.papers.a.group_id).toBe("g1");
    });
});

describe("分组还没读出来", () => {
    it("先不让改：改了就不知道该撤回到哪里", async () => {
        const { data, edits, read } = await openLibrary(given());
        const load = read.getMockImplementation()!;
        read.mockRejectedValue(new DOMException("超时", "TimeoutError"));
        const { resetShelf } = await import("../library/shelf");
        resetShelf();
        await loadShelf();
        expect(await createGroup("新分组", ["a"])).toBe(false);
        expect(await moveTo(["a"], null)).toBe(false);
        expect(lastToast()).toContain("分组还没读出来");
        expect(edits).toEqual([]);
        expect(canUndo()).toBe(false);
        read.mockImplementation(load);
        await loadShelf();
        await moveTo(["a"], null);
        undo();
        await settle();
        expect(data.papers.a.group_id).toBe("g1");
    });
});
