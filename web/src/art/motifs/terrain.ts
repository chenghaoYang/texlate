// 优化与强化学习：地形 —— 一步步走到谷底的路、河水切出来的峡谷，或月亮底下的几道山。

import type { Composition, Design, Point, Scene, Sheet } from "../scene";
import { above, below, channel, circle, over } from "../shapes";
import { ground, roomy, standing } from "../stack";

/** 等高线围出的谷地，一串圆片从坡上一步步走到谷底 */
function valley(scene: Scene): Composition {
    const { w, open, levels, coarse, dice } = scene;
    const full = roomy(scene);
    const size = Math.sqrt(w * open);
    const basin = (x: number, y: number, wide: number, deep: number) => ({
        x: x * w,
        y: y * open,
        rx: size * wide * dice.between(1, 1.3),
        ry: size * wide * dice.between(0.62, 0.8),
        turn: dice.between(-0.6, 0.6),
        deep,
    });
    const side = dice.pick([-1, 1]);
    const basins = [
        basin(0.5 + side * dice.between(0.08, 0.18), 0.5, 0.25, 1),
        basin(0.5 - side * dice.between(0.3, 0.38), 0.24, 0.2, 0.72),
        basin(0.5 - side * dice.between(0.12, 0.26), 0.82, 0.14, 0.42),
        basin(0.5 + side * dice.between(0.4, 0.5), 0.1, 0.12, 0.36),
    ];
    const wobble = dice.between(0, 9);
    const height = (x: number, y: number) => {
        let z = 1;
        for (const b of basins) {
            const dx = x - b.x;
            const dy = y - b.y;
            const u = (dx * Math.cos(b.turn) + dy * Math.sin(b.turn)) / b.rx;
            const v = (dy * Math.cos(b.turn) - dx * Math.sin(b.turn)) / b.ry;
            z -= b.deep * Math.exp(-(u * u + v * v) / 1.4);
        }
        z +=
            0.045 * Math.sin(x / 7.5 + wobble + Math.sin(y / 11)) +
            0.045 * Math.sin(y / 7 - wobble * 2 + x / 17);
        // 靠近文字区时地势缓缓抬高，最前一层纸在那里保持完整
        const rim = full ? 0 : Math.max(0, y - open + 16) / 16;
        return z + rim * rim * 0.95;
    };
    const downhill = (x: number, y: number): Point => [
        height(x + 0.5, y) - height(x - 0.5, y),
        height(x, y + 0.5) - height(x, y - 0.5),
    ];
    const stride = coarse ? 20 : 8;
    /** 从一处出发沿最陡方向走到底，每隔一段记下一步 */
    const descend = (x: number, y: number) => {
        const steps: Point[] = [];
        for (let i = 0; i < 400; i++) {
            const last = steps[steps.length - 1];
            if (!last || Math.hypot(x - last[0], y - last[1]) > stride)
                steps.push([x, y]);
            const [gx, gy] = downhill(x, y);
            const slope = Math.hypot(gx, gy);
            if (slope < 0.002) break;
            x -= (gx / slope) * 0.6;
            y -= (gy / slope) * 0.6;
        }
        return { steps, goal: [x, y] as Point };
    };
    // 围着主谷试几个起点，取走得最远又确实落到谷底的那条
    const main = basins[0];
    const path = Array.from({ length: 12 }, (_, i) => (i / 12) * Math.PI * 2)
        .map((a): Point => [
            main.x + Math.cos(a) * main.rx * 1.7,
            main.y + Math.sin(a) * main.ry * 1.7,
        ])
        .filter(([px, py]) => px > 5 && px < w - 5 && py > 5 && py < open - 8)
        .map(([px, py]) => descend(px, py))
        .reduce(
            (best, next) =>
                Math.hypot(next.goal[0] - main.x, next.goal[1] - main.y) <
                    main.ry && next.steps.length > best.steps.length
                    ? next
                    : best,
            descend(main.x, main.y),
        );
    const { steps, goal } = path;
    const [x, y] = goal;
    const lowest = height(x, y);
    const cutoff = (k: number) =>
        lowest + (0.9 - lowest) * (0.12 + (0.88 * (k - 1)) / (levels - 2));
    const levelAt = ([px, py]: Point) => {
        const z = height(px, py);
        let k = 0;
        while (k + 1 < levels && z >= cutoff(k + 1)) k++;
        return k;
    };
    const marks = steps
        .filter((p) => Math.hypot(p[0] - x, p[1] - y) > stride * 0.8)
        .map((at) => ({ at, r: coarse ? 4 : 1.7, accent: false }));
    marks.push({ at: goal, r: coarse ? 8 : 3.8, accent: true });
    const sheets: Sheet[] = [ground(scene)];
    for (let k = 0; k < levels; k++) {
        if (k)
            sheets.push({
                solid: [above(height, cutoff(k), scene, coarse ? 4 : 2.4)],
                rule: "evenodd",
                depth: k / (levels - 1),
            });
        for (const { at, r, accent } of marks)
            if (levelAt(at) === k)
                sheets.push({
                    solid: [circle(at[0], at[1], r)],
                    depth: accent ? 0.5 : k < levels / 2 ? 0.96 : 0.2,
                    accent,
                    rise: 0.45,
                    rests: true,
                });
    }
    return { sheets, focus: goal };
}

