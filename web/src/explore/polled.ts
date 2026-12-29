// 后台作业的轮询读取：作业进行时持续刷新，结束即停；窗口隐藏时放慢。
// 数据用 reconcile 合并进同一份 store，逐块到达的内容不会让已渲染的部分重建。

import { createSignal, onCleanup } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { errText } from "../api/client";

export interface Polled<T> {
    data(): T | undefined;
    error(): string;
    loading(): boolean;
    refresh(): Promise<void>;
    /** 用操作接口的返回值更新，并在作业已开始时接着轮询 */
    accept(value: T): void;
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

    const accept = (value: T) => {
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
            accept(value);
        } catch (cause) {
            if (alive && mine === round) setError(errText(cause));
        } finally {
            if (alive && mine === round) setLoading(false);
        }
    };
    onCleanup(() => {
        alive = false;
        clearTimeout(timer);
    });
    return { data: () => state.value, error, loading, refresh, accept };
}
