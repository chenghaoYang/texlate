// 地图上的标签：页面元素的进场、退场与逐帧跟随。写什么、写在哪由调用方定好。

import { render } from "solid-js/web";
import PaperFace from "../../paper/PaperFace";
import type { Rect } from "./cells";
import type { Gap, Isle, Paper } from "./chart";
import type { Body } from "./wording";

export type Target = { paper: Paper } | { isle: Isle } | { gap: Gap };
/** 标签在锚点的哪一边，决定文字往哪边对齐 */
export type Side = "start" | "end" | "middle";

/** 某种写法在某一处，以及它在哪段比例里显示 */
export interface Item extends Body {
    id: string;
    /** 说的是哪样东西：它的几种写法用同一个，同一时刻只写一种 */
    key: string;
    side: Side;
    /** 左上角相对锚点的偏移，像素 */
    dx: number;
    dy: number;
    from: number;
    to: number;
    /** 属于哪篇论文 */
    own?: number;
    target?: Target;
    faint?: boolean;
    /** 写在行首，不随地图左右移动 */
    pinned?: boolean;
    /** 锚点落在画布上的位置 */
    anchor(): readonly [number, number];
}

interface Live {
    item: Item;
    el: HTMLElement;
    x: number;
    y: number;
    stamp: string;
    leaving?: ReturnType<typeof setTimeout>;
    dispose?: () => void;
}

export interface Tags {
    /** 显示这个比例下该有的标签，room 之外的不画。返回没有底衬的那些字在哪里 */
    follow(items: Iterable<Item>, scale: number, room: Rect): Rect[];
    /** 指针落在哪个标签上 */
    at(x: number, y: number): Target | undefined;
    dispose(): void;
}

/** 退场动画的时长，与 atlas.css 一致 */
const FADE = 120;
/** 已经显示的标签多留一点余地，停在临界处不会来回闪 */
const SLACK = 0.97;
/** 一帧里最多新写出几个字，其余的下一帧接着写，放大时不会停顿 */
const BATCH = 8;
/** 小卡片要画一张封面，一张顶这么多个字 */
const COVER = 5;
/** 直接写在图上、没有底衬的几种 */
const BARE = /^(place-.|word|paper(-own)?)$/;

/** 一帧写不完时调用 again，要求再来一帧 */
export function createTags(host: HTMLElement, again: () => void): Tags {
    const live = new Map<string, Live>();

    const write = (one: Live) => {
        const { item, el } = one;
        const { look, lines, note, tile, seam } = item;
        const stamp = `${look}|${lines.join("\n")}|${note.join("\n")}|${tile?.paper.key}`;
        if (one.stamp === stamp) return;
        one.stamp = stamp;
        one.dispose?.();
        one.dispose = undefined;
        el.className = `atlas-tag is-${look}`;
        el.replaceChildren();
        const text = document.createElement("span");
        for (const [tag, rows] of [
            ["b", lines],
            ["small", note],
        ] as const)
            for (const line of rows) {
                const row = document.createElement(tag);
                row.textContent = line;
                text.append(row);
            }
        if (tile) {
            const face = document.createElement("span");
            face.className = "atlas-tile-face";
            const { card } = tile.paper;
            one.dispose = render(() => <PaperFace paper={card} />, face);
            el.append(face);
            el.classList.add("hued");
            el.style.setProperty("--hue", String(tile.hue));
        }
        if (seam) {
            const mark = document.createElement("i");
            mark.textContent = "?";
            mark.style.setProperty("--one", String(seam.hues[0]));
            mark.style.setProperty("--two", String(seam.hues[1]));
            mark.style.setProperty("--toward", `${seam.toward}deg`);
            el.append(mark);
        }
        // 这几种有自己的底，按算好的尺寸画
        const boxed = tile || seam || look === "card";
        el.style.width = boxed ? `${item.w}px` : "";
        el.style.height = boxed ? `${item.h}px` : "";
        if (lines.length) el.append(text);
    };
    const move = (one: Live, [ax, ay]: readonly [number, number]) => {
        const x = Math.round((ax + one.item.dx) * 2) / 2;
        const y = Math.round((ay + one.item.dy) * 2) / 2;
        if (x === one.x && y === one.y) return;
        one.x = x;
        one.y = y;
        one.el.style.transform = `translate(${x}px, ${y}px)`;
    };
    const leave = (id: string, one: Live) => {
        move(one, one.item.anchor());
        if (one.leaving) return;
        one.el.dataset.gone = "";
        one.leaving = setTimeout(() => {
            one.dispose?.();
            one.el.remove();
            live.delete(id);
        }, FADE);
    };
    const show = (item: Item, at: readonly [number, number]) => {
        let one = live.get(item.id);
        if (!one) {
            const el = document.createElement("div");
            one = { item, el, x: NaN, y: NaN, stamp: "" };
            live.set(item.id, one);
        }
        clearTimeout(one.leaving);
        one.leaving = undefined;
        delete one.el.dataset.gone;
        one.item = item;
        write(one);
        one.el.dataset.side = item.side;
        one.el.classList.toggle("is-faint", !!item.faint);
        move(one, at);
        // 先写好内容与位置再放进页面，进场动画从正确的地方开始
        if (!one.el.isConnected) host.append(one.el);
    };

    return {
        follow(items, scale, room) {
            const seen = new Set<string>();
            /** 写着的是哪些东西；旧的写法还留着时，新的先等一等 */
            const told = new Set<string>();
            const bare: Rect[] = [];
            let fresh = 0;
            for (const item of items) {
                if (told.has(item.key)) continue;
                const old = live.get(item.id);
                const slack = old && !old.leaving ? SLACK : 1;
                if (scale < item.from * slack || scale >= item.to / slack)
                    continue;
                const at = item.anchor();
                const x = at[0] + item.dx;
                const y = at[1] + item.dy;
                if (
                    y + item.h < room.y ||
                    y > room.y + room.h ||
                    (!item.pinned &&
                        (x + item.w < room.x || x > room.x + room.w))
                )
                    continue;
                if (!old && (fresh += item.tile ? COVER : 1) > BATCH) continue;
                show(item, at);
                seen.add(item.id);
                told.add(item.key);
                if (BARE.test(item.look))
                    bare.push({ x, y, w: item.w, h: item.h });
            }
            for (const [id, one] of live) if (!seen.has(id)) leave(id, one);
            if (fresh > BATCH) again();
            return bare;
        },
        at(px, py) {
            let hit: Target | undefined;
            for (const { item, x, y, leaving } of live.values())
                if (
                    item.target &&
                    !leaving &&
                    px >= x - 2 &&
                    px <= x + item.w + 2 &&
                    py >= y - 2 &&
                    py <= y + item.h + 2
                )
                    hit = item.target;
            return hit;
        },
        dispose() {
            for (const one of live.values()) {
                clearTimeout(one.leaving);
                one.dispose?.();
                one.el.remove();
            }
            live.clear();
        },
    };
}
