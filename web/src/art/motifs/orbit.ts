// 智能体：绕着一个目标走 —— 错开的轨道、一站站走过去的圆坑，或一道往里收的回旋。

import type { Composition, Design, Point, Scene, Sheet } from "../scene";
import { channel, circle, polygon, wholeSheet } from "../shapes";
import { medal, pits, roomy, sink, type Pit } from "../stack";

/** 一圈圈往里沉的轨道，几枚圆片各自停在一条轨道上 */
function rings(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    // 圆心里外错开，才像轨道而不像靶子
    const lean = dice.pick([-1, 1]) * dice.between(0.09, 0.17);
    const full = roomy(scene);
    const outer = full
        ? Math.max(w, h) * dice.between(0.5, 0.56)
        : Math.max(w * 0.54, open * 0.66) * dice.between(1, 1.12);
    // 最前一圈的下缘正好落在文字区上方，越往里圆心越靠近画面中间
    const front: Point = [
        w * (0.5 - lean * 0.7),
        full ? h * dice.between(0.44, 0.54) : open - outer,
    ];
    const deep: Point = [
        w * (0.5 + lean * 1.7),
        full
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

/** 一路走过的几站：大小不一的圆坑由浅沟连着，最后一站最大也最深 */
function stops(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    const floor = roomy(scene) ? h : open;
    const size = Math.min(w, floor);
    const mirror = dice() > 0.5;
    const goal = {
        x: w * (mirror ? dice.between(0.28, 0.4) : dice.between(0.6, 0.72)),
        y: floor * dice.between(0.42, 0.58),
        r: size * (coarse ? 0.34 : 0.27),
    };
    const stations = [goal];
    // 往空处一枚枚放，先大后小，彼此留出一点纸
    const wanted = coarse ? 3 : Math.round(5 + w / 34);
    for (let tries = 0; tries < 240 && stations.length < wanted; tries++) {
        const r = size * (coarse ? 0.17 : dice.between(0.055, 0.15));
        const x = dice.between(r + 3, w - r - 3);
        const y = dice.between(r + 3, floor - r - 3);
        const clear = stations.every(
            (one) => Math.hypot(one.x - x, one.y - y) > one.r + r + 4,
        );
        if (clear) stations.push({ x, y, r });
    }
    const step = goal.r / (levels + 0.6);
    const holes = stations.map(({ x, y, r }, i): Pit => {
        const deepest = Math.max(1, Math.min(levels - 1, Math.floor(r / step)));
        return {
            deep: i ? dice.whole(Math.min(2, deepest), deepest) : levels - 1,
            cut: (inset) => circle(x, y, Math.max(0.6, r - inset)),
        };
    });
    // 从最远的一站起，每次走到最近的下一站，一直走到终点
    const route = [...stations].sort(
        (a, b) =>
            Math.hypot(b.x - goal.x, b.y - goal.y) -
            Math.hypot(a.x - goal.x, a.y - goal.y),
    );
    const links = route.slice(1).map(({ x, y }, i): Pit => {
        const from: Point = [route[i].x, route[i].y];
        return {
            deep: 1,
            cut: () => channel([from, [x, y]], coarse ? 5 : 1.9),
        };
    });
    return {
        sheets: pits(scene, [...links, ...holes], step, holes[0]),
        focus: [goal.x, goal.y],
    };
}

/** 一道沟绕着中心往里收，越靠近中心越窄 */
function spiral(scene: Scene): Composition {
    const { w, coarse, dice } = scene;
    const { centre, radius } = medal(scene);
    const reach = radius * (coarse ? 1.25 : 1);
    // 宽的画幅里横着拉开一点
    const stretch = Math.min(1.5, Math.max(1, (w * 0.48) / reach));
    const turns = coarse ? 2.1 : dice.between(3, 3.7);
    const end = turns * Math.PI * 2;
    const hand = dice.pick([1, -1]);
    const start = dice.between(0, Math.PI * 2);
    /** 半径随转过的角度增长，外圈的间距比里圈大 */
    const far = (angle: number) => reach * (angle / end) ** 1.25;
    // 每转一圈取几个点；大卡片上点少了看得出折角
    const round = coarse ? 44 : 140;
    const tip = round * 0.2;
    const opening = (u: number, margin: number) => {
        const count = Math.round(turns * round);
        const side = (sign: 1 | -1): Point[] =>
            Array.from({ length: count + 1 }, (_, i) => {
                const angle = end * (0.06 + 0.94 * (i / count));
                const gap = far(angle) - far(Math.max(0, angle - Math.PI * 2));
                // 两头收尖
                const taper = Math.min(1, (count - i) / tip, i / tip + 0.22);
                const half =
                    gap * 0.36 * (0.24 + 0.76 * u) * taper - margin * 0.5;
                const r = far(angle) - gap * 0.42 + sign * Math.max(0, half);
                const at = start + hand * angle;
                return [
                    centre[0] + Math.cos(at) * r * stretch,
                    centre[1] + Math.sin(at) * r,
                ];
            });
        return [polygon([...side(1), ...side(-1).reverse()])];
    };
    return { sheets: sink(scene, opening), focus: centre };
}

export const orbit: readonly Design[] = [rings, stops, spiral];
