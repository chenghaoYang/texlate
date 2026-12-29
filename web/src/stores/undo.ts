// 撤销栈 —— 能撤销的操作直接执行、不弹确认。提示条是撤销的入口，
// 它消失之后 ⌘Z 仍然有效。

import { createSignal } from "solid-js";
import { errText } from "../api/client";
import { pick } from "../i18n/pick";
import { toast } from "./toastStore";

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
}

const DEPTH = 100;
const UNDO_TTL_MS = 8000;

const [done, setDone] = createSignal<Step[]>([]);
const [undone, setUndone] = createSignal<Step[]>([]);

export const canUndo = (): boolean => done().length > 0;
export const canRedo = (): boolean => undone().length > 0;

/** 登记一步刚完成的操作，并给出可撤销的提示 */
export function did(step: Step): void {
    setDone((list) => [...list, step].slice(-DEPTH));
    setUndone([]);
    toast.ok(step.label, {
        key: step.key,
        ttl: UNDO_TTL_MS,
        action: { label: s.undo, onClick: () => void revert(step) },
    });
}

async function revert(step: Step): Promise<void> {
    if (!done().includes(step)) return;
    setDone((list) => list.filter((item) => item !== step));
    try {
        await step.undo();
        setUndone((list) => [...list, step]);
        toast.ok(s.undone(step.label), {
            key: step.key ?? "undo",
            action: { label: s.redo, onClick: () => repeat(step) },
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
    const rest = undone().filter((item) => item !== step);
    setUndone(rest);
    try {
        await step.redo();
        did(step);
        setUndone(rest);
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
}
