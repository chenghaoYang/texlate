// 论文库的共享状态：分组，以及每篇论文的译名、索引、归属与阅读位置。全站只有
// 一份，侧栏、论文库和星图读的都是它。改动先上屏再写入，写入失败就还原；
// 每一步都能撤销，因此这里没有任何确认框。

import { batch, createEffect, createSignal, on } from "solid-js";
import { createStore, produce, reconcile, unwrap } from "solid-js/store";
import {
    api,
    apiErrText,
    type Hue,
    type LibraryAction,
    type LibraryGroup,
    type LibraryPaper,
    type LibraryResponse,
} from "../api/client";
import { canonArxivKey } from "../arxivId";
import { editionsOf, paperLabel } from "../library";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { did } from "../stores/undo";
import type { MenuEntry } from "../ui/menu";
import { s } from "./strings";

/** 八种主题色相，与后端一致；新分组依次取用得最少的一种 */
export const HUES = [255, 45, 165, 85, 350, 145, 295, 25] as const;

interface Shelf {
    groups: LibraryGroup[];
    /** 键为任务 ID */
    papers: Record<string, LibraryPaper>;
    loaded: boolean;
    failure: string;
}

const [shelf, setShelf] = createStore<Shelf>({
    groups: [],
    papers: {},
    loaded: false,
    failure: "",
});
export { shelf };

export const paperOf = (taskId: string): LibraryPaper | undefined =>
    shelf.papers[taskId];
export const groupOf = (id: string | null | undefined) =>
    id ? shelf.groups.find((group) => group.id === id) : undefined;
export const hueOf = (id: string | null | undefined): number | undefined =>
    groupOf(id)?.hue;

// ---------------------------------------------------------------- 读取与写入

/** 每次写入加一；只有它没变时才采用服务端的答复，免得旧结果盖住后来的改动 */
let edits = 0;
let queue: Promise<unknown> = Promise.resolve();

const receive = (next: LibraryResponse) =>
    batch(() => {
        setShelf("groups", reconcile(next.groups, { key: "id" }));
        setShelf("papers", reconcile(next.papers));
        setShelf({ loaded: true, failure: "" });
    });

export async function loadShelf(): Promise<void> {
    const at = edits;
    try {
        const next = await api.library();
        if (at === edits) receive(next);
    } catch (cause) {
        setShelf({ loaded: true, failure: apiErrText(cause) });
    }
}

/** 上次读取时的任务与修订，没变就不必再读 */
let known: string | undefined;

/** 须在组件内调用：有新任务或新译稿时重新读取，进度变化不触发 */
export function keepShelfFresh(): void {
    const editions = () =>
        taskStore.state.loaded
            ? taskStore.state.tasks
                  .map((row) => `${row.task_id}:${row.published_rev}`)
                  .join()
            : undefined;
    createEffect(
        on(editions, (now) => {
            if (now === undefined || now === known) return;
            known = now;
            void loadShelf();
        }),
    );
}

async function edit(
    action: LibraryAction,
    change: (draft: Shelf) => void,
): Promise<void> {
    const at = ++edits;
    setShelf(produce(change));
    const answer = queue.then(() => api.editLibrary(action));
    queue = answer.catch(() => {});
    try {
        const next = await answer;
        if (at === edits) receive(next);
    } catch (cause) {
        void loadShelf();
        throw cause;
    }
}

interface Move {
    label: string;
    key: string;
    /** 受影响的任务，撤销和重做之后页面把它们指给用户看 */
    ids?: readonly string[];
    run(): Promise<unknown>;
    undo(): Promise<unknown>;
}

/** 最近一次撤销或重做动过的任务 */
const [touched, setTouched] = createSignal<readonly string[]>([], {
    equals: false,
});
export { touched };

/** 做一步可撤销的事；没做成就说明原因，返回 false */
async function perform({
    label,
    key,
    ids = [],
    run,
    undo,
}: Move): Promise<boolean> {
    try {
        await run();
    } catch (cause) {
        toast.err(apiErrText(cause));
        return false;
    }
    const then = (step: () => Promise<unknown>) => async () => {
        await step();
        setTouched(ids);
    };
    did({ label, key, undo: then(undo), redo: then(run) });
    return true;
}

const nameOf = (ids: readonly string[]): string => {
    const task = taskStore.task(ids[0]);
    return paperOf(ids[0])?.title_zh || (task ? paperLabel(task) : "");
};

/** 同一篇的几个译本总是一起归类、一起标记，给出任意一个就够 */
const withEditions = (ids: readonly string[]): string[] => [
    ...new Set(
        ids.flatMap((id) => [
            id,
            ...editionsOf(
                taskStore.state.tasks,
                taskStore.task(id)?.arxiv_id,
            ).map((row) => row.task_id),
        ]),
    ),
];

