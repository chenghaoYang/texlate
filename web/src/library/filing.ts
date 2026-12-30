// 归类、分组与已读：每一步都立刻上屏、可以撤销，因此这里没有任何确认框。

import { batch, createSignal } from "solid-js";
import { unwrap } from "solid-js/store";
import {
    api,
    apiErrText,
    type Hue,
    type LibraryAction,
    type LibraryChange,
    type LibraryGroup,
} from "../api/client";
import { canonArxivKey } from "../arxivId";
import { paperLabel } from "../library";
import { taskStore } from "../stores/tasks";
import { toast } from "../stores/toastStore";
import { perform, type Step } from "../stores/undo";
import type { MenuEntry } from "../ui/menu";
import {
    assign,
    edit,
    groupOf,
    HUES,
    loadShelf,
    paperOf,
    shelf,
    standingOf,
    type Layout,
    type Standing,
} from "./shelf";
import { s } from "./strings";

/** 做一步可撤销的事。还不知道论文原来归在哪里时不能做，做了就撤不回去 */
function act(step: Omit<Step, "queued">): Promise<boolean> {
    if (shelf.loaded) return perform({ ...step, queued: true });
    toast.err(s.notReady);
    return Promise.resolve(false);
}

/** 几件事算作一步：界面一起变，写入各自排队 */
const together = (...parts: (() => Promise<unknown>)[]): Promise<unknown> =>
    batch(() => Promise.all(parts.map((part) => part())));

/**
 * 同一篇的几个译本总是一起归类、一起标记，给出任意一个就够。
 * ids 是全部译本，count 是几篇，name 是第一篇的题目。
 */
function wholePapers(tasks: readonly string[]) {
    const keys = new Map(
        taskStore.state.tasks.map((row) => [
            row.task_id,
            canonArxivKey(row.arxiv_id) || row.task_id,
        ]),
    );
    const keyOf = (id: string) => keys.get(id) ?? id;
    const chosen = new Set(tasks.map(keyOf));
    const first = taskStore.task(tasks[0] ?? "");
    return {
        ids: [
            ...new Set([
                ...tasks,
                ...[...keys.keys()].filter((id) => chosen.has(keyOf(id))),
            ]),
        ],
        count: chosen.size,
        name: paperOf(tasks[0])?.title_zh || (first ? paperLabel(first) : ""),
    };
}

/** 按 keyOf 分成几堆 */
function pile<K>(
    ids: readonly string[],
    keyOf: (id: string) => K,
): [K, string[]][] {
    const piles = new Map<K, string[]>();
    for (const id of ids) {
        const key = keyOf(id);
        const same = piles.get(key);
        if (same) same.push(id);
        else piles.set(key, [id]);
    }
    return [...piles];
}

/** 几篇现在的样子，还没读到信息的不在其中 */
const lookOf = (ids: readonly string[]): Map<string, Standing> =>
    new Map(
        ids.flatMap((id) => {
            const paper = paperOf(id);
            return paper ? [[id, standingOf(unwrap(paper))] as const] : [];
        }),
    );

/** 让屏幕上的几项回到原来的样子 */
const back =
    (before: Map<string, Standing>, names: readonly (keyof Standing)[]) =>
    (draft: Layout): void => {
        for (const [id, was] of before)
            assign(
                draft,
                [id],
                Object.fromEntries(names.map((name) => [name, was[name]])),
            );
    };

// ---------------------------------------------------------------- 归类

const FILED = { decided: true, suggestion: null };

const place = (ids: readonly string[], group_id: string | null) =>
    edit({ action: "move", task_ids: [...ids], group_id }, (draft) =>
        assign(draft, ids, { ...FILED, group_id }),
    );

/** 记下每篇原来归在哪里，返回放回原处的办法 */
function remember(ids: readonly string[]): () => Promise<unknown> {
    const before = lookOf(ids);
    const undecide = (task_ids: string[]) =>
        edit(
            { action: "forget", task_ids },
            back(before, ["group_id", "decided", "suggestion"]),
        );
    const piles = pile(ids, (id) => {
        const was = before.get(id);
        return was?.decided ? was.group_id : undefined;
    });
    return () =>
        together(
            ...piles.map(
                ([group, members]) =>
                    () =>
                        group === undefined
                            ? undecide(members)
                            : place(members, group),
            ),
        );
}

/** 移到一个分组；group 为空表示移出分组。papers 是任务 ID，每篇给一个就行 */
export function moveTo(
    papers: readonly string[],
    group: string | null,
): Promise<boolean> {
    const { ids, count, name } = wholePapers(papers);
    const to = groupOf(group)?.name;
    return act({
        key: "library:move",
        label: to ? s.moved(count, name, to) : s.unfiledDone(count, name),
        about: ids,
        redo: () => place(ids, group),
        undo: remember(ids),
    });
}

