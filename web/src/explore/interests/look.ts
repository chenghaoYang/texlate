// 一个方向长什么样：颜色是它在全站的颜色，图案取自它的论文里最常见的那种。

import type { Art, PaperCard } from "../../api/client";
import { designOf } from "../../art/look";
import type { Design } from "../../art/scene";
import { rect, wholeSheet } from "../../art/shapes";
import { ground } from "../../art/stack";
import { hueOf } from "../../library/shelf";
import { AREAS } from "./areas";
import { alike, nameOf, type Direction } from "./directions";

type Motif = Art["motif"];

/** 由分组得来的跟着分组的颜色 */
export const colourOf = (direction: Direction): number =>
    hueOf(direction.id) ?? direction.hue;

/** 还没有论文的，看名字落在哪个大方向里 */
function motifOf(
    direction: Direction,
    papers: Readonly<Record<string, PaperCard>>,
): Motif {
    const times = new Map<Motif, number>();
    for (const key of direction.papers) {
        const motif = papers[key]?.art.motif;
        if (motif) times.set(motif, (times.get(motif) ?? 0) + 1);
    }
    const [most] = [...times].toSorted(([, a], [, b]) => b - a);
    const area = AREAS.find(({ name, topics }) =>
        [name, ...topics].some((word) => alike(word, nameOf(direction))),
    );
    return most?.[0] ?? area?.art.motif ?? "field";
}

/** FNV-1a。同一个方向每次打开都是同一张 */
function hash(text: string): number {
    let sum = 0x811c9dc5;
    for (const char of text)
        sum = Math.imul(sum ^ char.codePointAt(0)!, 0x01000193);
    return sum >>> 0;
}

/** 种子加上这么多，换的是同一种图案的下一种剪法，见 art/look.ts */
const NEXT_CUT = 1 << 7;
const TRIES = 4;

/** 各个方向的剪纸。第一次见到时定下来，之后改名、多了论文都不换；图案相同的换着剪 */
export function createLooks(
    papers: () => Readonly<Record<string, PaperCard>>,
): (direction: Direction) => Art {
    const known = new Map<string, Pick<Art, "motif" | "seed">>();
    return (direction) => {
        const { key } = direction;
        if (!known.has(key)) {
            const motif = motifOf(direction, papers());
            const cut = (seed: number) => designOf({ motif, seed, hue: 0 });
            const used = [...known.values()].map((one) =>
                designOf({ ...one, hue: 0 }),
            );
            const seeds = Array.from(
                { length: TRIES },
                (_, i) => (hash(key) + i * NEXT_CUT) >>> 0,
            );
            const seed = seeds.find((one) => !used.includes(cut(one)));
            known.set(key, { motif, seed: seed ?? seeds[0] });
        }
        return { ...known.get(key)!, hue: colourOf(direction) };
    };
}

/** 还没染色的白签，剪出一个加号 */
export const blank: Design = (scene) => {
    const [x, y] = [scene.w / 2, 30];
    const plus = (arm: number, half: number) => [
        rect(x - arm, y - half, 2 * arm, 2 * half),
        rect(x - half, y - arm, 2 * half, 2 * arm),
    ];
    const whole = [wholeSheet(scene)];
    return {
        sheets: [
            ground(scene),
            { solid: whole, cut: plus(11.5, 2.5), depth: 0.5 },
            { solid: whole, cut: plus(13, 4), depth: 1 },
        ],
        focus: [x, y],
    };
};
