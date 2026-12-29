// 论文库的样例与一个内存里的后端：按同样的规则执行编辑，用例因此可以只看
// 界面做了什么、撤销后是不是回到原样。
import { vi } from "vitest";
import {
    api,
    type LibraryAction,
    type LibraryPaper,
    type LibraryResponse,
} from "../api/client";
import { resetShelf } from "../library/shelf";
import { clearUndo } from "../stores/undo";

export type Group = LibraryResponse["groups"][number];

/** 只写与用例有关的字段，其余取空值 */
export const paper = (over: Partial<LibraryPaper> = {}): LibraryPaper => ({
    title_zh: "",
    abstract: "",
    abstract_original: "",
    sections: [],
    keywords: [],
    nick: "",
    short: "",
    short_zh: "",
    summary: "",
    enriched: false,
    takeaway: "",
    pages: 0,
    place: null,
    finished: false,
    group_id: null,
    decided: false,
    suggestion: null,
    ...over,
});

export const group = (id: string, name: string, hue = 255): Group => ({
    id,
    name,
    hue,
});

/** 已归到某组的论文 */
export const filed = (
    group_id: string | null,
    over: Partial<LibraryPaper> = {},
) => paper({ group_id, decided: true, ...over });

function apply(
    { groups, papers }: LibraryResponse,
    /** 编辑之前每篇的样子：撤回标记后阅读位置要回来，撤回归类后建议要回来 */
    before: Record<string, LibraryPaper>,
    action: LibraryAction,
): void {
    const ids = [
        ...(action.task_id ? [action.task_id] : []),
        ...(action.task_ids ?? []),
    ];
    const at = groups.findIndex((item) => item.id === action.group_id);
    const file = (group_id: string | null, decided = true) => {
        for (const id of ids)
            Object.assign(papers[id], {
                group_id,
                decided,
                suggestion: decided ? null : before[id].suggestion,
            });
    };
    if (action.action === "create") {
        const id = action.group_id || `g${groups.length + 1}`;
        groups.push(group(id, action.name!, action.hue ?? 255));
        file(id);
    } else if (action.action === "rename") groups[at].name = action.name!;
    else if (action.action === "color") groups[at].hue = action.hue!;
    else if (action.action === "arrange") {
        const order = action.group_ids!;
        groups.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    } else if (action.action === "delete") {
        groups.splice(at, 1);
        for (const item of Object.values(papers))
            if (item.group_id === action.group_id) item.group_id = null;
    } else if (action.action === "move") file(action.group_id ?? null);
    else if (action.action === "dismiss") file(null);
    else if (action.action === "forget") file(null, false);
    else
        for (const id of ids) {
            papers[id].finished = action.action === "read";
            papers[id].place =
                action.action === "unread" ? null : before[id].place;
        }
}

/** 用内存数据顶替论文库接口；data 随编辑变化，edits 是收到的每一次写入 */
export function libraryServer(data: LibraryResponse) {
    resetShelf();
    clearUndo();
    const before = structuredClone(data.papers);
    const edits: LibraryAction[] = [];
    vi.spyOn(api, "library").mockImplementation(() =>
        Promise.resolve(structuredClone(data)),
    );
    const edit = vi.spyOn(api, "editLibrary").mockImplementation((action) => {
        edits.push(action);
        apply(data, before, action);
        return Promise.resolve(structuredClone(data));
    });
    return { data, edits, edit };
}
