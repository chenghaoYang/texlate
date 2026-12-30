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
import { resetTrash } from "../library/trash";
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
    reading: "unopened",
    place: null,
    marked: false,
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

/** 执行一次编辑，返回涉及的论文；删除分组时是组里的全部 */
function apply(
    { groups, papers }: LibraryResponse,
    /** 编辑之前每篇的样子：撤回标记后阅读位置要回来，撤回归类后建议要回来 */
    before: Record<string, LibraryPaper>,
    action: LibraryAction,
): string[] {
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
        const members = Object.keys(papers).filter(
            (id) => papers[id].group_id === action.group_id,
        );
        for (const id of members) papers[id].group_id = null;
        return members;
    } else if (action.action === "move") file(action.group_id ?? null);
    else if (action.action === "dismiss") file(null);
    else if (action.action === "forget") file(null, false);
    else
        for (const id of ids) {
            const marked = action.action !== "unmark";
            papers[id].marked = marked;
            papers[id].reading = !marked
                ? before[id].reading
                : action.action === "read"
                  ? "finished"
                  : "unopened";
            papers[id].place =
                action.action === "unread" ? null : before[id].place;
        }
    return ids;
}

/**
 * 用内存数据顶替论文库接口；data 随编辑变化，edits 是收到的每一次写入。
 * trashed 是在最近删除里的，和真的后端一样，读取时没有它们，编辑时仍算在内。
 */
export function libraryServer(
    given: Pick<LibraryResponse, "groups" | "papers">,
    trashed: ReadonlySet<string> = new Set(),
) {
    resetShelf();
    resetTrash();
    clearUndo();
    const data: LibraryResponse = { ...given, pending: 0 };
    const before = structuredClone(data.papers);
    const edits: LibraryAction[] = [];
    const kept = () =>
        Object.entries(data.papers).filter(([id]) => !trashed.has(id));
    const read = vi.spyOn(api, "library").mockImplementation(() =>
        Promise.resolve(
            structuredClone({
                ...data,
                papers: Object.fromEntries(kept()),
            }),
        ),
    );
    const edit = vi.spyOn(api, "editLibrary").mockImplementation((action) => {
        edits.push(action);
        const papers = apply(data, before, action).map((id) => {
            const { group_id, decided, reading, place, marked } =
                data.papers[id];
            return [id, { group_id, decided, reading, place, marked }];
        });
        return Promise.resolve(
            structuredClone({
                groups: data.groups,
                papers: Object.fromEntries(papers),
                suggestions: Object.fromEntries(
                    kept().flatMap(([id, { suggestion }]) =>
                        suggestion ? [[id, suggestion]] : [],
                    ),
                ),
            }),
        );
    });
    return { data, edits, edit, read };
}
