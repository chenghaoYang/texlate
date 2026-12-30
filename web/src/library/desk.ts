// 论文库页的状态：在看哪一组、搜什么、筛什么、怎么排，由此得到清单与选中。
// 筛选和选中放在模块里，读完一篇回来时还在。

import {
    createEffect,
    createMemo,
    createSignal,
    on,
    onCleanup,
} from "solid-js";
import { peekPaper, type Step } from "../explore/papers";
import { hasWords, searchWords } from "../library";
import { lookAround } from "../paper/roam";
import { navigate, navSeq, route } from "../router";
import { touched } from "../stores/undo";
import { cardOf } from "./card";
import { publishedOf, stateOf, type Entry } from "./entries";
import { passes, tagsOf, textOf, textsOf, type Tag } from "./filters";
import { rowsOf, walk, type Walk } from "./gridNav";
import { isKept } from "./saved";
import { NOTHING, pickOne, settle, type Selection } from "./selection";
import { entries, groupOf, REVIEW, shelf, states, UNFILED } from "./shelf";
import { month, s } from "./strings";
import { arrange, sort, type Sort } from "./view";

const FLASH_MS = 700;

const [tags, setTags] = createSignal<ReadonlySet<Tag>>(new Set());
const [selection, setSelection] = createSignal<Selection>(NOTHING);

/** 测试用：清空筛选与选中 */
export function resetDesk(): void {
    setTags(new Set<Tag>());
    setSelection(NOTHING);
}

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
/** 一篇的封面，不带下面的文字；离画面远的还没有画出来 */
export const drawnCover = (id: string): Element | null =>
    itemOf(id)?.querySelector(".paper-face, .proof") ?? null;
/** 速览从封面放大，也缩回封面 */
export const coverElement = (id: string): Element | null =>
    drawnCover(id) ?? itemOf(id);

export function createDesk() {
    const here = () => {
        const now = route();
        return now.page === "tasks" ? now : undefined;
    };
    const scope = () => here()?.group ?? "";
    const [query, setQuery] = createSignal(here()?.query ?? "");

    // -------------------------------------------------------- 清单

    const inScope = createMemo(() => {
        const group = scope();
        if (!group) return entries();
        return entries().filter(({ paper }) =>
            group === REVIEW
                ? !!paper?.suggestion
                : (paper?.group_id ?? UNFILED) === group,
        );
    });
    const words = createMemo(() => searchWords(query()));
    const searching = createMemo(() => words().length > 0);
    /** 每篇能搜到的文字。开始搜索时备好，之后每敲一个字只是在里面找 */
    const texts = createMemo(
        () =>
            new Map(
                (searching() ? entries() : []).map((entry) => [
                    entry.id,
                    textsOf(
                        entry,
                        textOf(entry, groupOf(entry.paper?.group_id)?.name),
                    ),
                ]),
            ),
    );
    const found = createMemo(() => {
        if (!searching()) return inScope();
        const [all, wanted] = [texts(), words()];
        return inScope().filter(({ id }) =>
            all.get(id)?.some((text) => hasWords(text, wanted)),
        );
    });
    const tagged = createMemo(() => {
        const now = states();
        return new Map(
            entries().map((entry) => [
                entry.id,
                tagsOf(entry, now.get(entry.id)!, isKept(entry)),
            ]),
        );
    });
    const counts = createMemo(() => {
        const all = tagged();
        const sum = new Map<Tag, number>();
        for (const { id } of found())
            for (const tag of all.get(id)!)
                sum.set(tag, (sum.get(tag) ?? 0) + 1);
        return sum;
    });
    const rank = createMemo(
        () => new Map(shelf.groups.map((group, index) => [group.id, index])),
    );
    /** 已经在看某一组时，按分组排没有意义，改按添加时间 */
    const order = (): Sort =>
        scope() && sort.get() === "group" ? "added" : sort.get();
    const shown = createMemo(() => {
        const [all, wanted, at] = [tagged(), tags(), rank()];
        return arrange(
            wanted.size
                ? found().filter(({ id }) => passes(all.get(id)!, wanted))
                : found(),
            order(),
            ({ paper }) => at.get(paper?.group_id ?? "") ?? at.size,
        );
    });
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
    const picked = createMemo(() => {
        const { picked } = selection();
        return picked.size ? shown().filter(({ id }) => picked.has(id)) : [];
    });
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

    const [lit, setLit] = createSignal<ReadonlySet<string>>(new Set());
    /** 撤销之后让受影响的那几篇回到眼前并亮一下 */
    const flash = (tasks: readonly string[]) => {
        const moved = new Set(tasks);
        const now = new Set(
            shown()
                .filter(({ editions }) =>
                    editions.some((task) => moved.has(task.task_id)),
                )
                .map(({ id }) => id),
        );
        const [first] = now;
        if (!first) return;
        reveal(first);
        setLit(now);
        window.setTimeout(
            () => setLit((lit) => (lit === now ? new Set<string>() : lit)),
            FLASH_MS,
        );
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
        all: entries,
        inScope,
        found,
        counts,
        order,
        sections,
        ids,
        entry: (id: string) => byId().get(id),
        selection,
        select: (next: Selection) => void setSelection(next),
        picked,
        current,
        quiet,
        setQuiet,
        stride,
        land,
        reveal,
        lit,
        peek,
        setColumns: (read: () => number) => (columns = read),
    };
}
export type Desk = ReturnType<typeof createDesk>;
