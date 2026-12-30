// 撤销栈 —— 能撤销的操作直接执行、不弹确认。动手时就登记，还没写完就按 ⌘Z，撤的
// 也是它；提示条是撤销的入口，它消失之后 ⌘Z 仍然有效。

import { batch, createSignal } from "solid-js";
import { ApiError, apiErrText } from "../api/client";
import { pick } from "../i18n/pick";
import { toast } from "./toastStore";

const s = pick(
    {
        undo: "撤销",
        redo: "重做",
        undone: (what: string) => `已撤销：${what}`,
        lost: "涉及的内容已经永久删除，这一步撤不回来了",
    },
    {
        undo: "Undo",
        redo: "Redo",
        undone: (what: string) => `Undid: ${what}`,
        lost: "This can’t be undone because the content was permanently deleted",
    },
);

export interface Step {
    /** 已经发生的事，如「3 篇移到『扩散模型』」 */
    label: string;
    /** 返回 Promise 时等它写完；没做成就抛出原因 */
    undo(): unknown;
    redo(): unknown;
    /** 同键的提示条互相替换 */
    key?: string;
    /** 对同一批对象做同一类事时写同一个值，一秒内连着做的合成一步 */
    merge?: string;
    /** undo 与 redo 一调用就改好界面、写入自己排队，不必等上一次写完再调用 */
    queued?: boolean;
    /** 涉及的任务，或库外论文的键；撤销、重做之后页面把它们指给用户看 */
    about?: readonly string[];
}

const DEPTH = 100;
const UNDO_TTL_MS = 8000;
const MERGE_MS = 1000;
const NOT_FOUND = 404;

/** 栈里的一格：通常只有一步，合成的有几步 */
interface Entry {
    steps: Step[];
    /** 最近一次写入 */
    writing: Promise<unknown>;
    /** 最近一次写成了的是撤销，还是执行 */
    reverted: boolean;
}

const [done, setDone] = createSignal<readonly Entry[]>([]);
const [undone, setUndone] = createSignal<readonly Entry[]>([]);
const side = (reverted: boolean) => (reverted ? undone : done);

export const canUndo = (): boolean => done().length > 0;
export const canRedo = (): boolean => undone().length > 0;

/** 最近一次撤销或重做涉及的，见 Step.about */
const [touched, setTouched] = createSignal<readonly string[]>([], {
    equals: false,
});
export { touched };

/** 每条提示条上的按钮管的是哪一格，那一格还在原来那一边才按得动 */
const offers = new Map<number, { entry: Entry; reverted: boolean }>();

/** 收起按了也没有用的提示条，以及说的事并没有做成的那一条 */
function sweep(failed?: Entry): void {
    for (const [id, { entry, reverted }] of offers) {
        if (entry !== failed && side(reverted)().includes(entry)) continue;
        offers.delete(id);
        toast.dismiss(id);
    }
}

/** 说明刚做了什么，并给出反过来的那一步 */
function offer(entry: Entry, reverted: boolean): void {
    const { label, key, merge } = entry.steps.at(-1)!;
    const id = reverted
        ? toast.ok(s.undone(label), {
              key: key ?? merge ?? "undo",
              action: { label: s.redo, onClick: () => void flip(entry, false) },
          })
        : toast.ok(label, {
              key: key ?? merge,
              ttl: UNDO_TTL_MS,
              action: { label: s.undo, onClick: () => void flip(entry, true) },
          });
    offers.set(id, { entry, reverted });
    sweep();
}

const without = (list: readonly Entry[], entry: Entry) =>
    list.filter((item) => item !== entry);

/** 从两边都拿走 */
const remove = (entry: Entry): void =>
    batch(() => {
        setDone((list) => without(list, entry));
        setUndone((list) => without(list, entry));
    });

/** 放到其中一边的最上面 */
const place = (entry: Entry, reverted: boolean): void =>
    batch(() => {
        remove(entry);
        if (reverted) setUndone((list) => [...list, entry]);
        else setDone((list) => [...list, entry].slice(-DEPTH));
    });

/** 依次撤销或重做一格里的各步；不会自己排队的，等上一次写完再动手 */
function play(entry: Entry, reverted: boolean): Promise<unknown> {
    const run = async () => {
        const writes: unknown[] = [];
        for (const step of reverted ? entry.steps.toReversed() : entry.steps) {
            const write = reverted ? step.undo() : step.redo();
            if (step.queued) writes.push(write);
            else await write;
        }
        await Promise.all(writes);
    };
    entry.writing = entry.steps.every((step) => step.queued)
        ? run()
        : entry.writing.then(run, run);
    return entry.writing;
}

/** 撤销或重做一格：界面和提示先变，没写成再放回写成了的那一边 */
async function flip(entry: Entry, reverted: boolean): Promise<void> {
    if (!side(!reverted)().includes(entry)) return;
    place(entry, reverted);
    const writing = play(entry, reverted);
    offer(entry, reverted);
    setTouched(entry.steps.flatMap((step) => step.about ?? []));
    try {
        await writing;
        entry.reverted = reverted;
    } catch (cause) {
        // 之后又撤销或重做过的，以那一次为准；当初就没做成的已经不在栈里
        if (entry.writing !== writing || !entry.steps.length) return;
        const lost = cause instanceof ApiError && cause.status === NOT_FOUND;
        if (lost) remove(entry);
        else place(entry, entry.reverted);
        sweep();
        toast.err(lost ? s.lost : apiErrText(cause));
    }
}

let latest = 0;

function record(step: Step, writing: Promise<unknown>): void {
    const prior = done().at(-1);
    const merges =
        !!prior &&
        step.merge !== undefined &&
        prior.steps.at(-1)!.merge === step.merge &&
        Date.now() - latest < MERGE_MS;
    latest = Date.now();
    // 做了新的事，之前撤销掉的不能再重做
    setUndone([]);
    if (merges) {
        prior.steps.push(step);
        prior.writing = Promise.allSettled([prior.writing, writing]);
        offer(prior, false);
        return;
    }
    const entry = { steps: [step], writing, reverted: false };
    place(entry, false);
    offer(entry, false);
}

/** 登记一步已经做完的操作，并给出可撤销的提示 */
export const did = (step: Step): void => record(step, Promise.resolve());

/**
 * 做一步能撤销的事并登记，第一次与重做不同时另给 first。没做成就说明原因、从栈里
 * 去掉，返回 false；界面由 first 自己还原。
 */
export async function perform(
    step: Step,
    first: () => unknown = step.redo,
): Promise<boolean> {
    const writing = (async () => first())();
    record(step, writing);
    try {
        await writing;
        return true;
    } catch (cause) {
        const entry = [...done(), ...undone()].find(({ steps }) =>
            steps.includes(step),
        );
        if (entry) {
            entry.steps = entry.steps.filter((other) => other !== step);
            if (!entry.steps.length) remove(entry);
        }
        sweep(entry);
        toast.err(apiErrText(cause));
        return false;
    }
}

/** 撤销最近一步；没有可撤销的操作时返回 false */
export function undo(): boolean {
    const entry = done().at(-1);
    if (entry) void flip(entry, true);
    return !!entry;
}

/** 重做之后别的撤销记录还在，连按几次可以一路重做回来 */
export function redo(): boolean {
    const entry = undone().at(-1);
    if (entry) void flip(entry, false);
    return !!entry;
}

/** 测试用：清空两侧 */
export function clearUndo(): void {
    setDone([]);
    setUndone([]);
    offers.clear();
}
