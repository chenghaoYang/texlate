// 精读栏开着没有，以及正指着原文的哪一处。大面板、整页与右栏共用这份状态：
// 在哪里点的出处，换到原文旁边都还指着它。

import { createEffect, createSignal, onCleanup, onMount } from "solid-js";
import type { CiteTarget } from "../blocks/BlockView";
import { navigate, route } from "../router";
import { composing, overlayOpen } from "../ui/keys";

export interface Spot {
    taskId: string;
    target: CiteTarget;
    /** 同一页上一起引的几句 */
    also: CiteTarget[];
}

const [columnOpen, setColumnOpen] = createSignal(false);
const [spot, setSpot] = createSignal<Spot>();
export { columnOpen, setColumnOpen, setSpot, spot };

/** 打开右栏，指着这一处 */
export function follow(at: Spot): void {
    setSpot(at);
    setColumnOpen(true);
}

/** 在阅读器里翻到原文的某一页，不多留一条后退记录 */
export function turnTo(taskId: string, page: number): void {
    const now = route();
    navigate(
        {
            page: "reader",
            taskId,
            originalPage: page,
            from: now.page === "reader" ? now.from : undefined,
        },
        { replace: true },
    );
}

/**
 * 这篇里正指着的那一处。按 Esc 或离开这篇就不再指着，只换个视图时留着。
 * 没有指着什么时，Esc 归 `otherwise`。须在组件内调用。
 */
export function useSpot(
    id: () => string | undefined,
    otherwise?: () => void,
): () => Spot | undefined {
    const here = () => (spot()?.taskId === id() ? spot() : undefined);
    createEffect(() => {
        const mine = id();
        onCleanup(() => {
            const now = route();
            const stays = now.page === "reader" && now.taskId === mine;
            if (!stays && spot()?.taskId === mine) setSpot(undefined);
        });
    });
    onMount(() => {
        // 阅读器自己的浮层先收，之后才轮到这里
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || e.defaultPrevented) return;
            if (composing(e) || overlayOpen()) return;
            if (here()) setSpot(undefined);
            else otherwise?.();
        };
        window.addEventListener("keydown", onKey);
        onCleanup(() => window.removeEventListener("keydown", onKey));
    });
    return here;
}

export const LIMITS = { min: 360, max: 680, usual: 440 };
const KEY = "texlate-insight-width";
const fit = (width: number) =>
    Math.round(Math.min(LIMITS.max, Math.max(LIMITS.min, width)));

const saved = (): number => {
    try {
        return Number(localStorage.getItem(KEY)) || LIMITS.usual;
    } catch {
        return LIMITS.usual; // localStorage 禁用
    }
};

const [width, setWidth] = createSignal(fit(saved()));
export { width };

export function resize(next: number): void {
    setWidth(fit(next));
    try {
        localStorage.setItem(KEY, String(width()));
    } catch {
        /* 同上：只在本次会话里有效 */
    }
}
