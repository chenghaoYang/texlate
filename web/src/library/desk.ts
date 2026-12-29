// 论文库页的状态：在看哪一组、搜什么、筛什么、怎么排，由此得到清单与选中。
// 筛选、选中和滚动位置放在模块里，读完一篇回来时还在原处。

import {
    createEffect,
    createMemo,
    createSignal,
    on,
    onCleanup,
    onMount,
} from "solid-js";
import { peekPaper, type Step } from "../explore/papers";
import { searchWords } from "../library";
import { lookAround } from "../paper/roam";
import { hrefOf, navigate, navSeq, route } from "../router";
import { taskStore } from "../stores/tasks";
import { cardOf } from "./card";
import { entriesOf, publishedOf, stateOf, type Entry } from "./entries";
import {
    hasTag,
    MARKS,
    matchesText,
    passes,
    STATES,
    textOf,
    type Tag,
} from "./filters";
import { rowsOf, walk, type Walk } from "./gridNav";
import { isKept } from "./saved";
import { NOTHING, pickOne, settle, type Selection } from "./selection";
import { groupOf, paperOf, shelf, touched } from "./shelf";
import { month, s } from "./strings";
import { arrange, sort, type Sort } from "./view";

const FLASH_MS = 700;

/** 地址里代表「未分组」与「待确认」的写法 */
export const UNFILED = "none";
export const REVIEW = "review";

const [tags, setTags] = createSignal<ReadonlySet<Tag>>(new Set());
const [selection, setSelection] = createSignal<Selection>(NOTHING);
/** 刚删除、列表接口还没更新的任务，先不显示 */
const [gone, setGone] = createSignal<ReadonlySet<string>>(new Set());
/** 每个范围各记一处：最上面露出的那一篇和它离顶部多远 */
const places = new Map<string, { id: string; offset: number }>();

/** 测试用：清空筛选、选中与滚动位置 */
export function resetDesk(): void {
    setTags(new Set<Tag>());
    setSelection(NOTHING);
    setGone(new Set<string>());
    places.clear();
}

const hide = (ids: readonly string[], hidden: boolean): void => {
    setGone((now) =>
        hidden
            ? new Set([...now, ...ids])
            : new Set([...now].filter((id) => !ids.includes(id))),
    );
};

export interface Section {
    key: string;
    /** 不分段时为空 */
    title: string;
    hue?: number;
    ids: string[];
}

export const readable = (entry: Entry): boolean =>
    /^(unread|reading|finished)$/.test(stateOf(entry));

const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((id, i) => id === b[i]);

export const itemId = (id: string): string => `lib-${id}`;
export const itemOf = (id: string): HTMLElement | null =>
    document.getElementById(itemId(id));
/** 速览与拖动从封面开始，不带下面的文字 */
export const coverElement = (id: string): Element | null =>
    itemOf(id)?.querySelector(".paper-face, .proof") ?? itemOf(id);

