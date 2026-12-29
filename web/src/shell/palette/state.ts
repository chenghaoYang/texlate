// state —— 面板开着时的状态：在第几层、打了什么、列出哪些行、高亮在哪一行。
// 只算不画，画法见 Palette.tsx。

import {
    batch,
    createEffect,
    createMemo,
    createResource,
    createSignal,
    on,
    onCleanup,
    untrack,
} from "solid-js";
import { api } from "../../api/client";
import { createDebouncedAxSearch } from "../../arxivSearch";
import { loadSaved } from "../../explore/papers";
import { parseArxivId } from "../../home/search";
import { searchText } from "../../library";
import { textOf } from "../../library/filters";
import { settingsStore } from "../../stores/settings";
import { commandSets, type Command } from "../../ui/commands";
import { readingEntry } from "../reading";
import { readQuery } from "./match";
import {
    byRank,
    listed,
    namesOf,
    rate,
    searchAll,
    type Found,
    type Kind,
} from "./results";
import {
    chapters,
    entries,
    fallbacks,
    fromArxiv,
    fromCommand,
    fromEntry,
    groups,
    nested,
    plainCommands,
    saved,
    settings,
    threads,
    translate,
    usable,
} from "./sources";
import { pt } from "./strings";

interface Level {
    /** 从哪条命令进来的，最外层没有 */
    from?: Command;
    typed: string;
    /** 高亮的那一行；没有指定或已经不在时是第一行 */
    at?: string;
}

/** 一行：一条结果，或「再显示几个」 */
export interface Row {
    id: string;
    found?: Found;
    more?: { kind: Kind; count: number };
}
export interface Block {
    key: string;
    /** 空的不画标题 */
    title: string;
    rows: Row[];
}

/** 没输入时，对当前对象的操作和最近的论文各先给几条 */
const FIRST = 5;
/** arXiv 上搜到的最多给几条 */
const OUTSIDE = 5;

const HAN = /\p{Script=Han}/u;
/** 外部搜索只认英文，太短的词也搜不出有用的 */
const worthAsking = (typed: string): boolean =>
    (typed.match(/[a-z]/gi)?.length ?? 0) >= 3 &&
    !HAN.test(typed) &&
    !parseArxivId(typed);

const rowsOf = (found: Found[], prefix = ""): Row[] =>
    found.map((item) => ({ id: prefix + item.result.id, found: item }));
const more = (kind: Kind, count: number): Row => ({
    id: `more:${kind}`,
    more: { kind, count },
});
const sameId = (a: string | null | undefined, b: string): boolean =>
    a?.replace(/v\d+$/, "") === b.replace(/v\d+$/, "");

