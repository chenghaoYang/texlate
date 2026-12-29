// toastStore —— 提示条队列：同 key 的互相替换，到时自动消失，指针停在上面时暂停计时。
// 画法见 components/ToastHost.tsx。

import { createSignal } from "solid-js";

/** wait 用于还没有结果的事，通常常驻到同 key 的下一条把它换掉 */
export type ToastKind = "ok" | "err" | "wait";

export interface ToastAction {
    label: string;
    /** 按下后先收起提示条，再执行 */
    onClick?: () => void;
    /** 给出跳转目标时画成链接 */
    href?: string;
}

export interface Toast {
    id: number;
    kind: ToastKind;
    text: string;
    /** 同 key 再来一条时替换原来那条，不叠新的 */
    key?: string;
    /** 毫秒；Infinity 或非正数表示一直留着，由调用方收起 */
    ttl: number;
    createdAt: number;
    action?: ToastAction;
}

export interface ToastInput {
    kind: ToastKind;
    text: string;
    key?: string;
    ttl?: number;
    action?: ToastAction;
}

/** ok 与 err 的可选项 */
export type ToastOpts = Pick<ToastInput, "key" | "ttl" | "action">;

/** 最多同时三条，再来就去掉最旧的 */
const MAX_TOASTS = 3;
const DEFAULT_TTL_MS = 4500;
/** 读错误比读成功费时，多留一倍 */
const ERR_TTL_MS = 9000;
/** 指针移开之后至少再留这么久，不会一松开就没了 */
const LINGER_MS = 1200;

const [toasts, setToasts] = createSignal<Toast[]>([]);
let nextId = 1;

/** 每条剩下的时间；正在倒数时 timer 有值 */
interface Clock {
    left: number;
    since: number;
    timer?: number;
}
const clocks = new Map<number, Clock>();
let held = false;

function start(id: number): void {
    const clock = clocks.get(id);
    if (!clock || held) return;
    clock.since = Date.now();
    clock.timer = window.setTimeout(() => toast.dismiss(id), clock.left);
}

function stop(id: number): void {
    const clock = clocks.get(id);
    if (clock?.timer === undefined) return;
    window.clearTimeout(clock.timer);
    clock.timer = undefined;
    clock.left -= Date.now() - clock.since;
}

/** 重新计时；非正数与 Infinity 表示一直留着 */
function wind(id: number, ttl: number): void {
    stop(id);
    clocks.delete(id);
    if (!(ttl > 0) || !Number.isFinite(ttl)) return;
    clocks.set(id, { left: ttl, since: 0 });
    start(id);
}

export const toast = {
    /** 当前的提示条，旧的在前 */
    toasts,

    /**
     * 加一条，返回它的 id。同 key 的已经在时换掉文字并重新计时；
     * 没有给出的 ttl 与 action 沿用原来的。
     */
    push(input: ToastInput): number {
        if (input.key !== undefined) {
            const cur = toasts().find((x) => x.key === input.key);
            if (cur) {
                const ttl = input.ttl ?? cur.ttl;
                setToasts((l) =>
                    l.map((x) =>
                        x.id === cur.id
                            ? {
                                  ...x,
                                  text: input.text,
                                  kind: input.kind,
                                  ttl,
                                  action:
                                      input.action !== undefined
                                          ? input.action
                                          : x.action,
                              }
                            : x,
                    ),
                );
                wind(cur.id, ttl);
                return cur.id;
            }
        }
        const ttl =
            input.ttl ?? (input.kind === "err" ? ERR_TTL_MS : DEFAULT_TTL_MS);
        const id = nextId++;
        setToasts((l) => [
            ...l,
            {
                id,
                kind: input.kind,
                text: input.text,
                key: input.key,
                ttl,
                createdAt: Date.now(),
                action: input.action,
            },
        ]);
        wind(id, ttl);
        while (toasts().length > MAX_TOASTS) toast.dismiss(toasts()[0].id);
        return id;
    },

    ok(text: string, opts: ToastOpts = {}): number {
        return toast.push({ ...opts, kind: "ok", text });
    },
    err(text: string, opts: ToastOpts = {}): number {
        return toast.push({ ...opts, kind: "err", text });
    },

    dismiss(id: number): void {
        stop(id);
        clocks.delete(id);
        setToasts((l) => l.filter((x) => x.id !== id));
    },

    /** 执行提示条上的动作；链接不走这里 */
    act(id: number): void {
        const run = toasts().find((x) => x.id === id)?.action?.onClick;
        toast.dismiss(id);
        run?.();
    },

    /** 暂停或恢复所有倒数：指针停在上面、窗口看不见时都不该走时间 */
    hold(on: boolean): void {
        if (on === held) return;
        held = on;
        for (const [id, clock] of clocks) {
            if (on) stop(id);
            else {
                clock.left = Math.max(clock.left, LINGER_MS);
                start(id);
            }
        }
    },

    /** 全部收起；测试之间也用它隔离 */
    clear(): void {
        for (const id of clocks.keys()) stop(id);
        clocks.clear();
        held = false;
        setToasts([]);
    },
};
