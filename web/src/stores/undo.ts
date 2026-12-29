// 撤销栈 —— 能撤销的操作直接执行、不弹确认。提示条是撤销的入口，
// 它消失之后 ⌘Z 仍然有效。

import { createSignal } from "solid-js";
import { errText } from "../api/client";
import { pick } from "../i18n/pick";
import { toast, type ToastOpts } from "./toastStore";

const s = pick(
    {
        undo: "撤销",
        redo: "重做",
        undone: (what: string) => `已撤销：${what}`,
    },
    {
        undo: "Undo",
        redo: "Redo",
        undone: (what: string) => `Undid: ${what}`,
    },
);

export interface Step {
    /** 已经发生的事，如「3 篇移到『扩散模型』」 */
    label: string;
    undo(): void | Promise<void>;
    redo(): void | Promise<void>;
    /** 同键的提示条互相替换 */
    key?: string;
    /** 对同一批对象做同一类事时写同一个值，一秒内连着做的合成一步 */
    merge?: string;
}

const DEPTH = 100;
const UNDO_TTL_MS = 8000;
const MERGE_MS = 1000;

const [done, setDone] = createSignal<Step[]>([]);
const [undone, setUndone] = createSignal<Step[]>([]);

export const canUndo = (): boolean => done().length > 0;
export const canRedo = (): boolean => undone().length > 0;

let latest = 0;

/** 接在上一步后面：一起撤销时倒着来，一起重做时顺着来 */
const joined = (prior: Step, step: Step): Step => ({
    ...step,
    undo: async () => {
        await step.undo();
        await prior.undo();
    },
    redo: async () => {
        await prior.redo();
        await step.redo();
    },
});

/** 每条提示条上的按钮管的是哪一步，那一步还在 from 里才按得动 */
const offers = new Map<number, { step: Step; from: () => Step[] }>();

/** 提示一步；已经用快捷键撤销、重做或作废了的，旧提示条跟着收起 */
function offer(
    step: Step,
    from: () => Step[],
    text: string,
    opts: ToastOpts,
): void {
    offers.set(toast.ok(text, opts), { step, from });
    for (const [id, its] of offers) {
        if (its.from().includes(its.step)) continue;
        offers.delete(id);
        toast.dismiss(id);
    }
}

function record(next: Step): void {
    const prior = done().at(-1);
    const merges =
        !!prior &&
        next.merge !== undefined &&
        prior.merge === next.merge &&
        Date.now() - latest < MERGE_MS;
    latest = Date.now();
    const step = merges ? joined(prior, next) : next;
    setDone((list) =>
        [...(merges ? list.slice(0, -1) : list), step].slice(-DEPTH),
    );
    offer(step, done, step.label, {
        key: step.key ?? step.merge,
        ttl: UNDO_TTL_MS,
        action: { label: s.undo, onClick: () => void revert(step) },
    });
}

/** 登记一步刚完成的操作，并给出可撤销的提示；之前撤销掉的不能再重做 */
export function did(step: Step): void {
    setUndone([]);
    record(step);
}

async function revert(step: Step): Promise<void> {
    if (!done().includes(step)) return;
    setDone((list) => list.filter((item) => item !== step));
    try {
        await step.undo();
        setUndone((list) => [...list, step]);
        offer(step, undone, s.undone(step.label), {
            key: step.key ?? "undo",
            action: { label: s.redo, onClick: () => void repeat(step) },
        });
    } catch (cause) {
        setDone((list) => [...list, step]);
        toast.err(errText(cause));
    }
}

/** 撤销最近一步；没有可撤销的操作时返回 false */
export function undo(): boolean {
    const step = done().at(-1);
    if (step) void revert(step);
    return !!step;
}

/** 重做之后别的撤销记录还在，连按几次可以一路重做回来 */
async function repeat(step: Step): Promise<void> {
    if (!undone().includes(step)) return;
    setUndone((list) => list.filter((item) => item !== step));
    try {
        await step.redo();
        record(step);
    } catch (cause) {
        toast.err(errText(cause));
    }
}

export function redo(): boolean {
    const step = undone().at(-1);
    if (step) void repeat(step);
    return !!step;
}

/** 测试用：清空两侧 */
export function clearUndo(): void {
    setDone([]);
    setUndone([]);
    offers.clear();
}