export function createPalette(at?: Command) {
    // 只取打开那一刻的命令：面板盖住页面之后，指针下的论文就变了
    const sets = untrack(commandSets);
    const subject = sets.find(
        (set) =>
            set.subject &&
            set.commands.some((command) =>
                at ? command.id === at.id : usable(command),
            ),
    );
    const plain = plainCommands(sets);
    const open = untrack(readingEntry)?.id;

    const [levels, setLevels] = createSignal<Level[]>([
        { typed: "" },
        ...(at ? [{ from: at, typed: "" }] : []),
    ]);
    const [dropped, setDropped] = createSignal(false);
    /** 点过「再显示几个」的组 */
    const [opened, setOpened] = createSignal<ReadonlySet<string>>(new Set());

    const level = () => levels().at(-1)!;
    const change = (next: Partial<Level>) =>
        setLevels((list) => [
            ...list.slice(0, -1),
            { ...list.at(-1)!, ...next },
        ]);
    const from = createMemo(() => level().from);
    // 单独记住打了什么：高亮移动时 level 也会变，不能因此重新搜一遍
    const typed = createMemo(() => level().typed);
    const query = createMemo(() => readQuery(typed()));
    const acting = () => (dropped() ? undefined : subject);
    const actions = () =>
        (acting()?.commands ?? [])
            .filter(usable)
            .map((command) => fromCommand(command, "action"));

    // ---------------------------------------------------- 能搜到的东西

    /** 面板画出来之后再整理能搜的东西，打开不必等它，打第一个字时已经好了 */
    const [settledIn, setSettledIn] = createSignal(false);
    const warm = setTimeout(() => {
        setSettledIn(true);
        untrack(everything).forEach(namesOf);
    }, 60);
    onCleanup(() => clearTimeout(warm));
    const searching = createMemo<boolean>(
        (was) => was || settledIn() || !!query().text,
        false,
    );
    const papers = createMemo(entries);
    const [asked] = createResource(
        () => searching() && !settingsStore.serverMode(),
        () => api.asks().catch(() => undefined),
    );
    const everything = createMemo(() => {
        if (!searching()) return [];
        const mine = acting();
        return [
            ...actions(),
            ...(mine ? nested([mine], "action") : []),
            ...plain.places,
            ...plain.others,
            ...nested(
                sets.filter((set) => !set.subject),
                "command",
            ),
            ...papers().map(fromEntry),
            ...groups(),
            ...chapters(papers(), open),
            ...threads(asked()),
            ...saved(),
            ...settings(),
        ];
    });
    const texts = createMemo(() =>
        searching() ? papers().map((entry) => searchText(textOf(entry))) : [],
    );
    // 各自记住结果：arXiv 那边有了动静，不必把本地的再比一遍
    const found = createMemo(() =>
        from() || !query().text
            ? []
            : searchAll(query(), everything(), opened()),
    );
    /** 全文里提到它的论文数 */
    const mentions = createMemo(() => {
        const { words } = query();
        if (from() || !words.length) return 0;
        return texts().filter((body) =>
            words.every((word) => body.includes(word)),
        ).length;
    });

    // ---------------------------------------------------- arXiv

    const [outside, setOutside] = createSignal<{
        state: "off" | "busy" | "ready" | "failed";
        rows: Found[];
    }>({ state: "off", rows: [] });
    let alive = true;
    const arxiv = createDebouncedAxSearch({
        alive: () => alive,
        gate: (typed) => !worthAsking(typed),
        onClear: () => setOutside({ state: "off", rows: [] }),
        onResult: (hits) =>
            setOutside({
                state: "ready",
                rows: listed(
                    hits
                        .flatMap((hit) => fromArxiv(hit) ?? [])
                        .slice(0, OUTSIDE),
                ),
            }),
        onError: () => setOutside({ state: "failed", rows: [] }),
    });
    onCleanup(() => {
        alive = false;
        arxiv.cancel();
    });
    /** 打的字母已经对上了汉字，那就是拼音，不拿去搜英文 */
    const sounded = createMemo(
        () =>
            !!query().sound &&
            found().some(({ rows }) =>
                rows.some(({ result, marks }) =>
                    marks.some((i) => HAN.test(result.label[i]!)),
                ),
            ),
    );
    createEffect(
        on(
            () => (from() || sounded() ? "" : query().text),
            (text) => {
                // 新结果到之前，上一次的先留着
                if (worthAsking(text))
                    setOutside((now) => ({ state: "busy", rows: now.rows }));
                arxiv.feed(text);
            },
            { defer: true },
        ),
    );

    // ---------------------------------------------------- 下一层

    const inside = createMemo(() => from()?.children?.());
    const [late] = createResource(
        () => {
            const found = inside();
            return found instanceof Promise ? found : undefined;
        },
        (found) => found,
    );
    /** 正在取数据时没有 */
    const choices = (): Command[] | undefined => {
        const found = inside();
        if (found instanceof Promise)
            return late.state === "ready" ? late() : undefined;
        return found;
    };
    const chosen = (): Block[] => {
        const list = (choices() ?? [])
            .filter(usable)
            .map((command) => fromCommand(command, "action"));
        const { text } = query();
        const found = text
            ? list.flatMap((item) => rate(query(), item) ?? []).sort(byRank)
            : listed(list);
        const other = from()?.otherwise;
        const taken = list.some((item) => searchText(item.label) === text);
        if (text && other && choices() && !taken)
            found.push(
                ...listed([fromCommand(other(typed().trim()), "action")]),
            );
        return [{ key: "inside", title: "", rows: rowsOf(found) }];
    };

    // ---------------------------------------------------- 最外层

    const resting = (): Block[] => {
        const mine = listed(actions());
        // 只多出一条时直接显示，不为它单设一行
        const all = opened().has("action") || mine.length <= FIRST + 1;
        const recent = papers()
            .filter((entry) => entry.task.last_read_at && entry.id !== open)
            .slice(0, FIRST);
        const block = (key: "recent" | "places" | "command", rows: Row[]) => ({
            key,
            title: pt.groups[key],
            rows,
        });
        return [
            {
                key: "action",
                title: "",
                rows: all
                    ? rowsOf(mine)
                    : [
                          ...rowsOf(mine.slice(0, FIRST)),
                          more("action", mine.length - FIRST),
                      ],
            },
            block("recent", rowsOf(listed(recent.map(fromEntry)), "recent-")),
            block("places", rowsOf(listed(plain.places))),
            block(
                "command",
                rowsOf(listed(plain.others.filter((item) => !item.rare))),
            ),
        ];
    };
    const answers = (): Block[] => {
        const input = typed().trim();
        const { text } = query();
        const id = parseArxivId(input);
        const known =
            id &&
            papers().find((entry) =>
                entry.editions.some((task) => sameId(task.arxiv_id, id)),
            );
        const long = text.length > 1 || HAN.test(text);
        return [
            // 贴进来的 arXiv 编号总排第一
            {
                key: "id",
                title: "",
                rows: id
                    ? rowsOf(
                          listed([known ? fromEntry(known) : translate(id)]),
                          "id-",
                      )
                    : [],
            },
            ...found().map(({ kind, rows, more: rest }) => ({
                key: kind as string,
                title: pt.groups[kind as keyof typeof pt.groups],
                rows: [...rowsOf(rows), ...(rest ? [more(kind, rest)] : [])],
            })),
            {
                key: "fallback",
                title: found().length || id ? pt.groups.fallback : "",
                rows: long
                    ? rowsOf(
                          listed(
                              fallbacks(input, mentions(), acting()?.papers),
                          ),
                      )
                    : [],
            },
            {
                key: "arxiv",
                title: pt.groups.arxiv,
                rows: rowsOf(outside().rows),
            },
        ];
    };

    // ---------------------------------------------------- 交给界面

    const blocks = createMemo<Block[]>(() =>
        (from() ? chosen() : query().text ? answers() : resting()).filter(
            (block) => block.rows.length,
        ),
    );
    const rows = createMemo(() => blocks().flatMap((block) => block.rows));
    const active = createMemo(() => {
        const { at } = level();
        const list = rows();
        return list.find((row) => row.id === at) ?? list[0];
    });

    /** 没有本地结果时的一句话 */
    const note = (): string | undefined => {
        const input = typed().trim();
        if (from()) {
            if (late.state === "errored") return pt.failed;
            if (!choices()) return pt.loading;
            if (rows().length) return undefined;
            return input ? pt.noneHere(input) : pt.empty;
        }
        if (!input) return undefined;
        const local = blocks().some(
            (block) => block.key !== "fallback" && block.key !== "arxiv",
        );
        return local ? undefined : pt.none(input);
    };

    /** 单次按键到头回到另一端，按住不放到头就停 */
    const move = (by: number, held = false) => {
        const list = rows();
        const now = active();
        if (!now) return;
        const to = list.indexOf(now) + by;
        const next = held
            ? Math.max(0, Math.min(list.length - 1, to))
            : (to + list.length) % list.length;
        change({ at: list[next]!.id });
    };
    /** 跳到上一组或下一组的第一行；往上时先回到本组开头 */
    const hop = (by: 1 | -1) => {
        const list = blocks();
        const id = active()?.id;
        const here = list.findIndex((block) =>
            block.rows.some((row) => row.id === id),
        );
        if (here < 0) return;
        const first = list[here]!.rows[0]!.id === id;
        const next = list[by < 0 && !first ? here : here + by];
        if (next) change({ at: next.rows[0]!.id });
    };

    void loadSaved();

    return {
        subject: acting,
        /** 当前这一层是从哪条命令进来的，最外层没有 */
        from,
        typed,
        query,
        blocks,
        rows,
        active,
        note,
        /** 正在搜 arXiv，或没连上 */
        asking: () => !from() && outside().state === "busy",
        unreachable: () => !from() && outside().state === "failed",
        type: (typed: string) =>
            batch(() => {
                setOpened(new Set<string>());
                change({ typed, at: undefined });
            }),
        point: (id: string) => change({ at: id }),
        move,
        hop,
        enter: (command: Command) =>
            setLevels((list) => [...list, { from: command, typed: "" }]),
        /** 退回上一层，或放下当前对象；没有可退的返回 false */
        back: (): boolean => {
            if (levels().length > 1) {
                setLevels((list) => list.slice(0, -1));
                return true;
            }
            if (!acting()) return false;
            batch(() => {
                setDropped(true);
                change({ at: undefined });
            });
            return true;
        },
        /** 展开一组，高亮落在新露出的第一行上 */
        expand: (kind: Kind) => {
            const at = rows().findIndex((row) => row.more?.kind === kind);
            setOpened((now) => new Set([...now, kind]));
            const next = rows()[at];
            if (next) change({ at: next.id });
        },
    };
}
export type PaletteState = ReturnType<typeof createPalette>;