const papersIn = (ids: readonly string[]): number =>
    new Set(ids.map((id) => canonArxivKey(taskStore.task(id)?.arxiv_id) || id))
        .size;

// ---------------------------------------------------------------- 归类

const place = (ids: string[], group_id: string | null) =>
    edit({ action: "move", task_ids: ids, group_id }, ({ papers }) => {
        for (const id of ids)
            if (papers[id])
                Object.assign(papers[id], {
                    group_id,
                    decided: true,
                    suggestion: null,
                });
    });

/** 记下每篇原来的归属；undecided 是还没归过类的 */
function remember(ids: readonly string[]) {
    const groups = new Map<string | null, string[]>();
    const undecided: string[] = [];
    for (const id of ids) {
        const paper = paperOf(id);
        if (!paper) continue;
        if (!paper.decided) undecided.push(id);
        else
            groups.set(paper.group_id, [
                ...(groups.get(paper.group_id) ?? []),
                id,
            ]);
    }
    return async () => {
        for (const [group, members] of groups) await place(members, group);
        if (undecided.length)
            await edit(
                { action: "forget", task_ids: undecided },
                ({ papers }) => {
                    for (const id of undecided)
                        if (papers[id])
                            Object.assign(papers[id], {
                                group_id: null,
                                decided: false,
                            });
                },
            );
    };
}

/** 移到一个分组；group 为空表示移出分组。papers 是任务 ID，每篇给一个就行 */
export function moveTo(
    papers: readonly string[],
    group: string | null,
): Promise<boolean> {
    const ids = withEditions(papers);
    const name = groupOf(group)?.name;
    return perform({
        key: "library:move",
        label: name
            ? s.moved(papersIn(ids), nameOf(ids), name)
            : s.unfiledDone(papersIn(ids), nameOf(ids)),
        ids,
        run: () => place(ids, group),
        undo: remember(ids),
    });
}

/** 不采纳建议，论文留在未分组，以后也不再建议 */
export function dismissSuggestion(paper: string): Promise<boolean> {
    const ids = withEditions([paper]);
    return perform({
        key: "library:move",
        label: s.dismissed,
        ids,
        run: () => place(ids, null),
        undo: remember(ids),
    });
}

// ---------------------------------------------------------------- 分组

const newId = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, "0"),
    ).join("");

export const nextHue = (): Hue => {
    const used = (hue: number) =>
        shelf.groups.filter((group) => group.hue === hue).length;
    return [...HUES].sort((a, b) => used(a) - used(b))[0];
};

const dropGroup = (id: string) =>
    edit({ action: "delete", group_id: id }, (draft) => {
        draft.groups = draft.groups.filter((group) => group.id !== id);
        for (const paper of Object.values(draft.papers))
            if (paper.group_id === id) paper.group_id = null;
    });

const addGroup = (group: LibraryGroup, ids: string[]) =>
    edit(
        {
            action: "create",
            group_id: group.id,
            name: group.name,
            hue: group.hue as Hue,
            task_ids: ids,
        },
        ({ groups, papers }) => {
            groups.push({ ...group });
            for (const id of ids)
                if (papers[id])
                    Object.assign(papers[id], {
                        group_id: group.id,
                        decided: true,
                        suggestion: null,
                    });
        },
    );

const sortGroups = (order: string[]) =>
    edit({ action: "arrange", group_ids: order }, (draft) => {
        draft.groups.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    });

/** 新建分组，可同时收入几篇论文 */
export function createGroup(
    name: string,
    papers: readonly string[] = [],
    hue: Hue = nextHue(),
): Promise<boolean> {
    const ids = withEditions(papers);
    const group = { id: newId(), name, hue };
    const back = remember(ids);
    return perform({
        key: "library:group",
        label: ids.length
            ? s.createdWith(papersIn(ids), nameOf(ids), name)
            : s.created(name),
        ids,
        run: () => addGroup(group, ids),
        undo: async () => {
            await dropGroup(group.id);
            await back();
        },
    });
}

export function deleteGroup(id: string): Promise<boolean> {
    const group = { ...unwrap(groupOf(id)!) };
    const order = shelf.groups.map((other) => other.id);
    const members = Object.keys(shelf.papers).filter(
        (task) => shelf.papers[task].group_id === id,
    );
    return perform({
        key: "library:group",
        label: s.deleted(group.name),
        run: () => dropGroup(id),
        undo: async () => {
            await addGroup(group, members);
            await sortGroups(order);
        },
    });
}

