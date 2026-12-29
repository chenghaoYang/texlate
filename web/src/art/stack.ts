// 叠纸的几种常用做法：最里垫一整张；同一个开口一层层往里收；一格一格各剪各的深度。

import { wholeSheet } from "./shapes";
import { BLEED, type Point, type Scene, type Sheet } from "./scene";

/** 最里面完整的一张 */
export const ground = (scene: Scene): Sheet => ({
    solid: [wholeSheet(scene)],
    depth: 0,
});

/** 文字区与图案隔得开：没有文字时图案可以铺满整幅 */
export const roomy = ({ open, h }: Scene): boolean => open > h * 0.86;

/**
 * 有上下之分的图案站在哪里：文字在下方时站在文字区上缘，其余时候站在画幅底边。
 * tall 是能站多高，y 把「离地多高」换成画幅坐标，foot 是一直剪到画外或刚好剪到地面。
 */
export function standing(scene: Scene) {
    const { h, open, flip } = scene;
    const full = roomy(scene);
    const tall = full ? h : open;
    return {
        tall,
        foot: flip || full ? -BLEED : 0,
        y: (up: number) => (flip ? up : tall - up),
    };
}

/**
 * 圆形的图案放在哪里、多大。旁边有文字时往画外挪一点、只露出大半个，
 * 比缩在空处的一小枚饱满
 */
export function medal(scene: Scene): { centre: Point; radius: number } {
    const { w, h, open, dice } = scene;
    const x = w * dice.between(0.4, 0.6);
    if (roomy(scene))
        return {
            centre: [x, h * dice.between(0.44, 0.56)],
            radius: Math.min(w, h) * 0.45,
        };
    const radius = Math.min(w * 0.49, open * 0.72);
    return { centre: [x, open - radius - 1.5], radius };
}

/**
 * 一口越往里越窄的井。opening 给出某一层剪掉的形状：u 为 0 是最里一层、1 是最前一层；
 * margin 让开口四周再收窄一点，其中一层因此露出一道点睛色的边。
 */
export function sink(
    scene: Scene,
    opening: (u: number, margin: number, k: number) => string[],
): Sheet[] {
    const { levels, coarse, dice } = scene;
    const hot = Math.max(1, dice.whole(2, levels - 2));
    const sheets = [ground(scene)];
    for (let k = 1; k < levels; k++) {
        const u = (k - 1) / (levels - 2);
        if (k === hot)
            sheets.push({
                solid: [wholeSheet(scene)],
                cut: opening(u, coarse ? 6 : 2.4, k),
                depth: 0.5,
                accent: true,
                rise: 0.8,
            });
        sheets.push({
            solid: [wholeSheet(scene)],
            cut: opening(u, 0, k),
            depth: k / (levels - 1),
            rise: k === hot ? 0.5 : 1,
        });
    }
    return sheets;
}

export interface Pit {
    /** 往下剪几层，1 到 levels−1 */
    deep: number;
    /** 剪口的形状；每深一层往里收一圈 */
    cut(inset: number): string;
}

/**
 * 一面纸上许多个坑，深浅各不相同。step 是每一级台阶的宽度；hot 那个坑底垫着点睛色。
 * 窄的坑 rise 要小，不然坑底整个落在影子里，看不出颜色
 */
export function pits(
    scene: Scene,
    cells: readonly Pit[],
    step: number,
    hot?: Pit,
    rise = 1,
): Sheet[] {
    const { levels } = scene;
    const patch = Math.max(1, Math.floor(levels / 2) - 1);
    const sheets = [ground(scene)];
    for (let k = 1; k < levels; k++) {
        if (hot && k === patch)
            sheets.push({
                solid: [hot.cut(0)],
                depth: 0.3,
                accent: true,
                rise: rise * 0.3,
                rests: true,
            });
        const passed = levels - k;
        sheets.push({
            solid: [wholeSheet(scene)],
            cut: cells
                .filter(({ deep }) => deep >= passed)
                .map(({ cut }) => cut((passed - 1) * step)),
            depth: k / (levels - 1),
            rise,
        });
    }
    return sheets;
}