export function createDesk() {
    const here = () => {
        const now = route();
        return now.page === "tasks" ? now : undefined;
    };
    const scope = () => here()?.group ?? "";
    const [query, setQuery] = createSignal(here()?.query ?? "");

    // -------------------------------------------------------- 清单

    const all = createMemo(() =>
        entriesOf(
            gone().size
                ? taskStore.state.tasks.filter(
                      (row) => !gone().has(row.task_id),
                  )
                : taskStore.state.tasks,
            paperOf,
        ),
    );
    const inScope = createMemo(() => {
        const group = scope();
        if (!group) return all();
        return all().filter(({ paper }) =>
            group === REVIEW
                ? !!paper?.suggestion
                : (paper?.group_id ?? UNFILED) === group,
        );
    });
    const texts = createMemo(
        () =>
            new Map(
                all().map((entry) => [
                    entry.id,
                    textOf(entry, groupOf(entry.paper?.group_id)?.name),
                ]),
            ),
    );
    const found = createMemo(() => {
        const words = searchWords(query());
        return words.length
            ? inScope().filter((entry) =>
                  matchesText(entry, words, texts().get(entry.id) ?? ""),
              )
            : inScope();
    });
    const counts = createMemo(() => {
        const list = found();
        return new Map(
            [...STATES, ...MARKS].map((tag) => [
                tag,
                list.filter((entry) => hasTag(entry, tag, isKept)).length,
            ]),
        );
    });
    const rank = (entry: Entry) => {
        const at = shelf.groups.findIndex(
            (group) => group.id === entry.paper?.group_id,
        );
        return at < 0 ? shelf.groups.length : at;
    };
    /** 已经在看某一组时，按分组排没有意义，改按添加时间 */
    const order = (): Sort =>
        scope() && sort.get() === "group" ? "added" : sort.get();
    const shown = createMemo(() =>
        arrange(
            found().filter((entry) => passes(entry, tags(), isKept)),
            order(),
            rank,
        ),
    );
    const byId = createMemo(
        () => new Map(shown().map((entry) => [entry.id, entry])),
    );
    const ids = createMemo(() => shown().map((entry) => entry.id), [], {
        equals: same,
    });

    /** 按分组或按发表时间排时分段显示，其余一段到底 */
    const sections = createMemo<Section[]>(() => {
        const by = order();
        const split = by === "published" || by === "group";
        if (!split || shown().length < 2)
            return [{ key: "", title: "", ids: ids() }];
        const out: Section[] = [];
        for (const entry of shown()) {
            const group = groupOf(entry.paper?.group_id);
            const key =
                by === "group"
                    ? (group?.id ?? UNFILED)
                    : publishedOf(entry.task);
            if (out.at(-1)?.key !== key)
                out.push({
                    key,
                    title:
                        by === "group"
                            ? (group?.name ?? s.unfiled)
                            : key
                              ? month(key)
                              : s.noDate,
                    hue: by === "group" ? group?.hue : undefined,
                    ids: [],
                });
            out.at(-1)!.ids.push(entry.id);
        }
        return out;
    });

    // -------------------------------------------------------- 地址与筛选

    /** 自己改写地址的那一次，不当作用户又点了一下侧栏 */
    let own = -1;
    const go = (next: { query?: string; group?: string }) => {
        own = navSeq() + 1;
        navigate({ page: "tasks", ...next }, { replace: true });
    };

    // 浏览器限制每半分钟改一百次地址，输入停下来再写
    let pending: number | undefined;
    const flush = () => {
        if (pending === undefined) return;
        window.clearTimeout(pending);
        pending = undefined;
        if (here()) go({ query: query(), group: scope() });
    };
    onCleanup(() => window.clearTimeout(pending));
    const search = (text: string) => {
        setQuery(text);
        window.clearTimeout(pending);
        pending = window.setTimeout(flush, 250);
    };
    // 从别处带着新的搜索词或分组过来时，先前的筛选不再适用
    createEffect(
        on(
            () => [scope(), here()?.query ?? ""] as const,
            ([group, text], before) => {
                if (pending !== undefined || !here()) return;
                if (before && (group !== before[0] || text !== query()))
                    setTags(new Set<Tag>());
                setQuery(text);
            },
        ),
    );
    const toggleTag = (tag: Tag) =>
        setTags((now) => {
            const next = new Set(now);
            if (!next.delete(tag)) next.add(tag);
            return next;
        });
    /** 清除搜索与筛选，返回能恢复原样的函数 */
    const clearFilters = () => {
        const before = { tags: tags(), query: query() };
        setTags(new Set<Tag>());
        search("");
        return () => {
            setTags(before.tags);
            search(before.query);
        };
    };

    // -------------------------------------------------------- 选中与速览

    createEffect(
        on(ids, (now, before) =>
            setSelection((s) => settle(s, before ?? now, now)),
        ),
    );
    const picked = createMemo(() =>
        shown().filter((entry) => selection().picked.has(entry.id)),
    );
    /** 键盘归别处的控件时为真：选中的变灰，也没有当前项 */
    const [quiet, setQuiet] = createSignal(false);
    /** 命令与快捷键的对象：选中的那些，一篇没选时是当前项 */
    const current = createMemo(() => {
        if (picked().length) return picked();
        const at = quiet() ? undefined : byId().get(selection().cursor ?? "");
        return at ? [at] : [];
    });
    let columns = () => 1;
    const reveal = (id: string) =>
        itemOf(id)?.scrollIntoView({ block: "nearest" });

    let column = 0;
    /** 从光标走一步，返回走到的那一项；到头时没有 */
    const next = (key: string, from: Walk): Walk | undefined => {
        const rows = rowsOf(
            sections().map((section) => section.ids.length),
            columns(),
        );
        const to = walk(from, key, rows);
        return to.index === from.index ? undefined : to;
    };
    const cursor = (): Walk => {
        const { cursor, anchor } = selection();
        return { index: ids().indexOf(cursor ?? anchor ?? ""), column };
    };
    /** 方向键：返回应该落到的那一篇 */
    const stride = (key: string): string | undefined => {
        const to = next(key, cursor());
        if (!to) return undefined;
        column = to.column;
        return ids()[to.index];
    };
    /** 选中变了而不是走过去的，之后上下走要从新的这一列开始 */
    const land = (id: string) => {
        let at = ids().indexOf(id);
        for (const section of sections()) {
            if (at < section.ids.length) break;
            at -= section.ids.length;
        }
        column = Math.max(0, at) % columns();
    };

    /** 第几项；还不能读的不算 */
    const readableAt = (index: number): Entry | undefined => {
        const entry = byId().get(ids()[index]);
        return entry && readable(entry) ? entry : undefined;
    };
    /** 往一个方向走，跳过还不能读的 */
    const onward = (key: string, from: Walk): Walk | undefined => {
        let to = next(key, from);
        while (to && !readableAt(to.index)) to = next(key, to);
        return to;
    };
    const step: Step = (key) => {
        const to = onward(key, cursor());
        const entry = to && readableAt(to.index);
        if (!entry) return undefined;
        column = to.column;
        setSelection(pickOne(entry.id));
        reveal(entry.id);
        return { paper: cardOf(entry), origin: coverElement(entry.id) };
    };
    step.near = () =>
        lookAround(
            cursor().index,
            (index, key) => onward(key, { index, column })?.index,
        ).flatMap((index) => {
            const entry = readableAt(index);
            return entry ? [cardOf(entry)] : [];
        });
    const peek = (entry: Entry) =>
        peekPaper(cardOf(entry), coverElement(entry.id), step);

    /** 撤销之后让受影响的那几篇回到眼前并亮一下 */
    const flash = (tasks: readonly string[]) => {
        const items = all().filter((entry) =>
            entry.editions.some((task) => tasks.includes(task.task_id)),
        );
        items.forEach((entry, index) => {
            const el = itemOf(entry.id);
            if (!el) return;
            if (!index) el.scrollIntoView({ block: "nearest" });
            el.dataset.flash = "";
            window.setTimeout(() => delete el.dataset.flash, FLASH_MS);
        });
    };
    createEffect(on(touched, flash, { defer: true }));

    return {
        scope,
        query,
        search,
        flush,
        wrote: (seq: number) => seq === own,
        tags,
        toggleTag,
        clearFilters,
        all,
        inScope,
        found,
        counts,
        order,
        sections,
        ids,
        entry: (id: string) => byId().get(id),
        hide,
        flash,
        selection,
        select: (next: Selection) => void setSelection(next),
        picked,
        current,
        quiet,
        setQuiet,
        stride,
        land,
        reveal,
        peek,
        setColumns: (read: () => number) => (columns = read),
        filtered: () => !!query().trim() || tags().size > 0,
    };
}
export type Desk = ReturnType<typeof createDesk>;