/** 改名或换色 */
function revise(
    id: string,
    label: string,
    next: Partial<LibraryGroup>,
): Promise<boolean> {
    const before = { ...unwrap(groupOf(id)!) };
    const write = (value: LibraryGroup) =>
        edit(
            "name" in next
                ? { action: "rename", group_id: id, name: value.name }
                : { action: "color", group_id: id, hue: value.hue as Hue },
            ({ groups }) =>
                Object.assign(
                    groups.find((group) => group.id === id)!,
                    value,
                ),
        );
    return perform({
        key: "library:group",
        label,
        run: () => write({ ...before, ...next }),
        undo: () => write(before),
    });
}

export function renameGroup(id: string, name: string): Promise<boolean> {
    const next = name.trim();
    if (!next || next === groupOf(id)?.name) return Promise.resolve(false);
    return revise(id, s.renamed(next), { name: next });
}

export const recolorGroup = (id: string, hue: Hue): Promise<boolean> =>
    revise(id, s.recolored(groupOf(id)?.name ?? "", s.hues[hue]), { hue });

export function arrangeGroups(order: string[]): Promise<boolean> {
    const before = shelf.groups.map((group) => group.id);
    if (before.join() === order.join()) return Promise.resolve(false);
    return perform({
        key: "library:group",
        label: s.arranged,
        run: () => sortGroups(order),
        undo: () => sortGroups(before),
    });
}

/** 正在填写的新分组，可以带上几篇论文 */
export interface GroupDraft {
    papers: readonly string[];
    /** 浮层贴着它；缺省贴着侧栏里的新建键 */
    at?: Element | null;
}

const [draft, setDraft] = createSignal<GroupDraft>();
export { draft };
export const draftGroup = (
    papers: readonly string[] = [],
    at?: Element | null,
): void => void setDraft({ papers, at });
export const closeDraft = (): void => void setDraft(undefined);

/** 「移到分组」菜单的内容；论文所在的那一组打勾，at 供新建分组的浮层定位 */
export function groupMenu(
    papers: readonly string[],
    at?: Element | null,
): MenuEntry[] {
    const all = (group: string | null) =>
        papers.every((id) => (paperOf(id)?.group_id ?? null) === group);
    return [
        ...shelf.groups.map((group) => ({
            label: group.name,
            hue: group.hue,
            checked: all(group.id),
            run: () => void moveTo(papers, group.id),
        })),
        ...(shelf.groups.length ? (["-"] as const) : []),
        {
            label: s.noGroup,
            checked: all(null),
            run: () => void moveTo(papers, null),
        },
        {
            label:
                papers.length > 1
                    ? s.newGroupWith(papers.length)
                    : s.newGroupMenu,
            icon: "folderPlus",
            run: () => draftGroup(papers, at),
        },
    ];
}

// ---------------------------------------------------------------- 已读

const mark = (ids: string[], action: "read" | "unread" | "unmark") =>
    ids.length
        ? edit({ action, task_ids: ids }, ({ papers }) => {
              for (const id of ids) {
                  if (!papers[id]) continue;
                  papers[id].finished = action === "read";
                  if (action === "unread") papers[id].place = null;
              }
          })
        : Promise.resolve();

export function markRead(
    papers: readonly string[],
    finished: boolean,
): Promise<boolean> {
    const ids = withEditions(papers);
    // 撤销要回到原样：在读的撤回标记，进度照旧；其余写回原来的标记
    const was = (hit: (paper: LibraryPaper) => boolean) =>
        ids.filter((id) => {
            const paper = paperOf(id);
            return !!paper && hit(paper);
        });
    const read = was((paper) => paper.finished);
    const reading = was((paper) => !paper.finished && !!paper.place);
    const unread = was((paper) => !paper.finished && !paper.place);
    const label = finished ? s.finishedDone : s.unfinishedDone;
    return perform({
        key: "library:read",
        label: label(papersIn(ids), nameOf(ids)),
        ids,
        run: () => mark(ids, finished ? "read" : "unread"),
        undo: async () => {
            await mark(read, "read");
            await mark(reading, "unmark");
            await mark(unread, "unread");
        },
    });
}

/** 让当前模型写一份要点与关键词，会用掉渠道额度，由调用处先说明 */
export const enrichPaper = (task_id: string): Promise<boolean> =>
    edit({ action: "enrich", task_id }, () => {}).then(
        () => true,
        (cause: unknown) => {
            toast.err(apiErrText(cause));
            return false;
        },
    );

/** 测试用：回到还没读取的状态 */
export function resetShelf(): void {
    edits = 0;
    queue = Promise.resolve();
    known = undefined;
    setDraft(undefined);
    setShelf(reconcile({ groups: [], papers: {}, loaded: false, failure: "" }));
}
