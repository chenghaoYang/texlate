// 通用：长出来的东西 —— 向日葵籽那样排开的叶子、一枝左右生叶的枝条，或一整面盈亏的月相。

import type { Composition, Design, Point, Scene, Sheet } from "../scene";
import { channel, circle, halfLeaf, leaf, lens, wholeSheet } from "../shapes";
import { ground, pits, roomy, standing, type Pit } from "../stack";

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** 间距随半径增长的快慢；0.5 时处处等距 */
const GROW = 0.58;

/** 一圈圈叶子沿中线折起一半，露出底下的颜色 */
function seeds(scene: Scene): Composition {
    const { w, h, open, coarse, dice } = scene;
    const full = roomy(scene);
    const focus: Point = [
        w * dice.between(0.28, 0.72),
        (full ? h : open) * dice.between(0.4, 0.6),
    ];
    const side = dice.pick([1, -1]);
    const twist = dice.between(0.7, 0.95);
    const start = dice.between(0, Math.PI * 2);
    const seedling = coarse ? 12 : 4.9;
    const halo = Math.min(w, open) * dice.between(0.3, 0.4);
    const leaves: { at: Point; angle: number; length: number; lit: boolean }[] =
        [];
    for (let n = 1; ; n++) {
        const r = seedling * Math.pow(n, GROW);
        if (r > Math.hypot(w, open)) break;
        const angle = start + n * GOLDEN * side;
        const at: Point = [
            focus[0] + Math.cos(angle) * r,
            focus[1] + Math.sin(angle) * r,
        ];
        // 间距由密度决定，叶子按间距缩放就不会彼此剪断
        const gap = r * Math.sqrt((2 * Math.PI * GROW) / n);
        const room = full ? 1 : Math.min(1, (open - at[1]) / (gap * 0.8));
        if (room < 0.35 || at[0] < -gap || at[0] > w + gap || at[1] < -gap)
            continue;
        leaves.push({
            at,
            angle: angle + side * twist,
            length: gap * 0.94 * room,
            lit: r < halo,
        });
    }
    const slits = leaves
        .map(({ at, angle, length }) =>
            halfLeaf(at, length, length * 0.27, angle, 1),
        )
        .join("");
    const folded = (lit: boolean) =>
        leaves
            .filter((one) => one.lit === lit)
            .map(({ at, angle, length }) =>
                halfLeaf(at, length, length * 0.25, angle, -1),
            )
            .join("");
    const sheets: Sheet[] = [
        ground(scene),
        { solid: [wholeSheet(scene)], cut: [slits], depth: 1 },
        { solid: [folded(false)], depth: 0.8, rise: 0.8, rests: true },
        {
            solid: [folded(true)],
            depth: 0.5,
            accent: true,
            rise: 0.8,
            rests: true,
        },
    ];
    return { sheets, focus };
}

/** 从地面长上来的枝条，叶子左右交替，各剪各的深浅，其中一片换了颜色 */
function branch(scene: Scene): Composition {
    const { w, levels, coarse, dice } = scene;
    const { tall, foot, y } = standing(scene);
    const stems = Math.max(1, Math.round(w / (tall * 1.2)));
    const pairs = coarse ? 3 : 5;
    const size = Math.min(w / stems, tall * 1.1);
    const leaves: (Pit & { up: number })[] = [];
    const twigs: Pit[] = [];
    for (let n = 0; n < stems; n++) {
        const root = (w * (n + 0.5)) / stems;
        const lean = dice.between(0.05, 0.16) * dice.pick([1, -1]) * size;
        const top = tall * dice.between(0.8, 0.94);
        /** 枝条在 t 处的位置，t 从地面的 0 到枝头的 1 */
        const stem = (t: number): [x: number, up: number] => [
            root + lean * (2 * t - 1) + lean * 1.4 * Math.sin(t * Math.PI),
            foot + (top - foot) * t,
        ];
        const line = Array.from({ length: 13 }, (_, i): Point => {
            const [x, up] = stem(i / 12);
            return [x, y(up)];
        });
        twigs.push({
            deep: 1,
            cut: () => channel(line, coarse ? 4.4 : 1.7),
        });
        const first = dice.pick([1, -1]);
        for (let i = 0; i < pairs * 2; i++) {
            const t = 0.12 + (0.82 * i) / (pairs * 2 - 1);
            const side = i % 2 ? first : -first;
            const [x, up] = stem(t);
            const length = size * (0.46 - 0.17 * t) * dice.between(0.9, 1.08);
            // 越靠近枝头越贴着枝条往上长
            const angle = (0.38 + 0.62 * t) * dice.between(0.92, 1.08);
            const tip: [number, number] = [
                x + side * Math.cos(angle) * length,
                up + Math.sin(angle) * length,
            ];
            if (tip[1] > tall - 1) tip[1] = tall - 1;
            const deep = dice.whole(2, levels - 1);
            leaves.push({
                up,
                deep,
                cut: (inset) =>
                    leaf(
                        [x + side * (1 + inset), y(up + 0.4 + inset * 0.6)],
                        [tip[0] - side * inset * 1.5, y(tip[1] - inset)],
                        Math.max(0.6, length * 0.3 - inset * 1.7),
                    ),
            });
        }
    }
    const chosen = leaves[dice.whole(1, leaves.length - 3)];
    chosen.deep = levels - 1;
    return {
        sheets: pits(
            scene,
            [...twigs, ...leaves],
            (size * 0.052) / Math.max(1, levels - 3),
            chosen,
        ),
        focus: [w / 2, y(tall * 0.5)],
    };
}

/** 一格格月相：圆孔里露出的亮面有盈有亏，顺着同一股潮汐变 */
function moons(scene: Scene): Composition {
    const { w, h, open, coarse, dice } = scene;
    const floor = roomy(scene) ? h : open;
    const rows = Math.max(1, Math.round(floor / (coarse ? 42 : 21)));
    const pitch = floor / rows;
    const columns = Math.max(1, Math.round(w / pitch));
    const across = w / columns;
    const r = Math.min(pitch, across) * 0.4;
    const start = dice.between(0, Math.PI * 2);
    const drift = [dice.between(0.5, 0.9), dice.between(0.35, 0.7)];
    const turn = dice.between(-0.6, 0.6);
    const holes: string[] = [];
    const lit: string[] = [];
    const warm: string[] = [];
    const hot = dice.whole(0, rows * columns - 1);
    for (let j = 0; j < rows; j++)
        for (let i = 0; i < columns; i++) {
            const at: Point = [(i + 0.5) * across, (j + 0.5) * pitch];
            holes.push(circle(...at, r));
            // −1 到 1：新月、满月、残月
            const phase = Math.sin(start + i * drift[0] + j * drift[1]);
            const off = phase * r * 1.7;
            (j * columns + i === hot ? warm : lit).push(
                j * columns + i === hot
                    ? circle(...at, r)
                    : lens(
                          at,
                          [
                              at[0] + Math.cos(turn) * off,
                              at[1] + Math.sin(turn) * off,
                          ],
                          r,
                      ),
            );
        }
    const [x, z] = [
        ((hot % columns) + 0.5) * across,
        (Math.floor(hot / columns) + 0.5) * pitch,
    ];
    return {
        sheets: [
            ground(scene),
            { solid: warm, depth: 0.4, accent: true, rise: 0.4, rests: true },
            { solid: lit, depth: 0.72, rise: 0.7 },
            { solid: [wholeSheet(scene)], cut: holes, depth: 1, rise: 1.2 },
        ],
        focus: [x, z],
    };
}

export const field: readonly Design[] = [seeds, branch, moons];
