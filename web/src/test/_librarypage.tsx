// 在 jsdom 里打开整张论文库页：后端是内存里的，状态与界面都是真的。用例按用户
// 的动作来写：按下、双击、按键、选菜单，再看屏幕上还剩什么。
import { vi } from "vitest";
import { api, type LibraryPaper, type TaskSnapshot } from "../api/client";
import { closePeek } from "../explore/papers";
import { resetDesk } from "../library/desk";
import SidebarGroups from "../library/SidebarGroups";
import { layout, size, sort } from "../library/view";
import Tasks from "../pages/Tasks";
import { resetRouterForTest, route } from "../router";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { bindCommandKeys } from "../ui/commands";
import { MenuHost } from "../ui/menu";
import { mountToBody } from "./helpers";
import { libraryServer, paper, type Group } from "./_librarykit";
import { flush, snap } from "./_taskkit";

// jsdom 不做布局，滚动与浮层只留下能调用的壳
Element.prototype.scrollIntoView ??= () => {};
HTMLElement.prototype.showPopover ??= () => {};
HTMLElement.prototype.hidePopover ??= () => {};

interface Given {
    /** 键为任务 ID；库里的信息写在 paper 里，缺省是没归过类 */
    tasks: Record<
        string,
        Partial<TaskSnapshot> & { paper?: Partial<LibraryPaper> }
    >;
    groups?: Group[];
    /** 打开哪个地址 */
    at?: string;
}

const $$ = <T extends HTMLElement = HTMLElement>(css: string) => [
    ...document.body.querySelectorAll<T>(css),
];
const text = (el: Element | null | undefined) =>
    el?.textContent?.replace(/\s+/g, " ").trim() ?? "";

/** 给出任务和分组，打开论文库；返回后端与一组动作 */
export async function openLibrary({
    tasks,
    groups = [],
    at = "#/tasks",
}: Given) {
    const rows = Object.entries(tasks).map(([id, { paper: _, ...over }]) =>
        snap(id, { published_rev: 1, title: id.toUpperCase(), ...over }),
    );
    const trashed = new Set<string>();
    const server = libraryServer({
        groups,
        papers: Object.fromEntries(
            Object.entries(tasks).map(([id, over]) => [id, paper(over.paper)]),
        ),
    });
    vi.spyOn(api, "tasks").mockImplementation((_status, bin = false) =>
        Promise.resolve(
            structuredClone(
                rows.filter((row) => trashed.has(row.task_id) === bin),
            ),
        ),
    );
    const trash = vi
        .spyOn(api, "trash")
        .mockImplementation((ids: string[], gone: boolean) => {
            for (const id of ids)
                if (gone) trashed.add(id);
                else trashed.delete(id);
            return Promise.resolve({ task_ids: ids, trashed: gone });
        });
    vi.spyOn(api, "savedPapers").mockResolvedValue({ papers: [] });
    vi.spyOn(api, "slimTasks").mockResolvedValue({
        freed_bytes: 0,
        slimmed: 0,
    });

    closePeek();
    toast.clear();
    resetDesk();
    layout.set("covers");
    sort.set("added");
    size.set(168);
    window.location.hash = at;
    resetRouterForTest();
    await taskStore.refresh();
    mountToBody(() => {
        bindCommandKeys();
        return (
            <>
                <SidebarGroups />
                <Tasks />
                <MenuHost />
            </>
        );
    });
    // 收起上一个用例留下的菜单
    document.body.dispatchEvent(new Event("pointerdown"));
    await flush();
    await flush();
    return { ...server, rows, trashed, trash };
}

/** 清单里从上到下的论文 */
export const listed = () => $$("[data-paper]").map((el) => el.dataset.paper);
export const picked = () =>
    $$('[data-paper][aria-selected="true"]').map((el) => el.dataset.paper);
export const item = (id: string) => {
    const el = $$(`[data-paper="${id}"]`)[0];
    if (!el) throw new Error(`清单里没有 ${id}，只有 ${listed().join("、")}`);
    return el;
};
export const lastToast = () => toast.toasts().at(-1)?.text;
export const here = () => route();

type Held = Pick<MouseEventInit, "metaKey" | "shiftKey">;

/** 单击一篇，和真的鼠标一样先按下再抬起 */
export function click(id: string, held: Held = {}) {
    const el = item(id);
    for (const [Type, type] of [
        [PointerEvent, "pointerdown"],
        [PointerEvent, "pointerup"],
        [MouseEvent, "click"],
    ] as const)
        el.dispatchEvent(
            new Type(type, {
                bubbles: true,
                cancelable: true,
                pointerType: "mouse",
                ...held,
            }),
        );
    list().focus();
}
export const doubleClick = (el: Element) =>
    el.dispatchEvent(
        new MouseEvent("dblclick", { bubbles: true, cancelable: true }),
    );
export const list = () => $$(".lib-list")[0];

/** 在当前焦点上按键 */
export function press(key: string, held: KeyboardEventInit = {}) {
    (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent("keydown", {
            key,
            bubbles: true,
            cancelable: true,
            ...held,
        }),
    );
}
export async function type(css: string, value: string) {
    const input = $$<HTMLInputElement>(css)[0];
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
}
/** 打开着的菜单里的各项 */
export const menu = () => $$(".ui-menu [role=menuitem] > span").map(text);
/** 同上，按分隔线分开 */
export const menuGroups = () =>
    $$(".ui-menu > *").reduce<string[][]>(
        (groups, el) => {
            if (el.matches("hr")) groups.push([]);
            else groups.at(-1)!.push(text(el.querySelector("span")));
            return groups;
        },
        [[]],
    );
export const rightClick = (id: string) =>
    item(id).dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );

/** 按名字点一个按钮、链接或菜单项 */
export async function choose(name: string, root: ParentNode = document.body) {
    const el = [
        ...root.querySelectorAll<HTMLElement>(
            "button, a, [role=menuitem], label",
        ),
    ].find(
        (each) =>
            each.getAttribute("aria-label") === name ||
            text(each.querySelector(":scope > span")) === name ||
            text(each) === name,
    );
    if (!el) throw new Error(`没有叫「${name}」的按钮`);
    el.dispatchEvent(new PointerEvent("pointerenter"));
    await flush();
    el.click();
    await flush();
    await flush();
}
export { $$, text };

/** 拖动中的数据；jsdom 没有自己的 DataTransfer */
export function cargo() {
    const data = new Map<string, string>();
    return {
        dropEffect: "none",
        effectAllowed: "all",
        get types() {
            return [...data.keys()];
        },
        setData: (type: string, value: string) => void data.set(type, value),
        getData: (type: string) => data.get(type) ?? "",
        setDragImage: () => {},
    };
}
export function drag(
    el: Element,
    type: string,
    dataTransfer: ReturnType<typeof cargo>,
    init: MouseEventInit = {},
) {
    const e = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        ...init,
    });
    Object.defineProperty(e, "dataTransfer", { value: dataTransfer });
    el.dispatchEvent(e);
    return e;
}
