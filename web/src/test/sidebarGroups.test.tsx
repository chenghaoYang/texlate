// @vitest-environment jsdom
// 侧栏里的分组：计数、接住拖来的论文、排序、改名、换色与删除，都能撤销。
import { afterEach, describe, expect, it, vi } from "vitest";
import { PAPER_DRAG } from "../explore/papers";
import { navigate } from "../router";
import { undo } from "../stores/undo";
import { filed, group, paper } from "./_librarykit";
import {
    $$,
    cargo,
    choose,
    doubleClick,
    drag,
    here,
    lastToast,
    listed,
    menu,
    openLibrary,
    press,
    text,
} from "./_librarypage";
import { flush } from "./_taskkit";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.removeItem("texlate-library-groups-folded");
});

const given = () => ({
    groups: [
        group("g1", "视频理解"),
        group("g2", "强化学习", 45),
        group("g3", "高效推理", 165),
    ],
    tasks: {
        a: { arxiv_id: "2612.00001", paper: filed("g1") },
        a2: { arxiv_id: "2612.00001", paper: filed("g1") },
        b: { arxiv_id: "2612.00002", paper: filed("g2") },
        c: { arxiv_id: "2612.00003", paper: filed(null) },
    },
});
const rows = () => $$(".side-group").map(text);
const row = (name: string) => {
    const el = $$(".side-group").find((each) => text(each).startsWith(name));
    if (!el)
        throw new Error(`侧栏里没有「${name}」，只有 ${rows().join("、")}`);
    return el;
};
const names = () => $$(".side-group.hued > span").map((each) => text(each));
/** 拖着几篇论文；键的写法与各页面拖出来的一致 */
const holding = (...keys: string[]) => {
    const data = cargo();
    data.setData(PAPER_DRAG, JSON.stringify(keys));
    return data;
};
const rightClick = (el: Element) =>
    el.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );

describe("分组的行", () => {
    it("按论文计数，几个译本只算一篇；没有待确认时不占一行", async () => {
        await openLibrary(given());
        expect(rows()).toEqual([
            "视频理解1",
            "强化学习1",
            "高效推理0",
            "未分组1",
        ]);
    });

    it("点一组就只看这一组，整个侧栏里只有它是选中的", async () => {
        await openLibrary(given());
        row("强化学习").click();
        await flush();
        expect(here()).toEqual({ page: "tasks", group: "g2" });
        expect(listed()).toEqual(["b"]);
        expect($$(".side-group[aria-current]").map(text)).toEqual([
            "强化学习1",
        ]);
    });

    it("还没归类的多出两行，建议在待确认里处理", async () => {
        const now = given();
        await openLibrary({
            ...now,
            tasks: {
                ...now.tasks,
                d: {
                    paper: paper({
                        suggestion: {
                            name: "新方向",
                            group_id: null,
                            reason: "",
                        },
                    }),
                },
            },
        });
        expect(rows().slice(-2)).toEqual(["未分组2", "待确认1"]);
    });
});

describe("把论文拖到分组上", () => {
    it("是移动：离开原来的组，落下的那一行亮一下，可以撤销", async () => {
        const { data } = await openLibrary(given());
        const papers = holding("task:a");
        const over = drag(row("强化学习"), "dragover", papers);
        expect(over.defaultPrevented).toBe(true);
        expect(row("强化学习").dataset.over).toBe("");
        drag(row("强化学习"), "drop", papers);
        await flush();
        expect([data.papers.a.group_id, data.papers.a2.group_id]).toEqual([
            "g2",
            "g2",
        ]);
        expect(row("强化学习").dataset.landed).toBe("");
        expect(row("强化学习").dataset.over).toBeUndefined();
        expect(rows().slice(0, 2)).toEqual(["视频理解0", "强化学习2"]);
        undo();
        await flush();
        expect(rows().slice(0, 2)).toEqual(["视频理解1", "强化学习1"]);
    });

    it("拖到未分组是移出分组", async () => {
        const { data } = await openLibrary(given());
        drag(row("未分组"), "drop", holding("task:b"));
        await flush();
        expect(data.papers.b.group_id).toBe(null);
    });

    it("别的页面拖来的论文，库里有就能归类，没有就说明原因", async () => {
        const { data, edits } = await openLibrary(given());
        drag(row("高效推理"), "drop", holding("arxiv:2612.00002"));
        await flush();
        expect(data.papers.b.group_id).toBe("g3");
        const before = edits.length;
        drag(row("高效推理"), "drop", holding("arxiv:2612.09999"));
        await flush();
        expect(edits).toHaveLength(before);
        expect(lastToast()).toContain("还没有收入论文库");
    });

    it("停在收起的标题上半秒才展开，没放下就收回去", async () => {
        await openLibrary(given());
        await choose("分组");
        expect(rows()).toEqual([]);
        vi.useFakeTimers();
        const head = $$(".side-head")[0];
        drag(head, "dragenter", holding("task:a"));
        vi.advanceTimersByTime(400);
        expect(rows()).toEqual([]);
        vi.advanceTimersByTime(200);
        expect(rows()).toHaveLength(4);
        window.dispatchEvent(new Event("dragend"));
        expect(rows()).toEqual([]);
    });
});

