// 岛名放在岛上哪一处：全图的比例下，压住的论文最少、又靠近岛中央的地方。

import { overlaps, type Rect } from "./cells";
import type { Isle, Paper } from "./chart";
import type { Layout } from "./lenses";

const ACROSS = 7;
const DOWN = 11;

/**
 * sizes 是各岛岛名的像素尺寸，scale 是全图的比例。返回各岛名字中心的世界坐标，
 * 岛名之间也互相避让；大岛先挑。
 */
export function seats(
    isles: readonly Isle[],
    papers: readonly Paper[],
    { x, y, reach }: Layout,
    sizes: readonly { w: number; h: number }[],
    scale: number,
): [number, number][] {
    const taken: Rect[] = [];
    const out: [number, number][] = [];
    /** 离得最近的论文属于这座岛，而且不太远，就算在岸上 */
    const ashore = (px: number, py: number, isle: number): boolean => {
        let least = Infinity;
        let owner = -1;
        for (const paper of papers) {
            const far = Math.hypot(x[paper.index] - px, y[paper.index] - py);
            if (far >= least) continue;
            least = far;
            owner = paper.isle;
        }
        return owner === isle && least < reach * 0.8;
    };
    const order = [...isles].sort((a, b) => b.papers.length - a.papers.length);
    for (const isle of order) {
        const w = sizes[isle.index].w / scale;
        const h = sizes[isle.index].h / scale;
        const xs = isle.papers.map((paper) => x[paper.index]);
        const ys = isle.papers.map((paper) => y[paper.index]);
        const left = Math.min(...xs) - reach * 0.2;
        const top = Math.min(...ys) - reach * 0.35;
        const wide = Math.max(...xs) + reach * 0.2 - left;
        const tall = Math.max(...ys) + reach * 0.35 - top;
        const pad = 9 / scale;
        let least = Infinity;
        for (let i = 0; i < ACROSS * DOWN; i++) {
            const u = (i % ACROSS) / (ACROSS - 1);
            const v = Math.floor(i / ACROSS) / (DOWN - 1);
            const cx = left + wide * u;
            const cy = top + tall * v;
            const area = { x: cx - w / 2, y: cy - h / 2, w, h };
            const covered = papers.filter(
                ({ index }) =>
                    Math.abs(x[index] - cx) < w / 2 + pad &&
                    Math.abs(y[index] - cy) < h / 2 + pad,
            ).length;
            const cost =
                covered * 2 +
                taken.filter((other) => overlaps(area, other)).length * 6 +
                Math.hypot(u - 0.5, (v - 0.5) * 1.1) * 2.2 +
                // 已经比眼下最好的差，就不必再算是否伸出岸外
                (covered < least
                    ? [-0.42, 0, 0.42].filter(
                          (t) => !ashore(cx + w * t, cy, isle.index),
                      ).length * 1.1
                    : 0);
            if (cost >= least) continue;
            least = cost;
            out[isle.index] = [cx, cy];
        }
        const [cx, cy] = out[isle.index];
        taken.push({ x: cx - w / 2, y: cy - h / 2, w, h });
    }
    return out;
}
