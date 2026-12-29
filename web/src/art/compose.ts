// 由图案、种子与画幅决定一叠纸怎么剪。纯函数：同样的参数总是得到同样的形状。

import type { Art } from "../api/client";
import { dice } from "./random";
import type { Composition, Scene } from "./scene";
import { bloom } from "./motifs/bloom";
import { circuit } from "./motifs/circuit";
import { field } from "./motifs/field";
import { lattice } from "./motifs/lattice";
import { orbit } from "./motifs/orbit";
import { strata } from "./motifs/strata";
import { terrain } from "./motifs/terrain";
import { wave } from "./motifs/wave";

const MOTIFS: Record<Art["motif"], (scene: Scene) => Composition> = {
    bloom,
    circuit,
    field,
    lattice,
    orbit,
    strata,
    terrain,
    wave,
};

/** 尺寸越小层数越少：34px 的缩略图三层，整幅封面七层 */
export const levelsFor = (short: number): number =>
    short < 44 ? 3 : short < 90 ? 4 : short < 170 ? 5 : short < 330 ? 6 : 7;

export interface Frame {
    /** 画布尺寸，CSS 像素 */
    width: number;
    height: number;
    /** 留给文字的高度占比 */
    plate: number;
}

export function compose(art: Art, frame: Frame): Composition & Scene {
    const short = Math.min(frame.width, frame.height);
    const w = (frame.width / short) * 100;
    const h = (frame.height / short) * 100;
    const scene: Scene = {
        w,
        h,
        open: h * (1 - frame.plate),
        levels: levelsFor(short),
        coarse: short < 90,
        dice: dice(art.seed),
    };
    return { ...scene, ...MOTIFS[art.motif](scene) };
}