/** 不采纳建议，论文留在未分组，以后也不再建议 */
export function dismissSuggestion(paper: string): Promise<boolean> {
    const { ids } = wholePapers([paper]);
    return act({
        key: "library:move",
        label: s.dismissed,
        about: ids,
        redo: () => place(ids, null),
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
        assign(
            draft,
            Object.keys(draft.papers).filter(
                (task) => draft.papers[task].group_id === id,
            ),
            { group_id: null },
        );
    });

/** 建立一组并收入 ids；写入时收哪几篇可以另由 members 给出 */
function addGroup(
    { id, name, hue }: LibraryGroup,
    ids: readonly string[],
    members?: () => Promise<string[]>,
): Promise<LibraryChange> {
    const action = (task_ids: readonly string[]): LibraryAction => ({
        action: "create",
        group_id: id,
        name,
        hue: hue as Hue,
        task_ids: [...task_ids],
    });
    return edit(
        members ? async () => action(await members()) : action(ids),
        (draft) => {
            draft.groups = [...draft.groups, { id, name, hue }];
            assign(draft, ids, { ...FILED, group_id: id });
        },
    );
}

const sortGroups = (order: readonly string[]) =>
    edit({ action: "arrange", group_ids: [...order] }, (draft) => {
        const at = ({ id }: LibraryGroup) =>
            order.includes(id) ? order.indexOf(id) : order.length;
        draft.groups = [...draft.groups].sort((a, b) => at(a) - at(b));
    });

/** 新建分组，可同时收入几篇论文 */
export function createGroup(
    title: string,
    papers: readonly string[] = [],
    hue: Hue = nextHue(),
): Promise<boolean> {
    const { ids, count, name } = wholePapers(papers);
    const group = { id: newId(), name: title, hue };
    const back = remember(ids);
    return act({
        key: "library:group",
        label: ids.length
            ? s.createdWith(count, name, title)
            : s.created(title),
        about: ids,
        redo: () => addGroup(group, ids),
        undo: () => together(() => dropGroup(group.id), back),
    });
}

export function deleteGroup(id: string): Promise<boolean> {
    const group = { ...unwrap(groupOf(id)!) };
    const order = shelf.groups.map((other) => other.id);
    const seen = Object.keys(shelf.papers).filter(
        (task) => shelf.papers[task].group_id === id,
    );
    let gone: Promise<LibraryChange>;
    return act({
        key: "library:group",
        label: s.deleted(group.name),
        redo: () => (gone = dropGroup(id)),
        undo: () =>
            together(
                // 组里原来有谁，以删除时服务端说的为准：这里不一定都看得到
                () =>
                    addGroup(group, seen, async () =>
                        Object.keys((await gone).papers),
                    ),
                () => sortGroups(order),
            ),
    });
}

/** 改名或换色 */
function revise(
    id: string,
    label: string,
    next: { name: string } | { hue: Hue },
): Promise<boolean> {
    const { name, hue } = groupOf(id)!;
    const write = (value: typeof next) =>
        edit(
            "name" in value
                ? { action: "rename", group_id: id, name: value.name }
                : { action: "color", group_id: id, hue: value.hue },
            (draft) => {
                draft.groups = draft.groups.map((group) =>
                    group.id === id ? { ...group, ...value } : group,
                );
            },
        );
    return act({
        key: "library:group",
        label,
        redo: () => write(next),
        undo: () => write("name" in next ? { name } : { hue: hue as Hue }),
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
    return act({
        key: "library:group",
        label: s.arranged,
        redo: () => sortGroups(order),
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

/**
 * 撤销时该写哪一种。亲手标过的写回原来的标记，没标过的撤回标记，仍按读到的位置判断；
 * 标为未读之后又读了一些的，那个标记已经不起作用，也算没标过。
 */
const markOf = (was?: Standing) =>
    was?.marked && was.reading === "finished"
        ? "read"
        : was?.marked && was.reading === "unopened"
          ? "unread"
          : "unmark";

export function markRead(
    papers: readonly string[],
    finished: boolean,
): Promise<boolean> {
    const { ids, count, name } = wholePapers(papers);
    const before = lookOf(ids);
    const piles = pile(ids, (id) => markOf(before.get(id)));
    const next: Partial<Standing> = finished
        ? { reading: "finished", marked: true }
        : { reading: "unopened", marked: true, place: null };
    return act({
        key: "library:read",
        label: (finished ? s.finishedDone : s.unfinishedDone)(count, name),
        about: ids,
        redo: () =>
            edit(
                { action: finished ? "read" : "unread", task_ids: ids },
                (draft) => assign(draft, ids, next),
            ),
        undo: () =>
            together(
                ...piles.map(
                    ([action, task_ids]) =>
                        () =>
                            edit(
                                { action, task_ids },
                                back(before, ["reading", "marked", "place"]),
                            ),
                ),
            ),
    });
}

/**
 * 让当前模型写一份要点与关键词，会用掉渠道额度，由调用处先说明。要等上几分钟，所以不和
 * 别的改动排在一起，写好了再读回来。
 */
export async function enrichPaper(task_id: string): Promise<boolean> {
    try {
        await api.editLibrary({ action: "enrich", task_id });
    } catch (cause) {
        toast.err(apiErrText(cause));
        return false;
    }
    await loadShelf();
    return true;
}
