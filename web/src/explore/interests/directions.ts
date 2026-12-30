// 研究方向的共享状态。今日的结尾、第一次选方向、「我的兴趣」和 ⌘K 里的“关注”改的是
// 同一份：屏幕上是服务端最近说的，加上还没写完的，所以改动立刻上屏，每一步都能撤销。
// 读和写排成一队，后到的答复总是更新的。

import { batch, createSignal } from "solid-js";
import { createStore, reconcile, unwrap } from "solid-js/store";
import {
    api,
    errText,
    type PaperCard,
    type Profile,
    type ProfileAction,
    type Theme,
} from "../../api/client";
import { renameGroup } from "../../library/filing";
import { groupOf, HUES } from "../../library/shelf";
import { createLine } from "../../stores/line";
import { toast } from "../../stores/toastStore";
import { perform } from "../../stores/undo";
import { amountOf } from "./lift";
import { s } from "./strings";

/** 屏幕上的一个方向 */
export interface Direction extends Theme {
    /** 从头到尾不变。刚加上的还没有编号，先靠它认；有了编号，那一格也不用重画 */
    key: string;
}

interface State {
    list: Direction[];
    /** 各个方向里的论文，按论文键取 */
    papers: Record<string, PaperCard>;
    /** 这些方向是由多少材料得出来的 */
    signals?: Profile["signals"];
    /** 至少读到过一次 */
    loaded: boolean;
    /** 最近一次没有读到 */
    failed: boolean;
}

const EMPTY: State = { list: [], papers: {}, loaded: false, failed: false };
const [state, setState] = createStore<State>(structuredClone(EMPTY));
export { state as interests };

/** 每写成一次加一。今日据此重新读书架 */
const [edited, setEdited] = createSignal(0);
export { edited };

/** 和后端一样，比较名字时不管大小写、空格与标点 */
const plain = (name: string): string =>
    name.toLowerCase().replace(/[^a-z0-9一-鿿]+/g, "");
export const alike = (a: string, b: string): boolean => plain(a) === plain(b);

/** 由分组得来的方向跟着分组叫 */
export const nameOf = (direction: Direction): string =>
    groupOf(direction.id)?.name ?? direction.name;
export const directionCalled = (name: string): Direction | undefined =>
    state.list.find((one) => alike(nameOf(one), name));

// ---------------------------------------------------------------- 服务端的样子与屏幕上的样子

/** 屏幕上怎么变。换掉整项，不改动其中的对象 */
type Change = (list: Direction[]) => Direction[];

let stored: Direction[] = [];
/** 已经上屏、还没写完的，按先后 */
const ahead = new Set<{ change: Change }>();
/** 这次会话里加上的方向：由编号找 key，由 key 找编号 */
const keys = new Map<string, string>();
const ids = new Map<string, string>();
const idOf = (key: string): string => ids.get(key) ?? key;
/** 移除后又按名字加回来的，两个 key 说的是同一个 */
const keyOf = (key: string): string => keys.get(idOf(key)) ?? key;

/** 与后端同一个次序：静音的在最后，固定的在前，其余按权重 */
const rank = (a: Direction, b: Direction): number =>
    +a.muted - +b.muted || +b.pinned - +a.pinned || b.weight - a.weight;

function draw(): void {
    let list = stored;
    for (const { change } of ahead) list = change(list);
    const next = structuredClone(list.toSorted(rank));
    setState("list", reconcile(next, { key: "key" }));
}

function accept({ themes, papers, signals }: Profile): void {
    stored = themes.map((theme) => ({ ...theme, key: keyOf(theme.id) }));
    batch(() => {
        setState("papers", reconcile(papers));
        setState({ signals, loaded: true, failed: false });
        draw();
    });
}

let line = createLine();
let reading: Promise<void> | undefined;

/** 重新读一次；没读到时留着原来的 */
export function loadDirections(): Promise<void> {
    reading ??= line(() => api.profile())
        .then(accept, () => setState({ failed: true }))
        .finally(() => (reading = undefined));
    return reading;
}

/**
 * 改一次：change 说明屏幕上怎么变，立刻生效；写什么由 action 在轮到它的时候给出；
 * learn 在采用答复之前先看一眼。没写成时屏幕回到服务端的样子，并抛出原因。
 */
