// 智能体：一圈圈往里沉的轨道，几枚圆片各自停在一条轨道上。

import { circle, wholeSheet } from "../shapes";
import type { Composition, Point, Scene, Sheet } from "../scene";

export function orbit(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    // 圆心里外错开，才像轨道而不像靶子
    const lean = dice.pick([-1, 1]) * dice.between(0.09, 0.17);
    const roomy = open > h * 0.86;
    const outer = roomy
        ? Math.max(w, h) * dice.between(0.5, 0.56)
        : Math.max(w * 0.54, open * 0.66) * dice.between(1, 1.12);
    // 最前一圈的下缘正好落在文字区上方，越往里圆心越靠近画面中间
    const front: Point = [
        w * (0.5 - lean * 0.7),
        roomy ? h * dice.between(0.44, 0.54) : open - outer,
    ];
    const deep: Point = [
        w * (0.5 + lean * 1.7),
        roomy
            ? front[1] + dice.pick([-1, 1]) * dice.between(5, 10)
            : open * dice.between(0.38, 0.5),
    ];
    const core = Math.min(w, open) * dice.between(0.1, 0.14);
    const uneven = Array.from({ length: levels }, () => dice.between(-1, 1));
    const ring = (k: number) => {
        const u = (k - 1) / (levels - 2);
        const t = u + (u > 0 && u < 1 ? (uneven[k] * 0.3) / levels : 0);
        return {
            x: deep[0] + (front[0] - deep[0]) * t,
            y: deep[1] + (front[1] - deep[1]) * t,
            r: core + (outer - core) * t,
        };
    };
    const sheets: Sheet[] = [{ solid: [wholeSheet(scene)], depth: 0 }];
    const spin = dice.between(0, Math.PI * 2);
    const chosen = dice.whole(2, levels - 2);
    for (let k = 1; k < levels; k++) {
        const hole = ring(k);
        sheets.push({
            solid: [wholeSheet(scene)],
            cut: [circle(hole.x, hole.y, hole.r)],
            depth: k / (levels - 1),
        });
        // 紧挨着最深处的那圈不放，免得像瞳孔旁的高光
        const bare = k === levels - 1 || (k === 1 && levels > 4);
        if (bare || (coarse && k !== chosen)) continue;
        // 在这一圈露出来的台面上找一处放圆片，黄金角保证几枚不挤在一起
        const next = ring(k + 1);
        for (let tries = 0; tries < 12; tries++) {
            const angle = spin + (k * 5 + tries) * 2.399963;
            const near: Point = [
                hole.x + Math.cos(angle) * hole.r,
                hole.y + Math.sin(angle) * hole.r,
            ];
            const far: Point = [
                next.x + Math.cos(angle) * next.r,
                next.y + Math.sin(angle) * next.r,
            ];
            const gap = Math.hypot(far[0] - near[0], far[1] - near[1]);
            const x = (near[0] + far[0]) / 2;
            const y = (near[1] + far[1]) / 2;
            const r = Math.min(gap * 0.34, coarse ? 12 : 6.5);
            if (x < r + 4 || x > w - r - 4 || y < r + 4 || y > open - r - 4)
                continue;
            sheets.push({
                solid: [circle(x, y, r)],
                depth: Math.min(1, k / (levels - 1) + 0.34),
                accent: k === chosen,
                rise: 0.7,
                rests: true,
            });
            break;
        }
    }
    return { sheets, focus: deep };
}