/** 弯弯曲曲的河谷：两岸一级级退下去，最底下是一线水 */
function canyon(scene: Scene): Composition {
    const { w, h, open, levels, coarse, dice } = scene;
    const full = roomy(scene);
    const floor = full ? h : open;
    const swing = floor * dice.between(0.2, 0.27);
    const bends = Math.max(1, Math.round(w / (floor * 1.15)));
    const start = dice.between(0, Math.PI * 2);
    const tilt = dice.between(-0.22, 0.22) * floor;
    // 河湾最低处也要离开文字区，不然水面会被那张纸盖断
    const middle = Math.min(
        floor * dice.between(0.44, 0.54),
        floor - (full ? 0 : 16) - swing - Math.abs(tilt) * 0.65,
    );
    const river = Array.from({ length: 61 }, (_, i): Point => {
        const t = -0.15 + (1.3 * i) / 60;
        const wave = Math.sin(start + t * bends * Math.PI * 2);
        // 横着摆一点，河湾才弯得过来
        const sway = Math.sin(2 * (start + t * bends * Math.PI * 2));
        return [
            t * w - (sway * floor * 0.1) / bends,
            middle + tilt * (t - 0.5) + wave * swing,
        ];
    });
    const reach = floor * 0.36;
    const wobble = dice.between(0, 9);
    /** 离河越远地势越高；两岸有深有浅 */
    const height = (x: number, y: number) => {
        let near = Infinity;
        for (const [rx, ry] of river)
            near = Math.min(near, Math.hypot(x - rx, y - ry));
        const rough =
            1 +
            0.16 * Math.sin(x / 9 + wobble) +
            0.14 * Math.sin(y / 8 - wobble + x / 21);
        const rim = full ? 0 : Math.max(0, y - floor + 14) / 14;
        return (near / reach) * rough + rim * rim;
    };
    const sheets: Sheet[] = [
        ground(scene),
        {
            solid: [channel(river, coarse ? 7 : 3)],
            depth: 0.3,
            accent: true,
            rise: 0.3,
            rests: true,
        },
    ];
    for (let k = 1; k < levels; k++)
        sheets.push({
            solid: [
                above(
                    height,
                    0.14 + (0.86 * (k - 1)) / (levels - 2),
                    scene,
                    coarse ? 4 : 2.4,
                ),
            ],
            rule: "evenodd",
            depth: k / (levels - 1),
        });
    return { sheets, focus: [w / 2, middle] };
}

/** 几道山由远及近，最远处挂着一轮月亮 */
function ridges(scene: Scene): Composition {
    const { w, open, levels, coarse, flip, dice } = scene;
    const { tall, y } = standing(scene);
    const full = roomy(scene);
    const r = Math.min(w, tall) * (coarse ? 0.17 : 0.115);
    /** 山脊：尖峰一高一低，坡脚往里收 */
    const ridge = (base: number, size: number) => {
        const wide = Math.min(w, tall * 1.5) * dice.between(0.42, 0.6);
        const a = dice.between(0, 1);
        const b = dice.between(0, 1);
        const peak = (t: number) => 1 - Math.abs(Math.sin(t * Math.PI));
        return (x: number) =>
            base +
            size *
                (peak(x / wide + a) +
                    0.42 * peak((x / wide) * 2.3 + b) +
                    (coarse ? 0 : 0.12 * peak((x / wide) * 6.1 + a)));
    };
    const land = (up: (x: number) => number) =>
        (flip ? over : below)((x) => y(up(x)), scene, 1.6);
    const count = Math.max(2, levels - 2);
    const hills = Array.from({ length: count }, (_, i) => {
        const u = i / (count - 1);
        const base = tall * (0.44 * (1 - u)) + (flip || full ? 0 : 2);
        return { u, up: ridge(base, tall * (0.27 - 0.1 * u)) };
    });
    // 月亮挂在最远那道山最低的地方，不会整个藏到山后
    const [far] = hills;
    const spots = Array.from({ length: 9 }, (_, i) => w * (0.2 + 0.075 * i));
    const x = spots.reduce((a, b) => (far.up(b) < far.up(a) ? b : a));
    const moon: Point = [
        x,
        y(Math.min(tall - r * 1.4, far.up(x) + r * dice.between(0.35, 1))),
    ];
    const sheets: Sheet[] = [
        ground(scene),
        { solid: [circle(...moon, r * 1.75)], depth: 0.16, rise: 0.4 },
        {
            solid: [circle(...moon, r)],
            depth: 0.5,
            accent: true,
            rise: 0.6,
            rests: true,
        },
    ];
    // 文字在下方时最前一道山就是文字区；在上方时另有一张纸从上面盖下来
    const front = flip && !full ? 0.86 : 1;
    for (const { u, up } of hills)
        sheets.push({
            solid: [land(up)],
            depth: 0.24 + (front - 0.24) * u,
            rise: 1.1,
        });
    if (flip && !full) {
        const lift = dice.between(-1.6, 1.6);
        const start = dice.between(0, 6);
        sheets.push({
            solid: [
                below(
                    (x) => open + lift * Math.sin(start + (x / w) * 5),
                    scene,
                ),
            ],
            depth: 1,
            rise: 1.4,
        });
    }
    return { sheets, focus: moon };
}

export const terrain: readonly Design[] = [valley, canyon, ridges];
