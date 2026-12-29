// 精读栏开着没有，以及正在看哪一处出处。论文库的大面板与阅读器共用这份状态：
// 从大面板点开出处进入阅读器后，右栏仍停在那一处。

import { createSignal } from "solid-js";
import type { CiteTarget } from "../blocks/BlockView";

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

/** 每篇读到哪里，收起右栏再打开时还在那里 */
export const places = new Map<string, number>();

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