describe("整理分组", () => {
    it("拖动排序：插到所指的位置，可以撤销", async () => {
        const { data } = await openLibrary(given());
        const moving = cargo();
        drag(row("高效推理"), "dragstart", moving);
        const first = row("视频理解");
        vi.spyOn(first, "getBoundingClientRect").mockReturnValue(
            new DOMRect(0, 100, 200, 30),
        );
        drag(first, "dragover", moving, { clientY: 105 });
        expect(first.dataset.slot).toBe("");
        drag(first, "drop", moving, { clientY: 105 });
        await flush();
        expect(names()).toEqual(["高效推理", "视频理解", "强化学习"]);
        expect(data.groups.map((each) => each.id)).toEqual(["g3", "g1", "g2"]);
        undo();
        await flush();
        expect(names()).toEqual(["视频理解", "强化学习", "高效推理"]);
    });

    it("键盘也能排序：⌥↓ 往下挪一位", async () => {
        await openLibrary(given());
        row("视频理解").focus();
        press("ArrowDown", { altKey: true });
        await flush();
        expect(names()).toEqual(["强化学习", "视频理解", "高效推理"]);
    });

    it("双击就地改名，回车保存；Esc 放弃", async () => {
        const { data } = await openLibrary(given());
        const input = () => $$<HTMLInputElement>(".side-name")[0];
        doubleClick(row("视频理解"));
        await flush();
        input().value = "多模态";
        press("Escape");
        await flush();
        expect(names()[0]).toBe("视频理解");
        doubleClick(row("视频理解"));
        await flush();
        input().value = "多模态";
        press("Enter");
        await flush();
        expect(data.groups[0].name).toBe("多模态");
        undo();
        await flush();
        expect(names()[0]).toBe("视频理解");
    });

    it("改名时用拼音打字，退格和回车都归输入法", async () => {
        const { data, edits } = await openLibrary(given());
        doubleClick(row("视频理解"));
        await flush();
        const input = $$<HTMLInputElement>(".side-name")[0];
        input.value = "duo";
        // 组字时 WebKit 给的仍是真实的键名
        const composing = { isComposing: true, keyCode: 229 };
        press("Backspace", composing);
        press("Enter", composing);
        await flush();
        expect(edits).toEqual([]);
        expect(data.groups).toHaveLength(3);
        expect($$(".side-name")).toHaveLength(1);
        // 不在组字时退格也只是删字
        press("Backspace");
        press("F2");
        await flush();
        expect(data.groups).toHaveLength(3);
    });

    it("改完名字，光标回到这一行，接着按方向键就能走", async () => {
        await openLibrary(given());
        for (const key of ["Enter", "Escape"]) {
            doubleClick(row("视频理解"));
            await flush();
            press(key);
            await flush();
            expect(document.activeElement).toBe(row("视频理解"));
        }
    });

    it("新建分组时用 Esc 取消候选词，浮层不会跟着关", async () => {
        await openLibrary(given());
        await choose("新建分组");
        const input = $$<HTMLInputElement>(".side-editor input")[0];
        const escape = new KeyboardEvent("keydown", {
            key: "Escape",
            keyCode: 229,
            bubbles: true,
            cancelable: true,
        });
        input.dispatchEvent(escape);
        expect(escape.defaultPrevented).toBe(true);
    });

    it("右键可以改名、排序、换色与删除，第一组没有上移", async () => {
        const { data } = await openLibrary(given());
        rightClick(row("视频理解"));
        expect(menu()).toEqual([
            "改名",
            "下移",
            "蓝",
            "橙",
            "青",
            "黄",
            "粉",
            "绿",
            "紫",
            "红",
            "删除分组",
        ]);
        await choose("紫", $$(".ui-menu")[0]);
        expect(data.groups[0].hue).toBe(295);
        expect(lastToast()).toBe("「视频理解」换成紫色");
    });

    it("删除正在看的分组，回到论文库；撤销后论文都在里面", async () => {
        const now = given();
        const { data } = await openLibrary({ ...now, at: "#/tasks?group=g1" });
        expect(listed()).toEqual(["a"]);
        rightClick(row("视频理解"));
        await choose("删除分组", $$(".ui-menu")[0]);
        expect(here()).toEqual({ page: "tasks" });
        expect(listed()).toHaveLength(3);
        undo();
        await flush();
        await flush();
        expect(names()).toEqual(["视频理解", "强化学习", "高效推理"]);
        expect(data.papers.a.group_id).toBe("g1");
    });

    it("删掉正在看的分组后去读论文，写完时不会被拉回来", async () => {
        const { edit } = await openLibrary({
            ...given(),
            at: "#/tasks?group=g1",
        });
        const real = edit.getMockImplementation()!;
        let release = () => {};
        edit.mockImplementation(async (action) => {
            await new Promise<void>((go) => (release = go));
            return real(action);
        });
        row("视频理解").focus();
        press("Backspace");
        expect(here()).toEqual({ page: "tasks" });
        navigate({ page: "reader", taskId: "b" });
        await flush();
        release();
        await flush();
        expect(here().page).toBe("reader");
    });

    it("新建分组时可以带上拖来的论文，颜色取用得最少的那种", async () => {
        const { data } = await openLibrary(given());
        drag($$(".side-add")[0], "drop", holding("task:c"));
        await flush();
        const form = $$<HTMLFormElement>(".side-editor form")[0];
        expect(text(form)).toContain("收入 1 篇");
        const input = form.querySelector<HTMLInputElement>("input")!;
        input.value = "综述";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        form.dispatchEvent(
            new Event("submit", { bubbles: true, cancelable: true }),
        );
        await flush();
        const made = data.groups.at(-1)!;
        expect(made).toMatchObject({ name: "综述", hue: 85 });
        expect(data.papers.c.group_id).toBe(made.id);
    });
});
