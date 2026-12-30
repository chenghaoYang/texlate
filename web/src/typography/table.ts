// table —— 排版的两张表。字体搭配写清用哪两款字、各放大多少，预设在搭配上再定字号、
// 行宽、段落和纸色。加一种搭配或一套预设，都只加一行。
//
// 「字」= 一个汉字的宽度 = 1em。数字一律用西文字体的等高数字，代码一律用系统等宽字体。

import type { PaperThemeChoice } from "../theme/catalog";
import type { HanId, LatinId } from "./faces";

/** 译文、上下对照、左右对照、原文 */
export const VIEWS = ["zh", "pair", "side", "en"] as const;
export type View = (typeof VIEWS)[number];

export type Paragraph = "gap" | "indent";

interface Weights {
    body: number;
    /** 深色纸上的正文：浅色的字看起来更粗，可调字重的字体用细一点的 */
    night: number;
    bold: number;
    head: number;
    title: number;
}

const SERIF: Weights = {
    body: 400,
    night: 400,
    bold: 700,
    head: 700,
    title: 900,
};
const SANS: Weights = {
    body: 400,
    night: 400,
    bold: 600,
    head: 600,
    title: 600,
};

export interface Pairing {
    /** 汉字字体的名字；同一款字配了两种西文时，第二套加上用途 */
    name: { zh: string; en: string };
    han: HanId;
    /** 西文字体和它的缩放（%），缩放后小写字母与汉字看起来一样大 */
    latin: readonly [LatinId, number];
    /** 同样标 18px，各款汉字看起来大小不同，按这个倍数找平 */
    scale: number;
    /** 行高，几倍字号 */
    line: number;
    /** 行宽，几个字 */
    measure: number;
    /** 公式与代码的字号（em） */
    math: number;
    code: number;
    weight: Weights;
    /** 手写体撑不起标题，换成宋体 */
    head?: "songti";
}

export const PAIRINGS = {
    paper: {
        name: { zh: "宋体", en: "Songti" },
        han: "songti",
        latin: ["Charter", 105],
        scale: 1,
        line: 1.8,
        measure: 38,
        math: 1.1,
        code: 0.87,
        weight: SERIF,
    },
    clear: {
        name: { zh: "苹方", en: "PingFang" },
        han: "pingfang",
        latin: ["San Francisco", 100],
        scale: 0.96,
        line: 1.75,
        measure: 38,
        math: 1.1,
        code: 0.88,
        weight: SANS,
    },
    journal: {
        name: { zh: "宋体·学刊", en: "Songti, Journal" },
        han: "songti",
        latin: ["STIX Two", 107],
        scale: 1,
        line: 1.8,
        measure: 40,
        math: 1.1,
        code: 0.87,
        weight: SERIF,
    },
    classic: {
        name: { zh: "思源宋体", en: "Source Han Serif" },
        han: "noto",
        latin: ["Source Serif", 109],
        scale: 0.97,
        line: 1.8,
        measure: 38,
        math: 1.13,
        code: 0.9,
        weight: { ...SERIF, night: 380, title: 700 },
    },
    letter: {
        name: { zh: "霞鹜文楷", en: "LXGW WenKai" },
        han: "wenkai",
        latin: ["Iowan", 100],
        scale: 1.03,
        line: 1.75,
        measure: 36,
        math: 1.07,
        code: 0.85,
        weight: SERIF,
        head: "songti",
    },
    kai: {
        name: { zh: "楷体", en: "Kaiti" },
        han: "kaiti",
        latin: ["Palatino", 91],
        scale: 1.14,
        line: 1.6,
        measure: 34,
        math: 0.96,
        code: 0.76,
        weight: SERIF,
        head: "songti",
    },
    fang: {
        name: { zh: "仿宋", en: "Fangsong" },
        han: "fangsong",
        latin: ["Palatino", 95],
        scale: 1.1,
        line: 1.7,
        measure: 36,
        math: 1,
        code: 0.8,
        weight: SERIF,
        head: "songti",
    },
    legible: {
        name: { zh: "苹方·易辨识", en: "PingFang, Legible" },
        han: "pingfang",
        latin: ["Atkinson", 104],
        scale: 0.96,
        line: 1.75,
        measure: 36,
        math: 1.1,
        code: 0.88,
        weight: SANS,
    },
    round: {
        name: { zh: "圆体", en: "Yuanti" },
        han: "yuanti",
        latin: ["Avenir Next", 103],
        scale: 0.98,
        line: 1.8,
        measure: 34,
        math: 1.1,
        code: 0.88,
        weight: { ...SERIF, title: 700 },
    },
} satisfies Record<string, Pairing>;

export type PairingId = keyof typeof PAIRINGS;
export const PAIRING_IDS = Object.keys(PAIRINGS) as PairingId[];

export interface Preset {
    name: { zh: string; en: string };
    fonts: PairingId;
    /** 选的字号，实际再乘搭配里的倍数 */
    size: number;
    /** 不写就用搭配自己的 */
    line?: number;
    measure?: number;
    paragraph: Paragraph;
    /** 浅色外观与深色外观各用哪种纸 */
    light: PaperThemeChoice;
    dark: PaperThemeChoice;
    /** 选中时一并换成这种显示 */
    view?: View;
}

export const PRESETS = {
    paper: {
        name: { zh: "纸书", en: "Paper" },
        fonts: "paper",
        size: 18,
        paragraph: "gap",
        light: "ivory",
        dark: "auto",
    },
    clear: {
        name: { zh: "清朗", en: "Clear" },
        fonts: "clear",
        size: 18,
        paragraph: "gap",
        light: "none",
        dark: "auto",
    },
    journal: {
        name: { zh: "学刊", en: "Journal" },
        fonts: "journal",
        size: 17,
        line: 1.75,
        paragraph: "indent",
        light: "none",
        dark: "auto",
    },
    letter: {
        name: { zh: "手札", en: "Letter" },
        fonts: "letter",
        size: 18,
        paragraph: "gap",
        light: "sepia",
        dark: "dark",
    },
    night: {
        name: { zh: "夜读", en: "Night" },
        fonts: "classic",
        size: 18,
        line: 1.9,
        measure: 36,
        paragraph: "gap",
        light: "night",
        dark: "night",
    },
    bilingual: {
        name: { zh: "对照精读", en: "Bilingual" },
        fonts: "paper",
        size: 18,
        line: 1.75,
        measure: 34,
        paragraph: "gap",
        light: "ivory",
        dark: "auto",
        view: "pair",
    },
} satisfies Record<string, Preset>;

export type PresetId = keyof typeof PRESETS;
export const PRESET_IDS = Object.keys(PRESETS) as PresetId[];

export const pairingOf = (id: PairingId): Pairing => PAIRINGS[id];
export const presetOf = (id: PresetId): Preset => PRESETS[id];
