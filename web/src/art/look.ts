// 一篇论文的封面长什么样：主题定图案和颜色，论文自己的种子定剪法和用纸。
// 同一篇在任何地方都是同一张；同一个主题的几篇放在一排，各有各的样子。

import type { Art } from "../api/client";
import { TONES, type Tone } from "./paper";
import type { Design } from "./scene";
import { bloom } from "./motifs/bloom";
import { circuit } from "./motifs/circuit";
import { field } from "./motifs/field";
import { lattice } from "./motifs/lattice";
import { orbit } from "./motifs/orbit";
import { strata } from "./motifs/strata";
import { terrain } from "./motifs/terrain";
import { wave } from "./motifs/wave";

export const CUTS: Record<Art["motif"], readonly Design[]> = {
    bloom,
    circuit,
    field,
    lattice,
    orbit,
    strata,
    terrain,
    wave,
};

/** 种子的低位已经决定了图案里的细节，这里取高位，互不相干 */
const chosen = <T>(items: readonly T[], seed: number, shift: number): T =>
    items[(seed >>> shift) % items.length];

export const designOf = ({ motif, seed }: Art): Design =>
    chosen(CUTS[motif], seed, 7);
export const toneOf = ({ seed }: Art): Tone => chosen(TONES, seed, 17);
