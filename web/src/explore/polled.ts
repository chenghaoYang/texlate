// 后台作业的轮询读取：作业进行时持续刷新，结束即停；窗口隐藏时放慢。
// 数据用 reconcile 合并进同一份 store，逐块到达的内容不会让已渲染的部分重建。

import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { errText } from "../api/client";
import { reachable } from "../api/reach";

export interface Polled<T> {
    data(): T | undefined;
    error(): string;
    loading(): boolean;
    refresh(): Promise<void>;
    /** 用操作接口的返回值更新，并在作业已开始时接着轮询；还在路上的读取作废 */
    accept(value: T): void;
    /** 换成读另一份：清空眼前的，还在路上的读取作废 */
    reset(): void;
}

export function createPolled<T extends object>(
    load: () => Promise<T>,
    busy: (value: T) => boolean,
    every = 1000,
): Polled<T> {
    const [state, setState] = createStore<{ value?: T }>({});
    const [error, setError] = createSignal("");
    const [loading, setLoading] = createSignal(false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let alive = true;
    let round = 0;

    const take = (value: T) => {
        if (!alive) return;
        setState("value", reconcile(value, { merge: true }));
        clearTimeout(timer);
        if (busy(value))
            timer = setTimeout(
                () => void refresh(),
                typeof document !== "undefined" && document.hidden
                    ? every * 4
                    : every,
            );
    };
    const refresh = async () => {
        const mine = ++round;
        setLoading(true);
        try {
            const value = await load();
            if (mine !== round) return;
            setError("");
            take(value);
        } catch (cause) {
            if (alive && mine === round) setError(errText(cause));
        } finally {
            if (alive && mine === round) setLoading(false);
        }
    };
    const supersede = () => {
        round++;
        setLoading(false);
        setError("");
    };
    const accept = (value: T) => {
        supersede();
        take(value);
    };
    const reset = () => {
        supersede();
        clearTimeout(timer);
        setState("value", undefined);
    };
    onCleanup(() => {
        alive = false;
        clearTimeout(timer);
    });
    return { data: () => state.value, error, loading, refresh, accept, reset };
}

/**
 * 断开后自己再连，不用人去点：服务一恢复，没读到的就重读；内容已经在眼前的，
 * 其间也隔一会儿试一次。须在组件内调用
 */
export function keepTrying(polled: Polled<object>, every = 4000): void {
    createEffect(
        on(
            reachable,
            (up) => {
                if (up && polled.error()) void polled.refresh();
            },
            { defer: true },
        ),
    );
    createEffect(() => {
        if (polled.loading() || !polled.error() || !polled.data()) return;
        const timer = setTimeout(() => void polled.refresh(), every);
        onCleanup(() => clearTimeout(timer));
    });
}
