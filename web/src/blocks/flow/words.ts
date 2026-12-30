// 连线上的字写在哪里：不压着节点、别的线和别的字；从同一步分出去的几条写在同样远的地方。

import { overlaps, textWidth, type Area } from "../plot";

export interface Point {
    x: number;
    y: number;
}

const LABEL_FONT = 11;
export const LABEL_HEIGHT = 16;
/** 连线上的字连同两侧留白占的宽度 */
export const labelWidth = (text: string) => textWidth(text, LABEL_FONT) + 10;

export interface Track {
    label: string;
    /** 整条线上的点，供别的字避让 */
    line: Point[];
    /** 可以写字的一段 */
    open: Point[];
    /** 同一组的字写在各自线上同样远的地方，看得出是在分岔 */
    group: string;
}

/** 字离别的线至少这么远 */
const NEAR = 4;
/** 字略靠近起点：读的人在分岔处就想知道哪条是哪条 */
const EARLY = 0.42;

export function placeWords(tracks: Track[], solid: Area[]): Point[] {
    const places = tracks.map(({ open }) => open[open.length >> 1]);
    const words: Area[] = [];
    const areaOf = (at: number, spot: Point): Area => {
        const half = labelWidth(tracks[at].label) / 2;
        return {
            left: spot.x - half,
            right: spot.x + half,
            top: spot.y - LABEL_HEIGHT / 2,
            bottom: spot.y + LABEL_HEIGHT / 2,
        };
    };
    const hits = (area: Area, others: Area[]) =>
        others.filter((other) => overlaps(area, other)).length;
    /** 别的线被盖住或贴得太近的有多少，按点数算 */
    const covered = (area: Area, self: number) =>
        tracks
            .flatMap(({ line }, other) => (other === self ? [] : line))
            .filter(
                ({ x, y }) =>
                    x > area.left - NEAR &&
                    x < area.right + NEAR &&
                    y > area.top - NEAR &&
                    y < area.bottom + NEAR,
            ).length;

    /** 几条线都在第几步的地方写字最合适；代价不到 1 就是谁也没压着 */
    const seek = (members: number[]): { step: number; cost: number } => {
        const steps = tracks[members[0]].open.length;
        const costs = Array.from({ length: steps }, (_, step) => {
            const areas = members.map((at) =>
                areaOf(at, tracks[at].open[step]),
            );
            return areas.reduce(
                (sum, area, i) =>
                    sum +
                    hits(area, solid) * 1000 +
                    hits(area, [...words, ...areas.slice(0, i)]) * 500 +
                    covered(area, members[i]) * 4,
                Math.abs(step / (steps - 1) - EARLY),
            );
        });
        const cost = Math.min(...costs);
        return { step: costs.indexOf(cost), cost };
    };

    const groups = new Map<string, number[]>();
    tracks.forEach(({ label, group }, i) => {
        if (label) groups.set(group, [...(groups.get(group) ?? []), i]);
    });
    for (const members of groups.values()) {
        // 排成一行会压着别的线时，各自找地方
        const sets =
            seek(members).cost < 1 ? [members] : members.map((at) => [at]);
        for (const set of sets) {
            const { step } = seek(set);
            for (const at of set) {
                places[at] = tracks[at].open[step];
                words.push(areaOf(at, places[at]));
            }
        }
    }
    return places;
}
