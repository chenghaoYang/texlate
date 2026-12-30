// 「一个数字」后面那组真实数值排成一排台阶：每级多高、站在哪里，大数字写在哪块空处。
// 高度从零起、和数值成正比。卡片和点开后的图用同一套算法，展开时台阶才对得上。
// 单位都是画幅坐标，短边 100，和样式里的 cqmin 一样大。

import type { Cite, Story } from "../../api/client";
import type { Scene } from "../../art/scene";

export interface Stair {
    label: string;
    shown: string;
    value: number;
    /** 标题说的就是这一级 */
    lead: boolean;
    cite: Cite;
    /** 有最高那级的几成高，0 到 1 */
    share: number;
}
/** 对照的那一组，和台阶一级对一级 */
export interface Rail {
    label: string;
    shown: string;
    values: number[];
    shares: number[];
}
export interface Flight {
    stairs: Stair[];
    rail?: Rail;
}

/** 没有一组数、或者全是零时，封面照旧只剪数字 */
export function flightOf({ values, beside }: Story): Flight | undefined {
    const most = Math.max(
        0,
        ...values.map(({ value }) => value),
        ...(beside?.values ?? []),
    );
    if (values.length < 2 || !most) return undefined;
    return {
        stairs: values.map((it) => ({ ...it, share: it.value / most })),
        rail: beside
            ? { ...beside, shares: beside.values.map((value) => value / most) }
            : undefined,
    };
}

/** 台阶站的地方：top 是最高那级的顶，base 是地面 */
export interface Ground {
    left: number;
    right: number;
    top: number;
    base: number;
}

/** 两级之间空出一级宽的几成 */
export const APART = 0.25;

/** 第 i 级的左边在哪里、有多宽 */
export function treadAt(
    { left, right }: Pick<Ground, "left" | "right">,
    count: number,
    i: number,
): { x: number; w: number } {
    const w = (right - left) / (count + (count - 1) * APART);
    return { x: left + i * w * (1 + APART), w };
}

/** 摆在哪里：窄卡里字在下面，宽卡里字在左边，故事页的封面四周要写刻度，小图铺满 */
export type Place = "over" | "beside" | "page" | "small";

/** 卡片上文字离边多远 */
export const MARGIN = 5.5;
/** 一级连同旁边的空最多这么宽，画面再宽也不撑成一堵墙 */
const PITCH = 24;
/** 故事页的封面上，图离边多远：上面写数值，下面写名字、对照和出处 */
const PAGE = { side: 8, top: 20, foot: 28 };

export function groundOf(
    { w, h, open }: Pick<Scene, "w" | "h" | "open">,
    place: Place,
    count: number,
): Ground {
    if (place === "over")
        return { left: MARGIN, right: w - MARGIN, top: 12.5, base: open - 3 };
    if (place === "small")
        return { left: 14, right: w - 14, top: 16, base: h - 16 };
    if (place === "beside") {
        const right = w - 7;
        return {
            left: right - Math.min(w * 0.48, count * PITCH),
            right,
            top: 9,
            base: h - 9,
        };
    }
    const spare = Math.max(PAGE.side, (w - count * PITCH) / 2);
    return {
        left: spare,
        right: w - spare,
        top: PAGE.top,
        base: h - PAGE.foot,
    };
}

/** 故事页封面上那块地方写成样式。不必等画好，首帧就在位 */
export const pageInset = (count: number): string =>
    `${PAGE.top}cqmin ` +
    `max(${PAGE.side}cqmin, (100cqw - ${count * PITCH}cqmin) / 2) ` +
    `${PAGE.foot}cqmin`;

/** 大写字高占字号的比例 */
export const RISE = 0.72;
/** 数字至少该有这么大；为此台阶可以矮一些 */
const GOAL = 27;
/** 矮到几成为止 */
const LOWEST = 0.5;
/** 数字离下面的台阶至少这么远 */
export const CLEAR = 4;

export interface Room {
    x: number;
    y: number;
    w: number;
    h: number;
    /** 靠哪边写：台阶在右边升上去就靠左 */
    side: "start" | "center" | "end";
}

/**
 * 大数字写在台阶上方最大的一块空处，字头和最高那级的顶平齐。高低差得多时空处本来就大；
 * 都差不多高时让台阶整体矮下去一截。em 是这个数字有几个字号那么宽，left 是文字的左边。
 */
export function settle(
    { stairs }: Flight,
    ground: Ground,
    em: number,
    left = ground.left,
): { ground: Ground; room: Room } {
    const count = stairs.length;
    const tall = ground.base - ground.top;
    let best = { score: -1, reach: 1, room: { x: left, y: 0, w: 0, h: 0 } };
    let side: Room["side"] = "start";
    for (let reach = 1; reach > LOWEST; reach -= 0.02)
        for (let from = 0; from < count; from++)
            // 写在第 from 级到第 to 级（不含）的上方；左边另有空地时一级也不压着
            for (
                let to = from || left >= ground.left ? from + 1 : 0;
                to <= count;
                to++
            ) {
                const under = stairs.slice(from, to);
                const x = from ? treadAt(ground, count, from).x : left;
                const last = treadAt(ground, count, Math.max(0, to - 1));
                const end = to ? last.x + last.w : last.x - last.w * APART;
                const high = Math.max(0, ...under.map(({ share }) => share));
                const room = {
                    x,
                    y: ground.top,
                    w: end - x,
                    h: tall * (1 - high * reach) - (to ? CLEAR : 0),
                };
                const size = Math.min(room.w / em, room.h / RISE);
                // 差不多大时靠左，和下面的文字对齐
                const score =
                    Math.min(1, size / GOAL) * reach ** 0.7 +
                    size / 1e4 +
                    (from ? 0 : 0.02);
                if (size <= 0 || score <= best.score) continue;
                best = { score, reach, room };
                side = !from ? "start" : to === count ? "end" : "center";
            }
    return {
        ground: { ...ground, top: ground.base - tall * best.reach },
        room: { ...best.room, side },
    };
}
