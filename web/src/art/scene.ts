// 一张剪纸的几何约定：图案只管「每层纸剪成什么形状」，颜色、影子与纹理交给 press.ts。

import type { Dice } from "./random";

export type Point = readonly [x: number, y: number];

/** 画幅坐标：短边恒为 100，长边按比例换算 */
export interface Scene {
    w: number;
    h: number;
    /** 图案可用到的高度；再往下最前一层纸保持完整，留给文字 */
    open: number;
    /** 纸的层数，含最里与最前两层 */
    levels: number;
    /** 小图：图形放大、数量减少 */
    coarse: boolean;
    /** 文字在上方，整幅颠倒着画：y 越大越靠上。有上下之分的图案要看它 */
    flip: boolean;
    /** 整幅的色相，图案要另配一种颜色时看它 */
    hue: number;
    dice: Dice;
}

export interface Sheet {
    /** 纸的外形，几段 SVG 路径取并集；rule 为 evenodd 时每段内部按奇偶镂空 */
    solid: string[];
    rule?: "evenodd";
    /** 从外形里剪掉的部分，同样取并集 */
    cut?: string[];
    /** 剪成字的镂空 */
    letters?: Letters;
    /** 0 在最里面，1 在最前面，决定颜色 */
    depth: number;
    /** 用点睛色的那张 */
    accent?: boolean;
    /** 整面铺开的色纸，上面印浅色字；不随 depth 变化 */
    block?: boolean;
    /** 不用整幅的色相，两色对开时用 */
    hue?: number;
    /** 离下面一层多高，决定影子落多远；缺省 1 */
    rise?: number;
    /** 搁在下面那层上的小件，图层错动时跟着它走 */
    rests?: boolean;
}

/** 镂空的字。越往里的纸 inset 越大，剪口越窄，露出一级级台阶；inset 是字号的倍数 */
export interface Letters {
    /** 一段一段的字，各有字号；at 是基线左端 */
    runs: readonly { text: string; at: Point; size: number }[];
    inset: number;
}

/** 从里到外的一叠纸，与光最亮的位置 */
export interface Composition {
    sheets: Sheet[];
    focus: Point;
}

/** 决定一叠纸怎么剪：每种图案有几个，今日的大卡另有自己的 */
export type Design = (scene: Scene) => Composition;

/** 四周多剪出的一圈，图层错动与影子都不会露出边 */
export const BLEED = 14;