async function edit(
    action: () => ProfileAction,
    change: Change,
    learn?: (themes: readonly Theme[]) => void,
): Promise<void> {
    const shown = { change };
    ahead.add(shown);
    draw();
    try {
        const answer = await line(() => api.editProfile(action()));
        ahead.delete(shown);
        learn?.(answer.themes);
        accept(answer);
        setEdited((n) => n + 1);
    } catch (cause) {
        ahead.delete(shown);
        draw();
        throw cause;
    }
}

/** 几件事算作一步：界面一起变，写入各自排队 */
const together = (parts: (() => Promise<unknown>)[]): Promise<unknown> =>
    batch(() => Promise.all(parts.map((part) => part())));

/** 这些操作的提示条互相替换 */
const KEY = "directions";

// ---------------------------------------------------------------- 加上与移除

/** 用得最少的一种颜色，与后端给新方向的相同 */
export function scarcest(used: readonly number[]): number {
    const uses = (hue: number) => used.filter((one) => one === hue).length;
    return HUES.reduce((best, hue) => (uses(hue) < uses(best) ? hue : best));
}

/** 刚加上、还没有答复的样子。没有论文的方向起点高一些，与后端一致 */
const sprout = (key: string, name: string, list: Direction[]): Direction => ({
    key,
    id: "",
    name,
    name_en: "",
    summary: "",
    keywords: [],
    queries: [],
    questions: [],
    weight: 0.7,
    tuned: false,
    trend: null,
    pinned: false,
    muted: false,
    hue: scarcest(list.map(({ hue }) => hue)),
    papers: [],
    months: [],
});

const named = (name: string): string => `name:${plain(name)}`;

/** 按名字加上。以前移除过同名的，后端会连设置带颜色一起恢复 */
function add(name: string): Promise<void> {
    const key = named(name);
    let before: Set<string>;
    return edit(
        () => {
            before = new Set(stored.map(({ id }) => id));
            return { action: "add", name };
        },
        (list) => [...list, sprout(key, name, list)],
        (themes) => {
            const made =
                themes.find(({ id }) => !before.has(id)) ??
                themes.find((theme) => alike(theme.name, name));
            if (!made) return;
            ids.set(key, made.id);
            keys.set(made.id, key);
        },
    );
}

const drop = (key: string): Promise<void> =>
    edit(
        () => ({ action: "remove", theme_id: idOf(key) }),
        (list) => list.filter((one) => one.key !== keyOf(key)),
    );

/** 放回移除之前的样子 */
const putBack = (was: Direction): Promise<void> =>
    edit(
        () => ({ action: "add", name: was.name, theme_id: idOf(was.key) }),
        (list) => [...list, { ...was, key: keyOf(was.key) }],
    );

/** 关注一个方向。已经有了就不再加，静音着的恢复过来 */
export async function follow(name: string): Promise<boolean> {
    if (!state.loaded) await loadDirections();
    const known = directionCalled(name);
    if (known?.muted) return mute(known, false);
    if (known) {
        toast.ok(s.already(nameOf(known)), { key: KEY });
        return true;
    }
    return perform({
        key: KEY,
        label: s.followed(name),
        queued: true,
        undo: () => drop(named(name)),
        redo: () => add(name),
    });
}

/** 一次选了好几个，合成一步撤销 */
export async function followAll(names: readonly string[]): Promise<boolean> {
    if (!state.loaded) await loadDirections();
    const fresh = names.filter((name) => !directionCalled(name));
    if (fresh.length < 2) return fresh.length ? follow(fresh[0]) : true;
    return perform({
        key: KEY,
        label: s.followedAll(fresh.length),
        queued: true,
        undo: () => together(fresh.map((name) => () => drop(named(name)))),
        redo: () => together(fresh.map((name) => () => add(name))),
    });
}

/** 第一次用时一次定下来：among 里留下 names 这几个，别的去掉。那一页自己能改，不进撤销 */
export async function settle(
    names: readonly string[],
    among: readonly string[],
): Promise<boolean> {
    const parts: (() => Promise<unknown>)[] = among.flatMap((name) => {
        const known = directionCalled(name);
        const gone = known && !known.muted && !names.includes(name);
        return gone ? [() => drop(known.key)] : [];
    });
    for (const name of names) {
        const known = directionCalled(name);
        if (!known) parts.push(() => add(name));
        else if (known.muted)
            parts.push(() => put(known.key, { muted: false }));
    }
    try {
        await together(parts);
        return true;
    } catch (cause) {
        toast.err(errText(cause), { key: KEY });
        return false;
    }
}

