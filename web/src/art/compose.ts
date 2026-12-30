// 由图案、种子与画幅决定一叠纸怎么剪。纯函数：同样的参数总是得到同样的形状。

import type { Art } from "../api/client";
import { dice } from "./random";
import {
    BLEED,
    type Composition,
    type Design,
    type Point,
    type Scene,
    type Sheet,
} from "./scene";
import { designOf } from "./look";

/** 尺寸越小层数越少：34px 的缩略图三层，整幅封面七层 */
export const levelsFor = (short: number): number =>
    short < 44 ? 3 : short < 90 ? 4 : short < 170 ? 5 : short < 330 ? 6 : 7;

export interface Frame {
    /** 画布尺寸，CSS 像素 */
    width: number;
    height: number;
    /** 留给文字的占比：文字在左时是宽度的占比，否则是高度的 */
    plate: number;
    /** 文字在哪边，缺省在下。在左边时图案退到右边，左边盖一整张纸；在上边时整幅颠倒着画 */
    at?: "top" | "bottom" | "left";
}

export function compose(
    art: Art,
    frame: Frame,
    design: Design = designOf(art),
): Composition & Scene {
    const short = Math.min(frame.width, frame.height);
    const w = (frame.width / short) * 100;
    const h = (frame.height / short) * 100;
    const beside = frame.at === "left";
    const clear = beside ? w * frame.plate : 0;
    const roll = dice(art.seed);
    const scene: Scene = {
        w: w - clear,
        h,
        open: beside ? h : h * (1 - frame.plate),
        levels: levelsFor(short),
        coarse: short < 90,
        flip: frame.at === "top",
        hue: art.hue,
        dice: roll,
    };
    const picture = design(scene);
    if (beside) picture.sheets.push(panel(clear, h, roll));
    return { ...scene, ...picture };
}

/** 盖在左边、印着文字的那张纸，右缘剪成一道舒缓的弧 */
function panel(clear: number, h: number, dice: Scene["dice"]): Sheet {
    const left = -clear - BLEED;
    const sway = dice.between(3, 5) * dice.pick([1, -1]);
    const edge = (t: number): Point => [
        4 + sway * Math.sin((t - 0.12) * Math.PI * 1.5),
        -BLEED + t * (h + 2 * BLEED),
    ];
    const [a, b, c, d] = [0, 1 / 3, 2 / 3, 1].map(edge);
    const at = ([x, y]: Point) => `${x.toFixed(2)} ${y.toFixed(2)}`;
    return {
        solid: [
            `M${left} ${-BLEED}L${at(a)}C${at(b)} ${at(c)} ${at(d)}` +
                `L${left} ${h + BLEED}Z`,
        ],
        depth: 1,
        rise: 1.5,
    };
}