// ---------------------------------------------------------------- 滚动位置

/**
 * 按条目记住滚动位置：回来时让原来最上面那一篇落在原来的高度，窗口宽度或封面
 * 大小变了也不会错位。再点一次侧栏里的当前位置则回到顶部。
 */
export function keepPlace(page: () => HTMLElement, desk: Desk): void {
    const top = () => page().getBoundingClientRect().top;
    const store = () => {
        const edge = top();
        const first =
            page().scrollTop > 0
                ? [
                      ...page().querySelectorAll<HTMLElement>("[data-paper]"),
                  ].find((el) => el.getBoundingClientRect().bottom > edge)
                : undefined;
        if (first)
            places.set(desk.scope(), {
                id: first.dataset.paper!,
                offset: first.getBoundingClientRect().top - edge,
            });
        else places.delete(desk.scope());
    };
    const restore = () => {
        const place = places.get(desk.scope());
        const el = place && itemOf(place.id);
        page().scrollTop = 0;
        if (el)
            page().scrollTop +=
                el.getBoundingClientRect().top - top() - place.offset;
    };
    onMount(() => {
        let idle: number | undefined;
        const later = () => {
            window.clearTimeout(idle);
            idle = window.setTimeout(store, 120);
        };
        const root = page();
        root.addEventListener("scroll", later, { passive: true });
        onCleanup(() => {
            window.clearTimeout(idle);
            root.removeEventListener("scroll", later);
            store();
        });
    });
    createEffect(
        on([desk.scope, () => taskStore.state.loaded], ([, ready]) => {
            if (ready) queueMicrotask(restore);
        }),
    );
    let last = "";
    createEffect(
        on(navSeq, (seq) => {
            const now = route().page === "tasks" ? hrefOf(route()) : "";
            if (now && now === last && !desk.wrote(seq))
                page().scrollTo({ top: 0, behavior: "smooth" });
            last = now;
        }),
    );
}