export function unfollow(direction: Direction): Promise<boolean> {
    const was = structuredClone(unwrap(direction));
    return perform({
        key: KEY,
        label: s.unfollowed(nameOf(direction)),
        queued: true,
        undo: () => putBack(was),
        redo: () => drop(was.key),
    });
}

// ---------------------------------------------------------------- 调整

/** 用户能改的几项。tuned 说的是 weight 由谁定：为假时交还给论文库自动算 */
type Setting = Pick<Theme, "name" | "weight" | "tuned" | "pinned" | "muted">;

const actionsFor = (next: Partial<Setting>): ProfileAction[] => {
    const { name, weight, tuned, pinned, muted } = next;
    const list: ProfileAction[] = [];
    if (muted !== undefined) list.push({ action: muted ? "mute" : "unmute" });
    if (pinned !== undefined) list.push({ action: pinned ? "pin" : "unpin" });
    if (name !== undefined) list.push({ action: "rename", name });
    if (weight !== undefined)
        list.push({ action: "weight", weight: tuned ? weight : null });
    return list;
};

const put = (key: string, next: Partial<Setting>): Promise<unknown> =>
    together(
        actionsFor(next).map(
            (action) => () =>
                edit(
                    () => ({ ...action, theme_id: idOf(key) }),
                    (list) =>
                        list.map((one) =>
                            one.key === keyOf(key) ? { ...one, ...next } : one,
                        ),
                ),
        ),
    );

/** 改一个方向的一项或几项。一秒内对同一处连着改的合成一步撤销 */
function adjust(
    direction: Direction,
    next: Partial<Setting>,
    label: string,
): Promise<boolean> {
    const { key } = direction;
    const names = Object.keys(next) as (keyof Setting)[];
    if (names.every((name) => direction[name] === next[name]))
        return Promise.resolve(true);
    const was: Partial<Setting> = Object.fromEntries(
        names.map((name) => [name, direction[name]]),
    );
    return perform({
        key: KEY,
        label,
        merge: `${names.join()}:${key}`,
        queued: true,
        undo: () => put(key, was),
        redo: () => put(key, next),
    });
}

/** 静音的方向不出现在今日里，设置都留着 */
export const mute = (direction: Direction, on = true): Promise<boolean> =>
    adjust(
        direction,
        { muted: on },
        (on ? s.muted : s.unmuted)(nameOf(direction)),
    );

/** 固定的方向总排在最前面 */
export const pin = (direction: Direction, on = true): Promise<boolean> =>
    adjust(
        direction,
        { pinned: on },
        (on ? s.pinned : s.unpinned)(nameOf(direction)),
    );

/** 今日里多看还是少看，0 到 1。静音着的随之恢复 */
export function weigh(direction: Direction, weight: number): Promise<boolean> {
    const name = nameOf(direction);
    const next = { weight, tuned: true };
    return direction.muted
        ? adjust(direction, { ...next, muted: false }, s.unmuted(name))
        : adjust(direction, next, s.weighed(name, amountOf(weight)));
}

/** 权重交还给论文库：里面的论文越多、越新，看得越多 */
export const unweigh = (direction: Direction): Promise<boolean> =>
    adjust(
        direction,
        { weight: direction.weight, tuned: false },
        s.unweighed(nameOf(direction)),
    );

/** 改名。由分组得来的方向与分组是同一个名字，改的就是那个分组 */
export async function rename(
    direction: Direction,
    text: string,
): Promise<boolean> {
    const name = text.trim();
    if (!name || name === nameOf(direction)) return true;
    const taken = directionCalled(name);
    if (taken && taken.key !== direction.key) {
        toast.err(s.taken(nameOf(taken)), { key: KEY });
        return false;
    }
    if (!groupOf(direction.id))
        return adjust(direction, { name }, s.renamed(name));
    const done = await renameGroup(direction.id, name);
    if (done) setEdited((n) => n + 1);
    return done;
}

/** 测试用：回到还没读取的状态 */
export function resetDirections(): void {
    stored = [];
    ahead.clear();
    keys.clear();
    ids.clear();
    line = createLine();
    reading = undefined;
    setState(reconcile(structuredClone(EMPTY)));
}
