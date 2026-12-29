// faces —— 排版用到的每一款字体从哪里来。系统自带的按名字登记；内置的随安装包带着，
// 西文是整份，中文切成约百片，只取页面上出现的字所在的那几片。

import { createSignal } from "solid-js";
import atkinsonItalic from "@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-italic.woff2?url";
import atkinsonRoman from "@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2?url";
import atkinsonMore from "@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-ext-wght-normal.woff2?url";
import notoDouble from "@fontsource-variable/noto-serif-sc/files/noto-serif-sc-chinese-simplified-wght-normal-3.woff2?url";
import notoSingle from "@fontsource-variable/noto-serif-sc/files/noto-serif-sc-latin-wght-normal.woff2?url";
import sourceGreek from "@fontsource-variable/source-serif-4/files/source-serif-4-greek-wght-normal.woff2?url";
import sourceItalic from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-italic.woff2?url";
import sourceRoman from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2?url";
import sourceMore from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-ext-wght-normal.woff2?url";
import { PAIRING_IDS, pairingOf, type PairingId } from "./table";

interface Face {
    src: string;
    /** 一个字重，或可变字重的一段。写成一个数时，可变字体就停在这个粗细 */
    weight: string;
    italic?: true;
    /** 只管这些字符 */
    range?: string;
    features?: string;
}

const local = (name: string) => `local("${name}")`;
const file = (url: string) => `url("${url}") format("woff2")`;

/** 四个字面都要登记，少了粗体，加粗里的数字会发细 */
const installed = (
    roman: string,
    italic: string,
    bold: string,
    boldItalic: string,
): Face[] => [
    { src: local(roman), weight: "400" },
    { src: local(italic), weight: "400", italic: true },
    { src: local(bold), weight: "700" },
    { src: local(boldItalic), weight: "700", italic: true },
];

/** 带变音符号的字母，多见于人名 */
const EXTENDED = "U+100-24F,U+1E00-1EFF";
const GREEK = "U+370-3FF";

const LATIN = {
    /** 四个字面在 styles/fonts.css 里登记，标题也用它 */
    Charter: [],
    "San Francisco": [{ src: local("system-ui"), weight: "100 900" }],
    "STIX Two": [
        { src: local("STIX Two Text"), weight: "400 700" },
        { src: local("STIXTwoText-Italic"), weight: "400", italic: true },
        {
            src: local("STIXTwoText-Italic_Bold-Italic"),
            weight: "700",
            italic: true,
        },
    ],
    Iowan: installed(
        "IowanOldStyle-Roman",
        "IowanOldStyle-Italic",
        "IowanOldStyle-Bold",
        "IowanOldStyle-BoldItalic",
    ),
    Palatino: installed(
        "Palatino-Roman",
        "Palatino-Italic",
        "Palatino-Bold",
        "Palatino-BoldItalic",
    ),
    "Avenir Next": installed(
        "AvenirNext-Medium",
        "AvenirNext-MediumItalic",
        "AvenirNext-Bold",
        "AvenirNext-BoldItalic",
    ),
    // 放大到与汉字相称后，同样标 400 会比思源宋体黑一截，各退几十
    "Source Serif": [
        { src: file(sourceRoman), weight: "340" },
        { src: file(sourceRoman), weight: "660" },
        { src: file(sourceItalic), weight: "340", italic: true },
        { src: file(sourceItalic), weight: "660", italic: true },
        { src: file(sourceMore), weight: "340", range: EXTENDED },
        { src: file(sourceMore), weight: "660", range: EXTENDED },
        { src: file(sourceGreek), weight: "340", range: GREEK },
        { src: file(sourceGreek), weight: "660", range: GREEK },
    ],
    Atkinson: [
        { src: file(atkinsonRoman), weight: "200 800" },
        { src: file(atkinsonItalic), weight: "200 800", italic: true },
        { src: file(atkinsonMore), weight: "200 800", range: EXTENDED },
    ],
} satisfies Record<string, Face[]>;
export type LatinId = keyof typeof LATIN;

type Sheet = () => Promise<{ default: string }>;

interface Han {
    /** 写进 font-family 的名字 */
    family: string;
    /** 要自己登记的字面，一个家族可以有几份 */
    faces?: Record<string, Face[]>;
    /** 内置的整套分片 */
    sheets?: Sheet[];
    /** macOS 按需下载的字体，看有没有这一款 */
    probe?: string;
    /** 末尾兜底用哪一类 */
    sans?: true;
    /** 本身是手写体，强调时改用宋体才看得出来 */
    script?: true;
}

const notoSheet: Sheet = () =>
    import("@fontsource-variable/noto-serif-sc/index.css?inline");
const wenkaiSheet: Sheet = () =>
    import("lxgw-wenkai-webfont/lxgwwenkai-regular.css?inline");
const wenkaiBold: Sheet = () =>
    import("lxgw-wenkai-webfont/lxgwwenkai-bold.css?inline");

const HAN = {
    songti: { family: '"TX Songti"' },
    pingfang: {
        family: '"TX Dots", "PingFang SC"',
        // 苹方的省略号沉在基线上，借冬青黑的，居中
        faces: {
            "TX Dots": [
                {
                    src: local("HiraginoSansGB-W3"),
                    weight: "100 900",
                    range: "U+2026",
                },
            ],
        },
        sans: true,
    },
    noto: {
        family: '"TX Noto Marks", "Noto Serif SC Variable"',
        // 弯引号默认占一个字宽，收成半个；破折号比两个字短一截，用宋体的
        faces: {
            "TX Noto Marks": [
                {
                    src: file(notoDouble),
                    weight: "200 900",
                    range: "U+201C-201D",
                    features: '"halt"',
                },
                {
                    src: file(notoSingle),
                    weight: "200 900",
                    range: "U+2018-2019",
                    features: '"halt"',
                },
                {
                    src: local("STSongti-SC-Regular"),
                    weight: "200 900",
                    range: "U+2014",
                },
            ],
        },
        sheets: [notoSheet],
    },
    wenkai: {
        family: '"LXGW WenKai"',
        sheets: [wenkaiSheet, wenkaiBold],
        script: true,
    },
    // 楷体与圆体写 font-weight 拿不到粗体，要按名字登记
    kaiti: {
        family: '"TX Kaiti"',
        faces: {
            "TX Kaiti": [
                { src: local("STKaitiSC-Regular"), weight: "400" },
                { src: local("STKaitiSC-Black"), weight: "600 900" },
            ],
        },
        probe: "STKaitiSC-Regular",
        script: true,
    },
    // 仿宋没有粗体，照排版的惯例加粗用宋体
    fangsong: {
        family: '"TX Fangsong"',
        faces: {
            "TX Fangsong": [
                { src: local("STFangsong"), weight: "400" },
                { src: local("STSongti-SC-Black"), weight: "600 900" },
            ],
        },
        probe: "STFangsong",
    },
    yuanti: {
        family: '"TX Yuanti"',
        faces: {
            "TX Yuanti": [
                { src: local("STYuanti-SC-Regular"), weight: "400" },
                { src: local("STYuanti-SC-Bold"), weight: "600 900" },
            ],
        },
        probe: "STYuanti-SC-Regular",
        sans: true,
    },
} satisfies Record<string, Han>;
export type HanId = keyof typeof HAN;
const hanOf = (id: PairingId): Han => HAN[pairingOf(id).han];

// ---------------------------------------------------------------- 字体栈

/** 每套搭配的几条字体栈：中文段落、整段英文、标题、中文里的强调 */
export interface Stacks {
    mixed: string;
    whole: string;
    head: string;
    em: string;
}

const latinName = (id: LatinId, size: number) =>
    id === "Charter" ? "TX Charter" : `TX ${id} ${size}`;
/** 正文放大过的，标题里的宋体按同样的比例缩回来 */
const headSize = (id: PairingId) => Math.round(100 / pairingOf(id).scale);

export function stacks(id: PairingId): Stacks {
    const { latin, head } = pairingOf(id);
    const { family, sans, script } = hanOf(id);
    const rest = sans ? '"PingFang SC", sans-serif' : '"Songti SC", serif';
    const west = `"${latinName(...latin)}"`;
    const mixed = `${west}, ${family}, ${rest}`;
    return {
        mixed,
        whole: `"${latinName(...latin)} EN", ${rest}`,
        head: head ? `${west}, "TX Songti ${headSize(id)}", ${rest}` : mixed,
        em: script
            ? `${west}, "TX Songti", serif`
            : `${west}, "TX Kaiti", "LXGW WenKai", serif`,
    };
}

// ---------------------------------------------------------------- 登记

/** 混排时西文只管字母、数字和常见符号；弯引号、省略号、破折号、间隔号归中文字体 */
const WESTERN =
    "U+20-7E,U+A0-B6,U+B8-24F,U+370-3FF,U+1E00-1EFF,U+2010-2013," +
    "U+2020-2022,U+2032-2033,U+20AC,U+2122,U+2212";

const rule = (family: string, face: Face, size = 100): string =>
    [
        `@font-face{font-family:"${family}"`,
        `src:${face.src}`,
        `font-weight:${face.weight}`,
        "font-display:block",
        face.italic && "font-style:italic",
        size !== 100 && `size-adjust:${size}%`,
        face.range && `unicode-range:${face.range}`,
        face.features && `font-feature-settings:${face.features}`,
    ]
        .filter(Boolean)
        .join(";") + "}";

/** 表里每套搭配要用的全部字面。只是登记，用到时才读字体文件 */
export function faceRules(): string {
    const out = new Set<string>();
    for (const id of PAIRING_IDS) {
        const { latin, head } = pairingOf(id);
        const [name, size] = latin;
        const family = latinName(name, size);
        for (const face of LATIN[name] as Face[]) {
            const range = face.range ?? WESTERN;
            out.add(rule(family, { ...face, range }, size));
            out.add(rule(`${family} EN`, face, size));
        }
        for (const [name, faces] of Object.entries(hanOf(id).faces ?? {}))
            for (const face of faces) out.add(rule(name, face));
        if (head) {
            const black = {
                src: local("STSongti-SC-Black"),
                weight: "400 900",
            };
            out.add(rule(`TX Songti ${headSize(id)}`, black, headSize(id)));
        }
    }
    return [...out].join("\n");
}

export function addStyle(css: string): void {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
}

/** 启动时登记一次，再看按需下载的几款系统字体在不在 */
export function registerFaces(): void {
    addStyle(faceRules());
    void findSystemFonts();
}

const sheets = new Map<Sheet, Promise<void>>();
function attach(sheet: Sheet): Promise<void> {
    let work = sheets.get(sheet);
    if (!work) {
        work = sheet().then(({ default: css }) => addStyle(css));
        sheets.set(sheet, work);
        work.catch(() => sheets.delete(sheet));
    }
    return work;
}

// ---------------------------------------------------------------- 系统里有没有

/** 按需下载的系统字体里装了哪几款；还没查完时是空的 */
const [found, setFound] = createSignal<ReadonlySet<string>>();

async function findSystemFonts(): Promise<void> {
    const names = Object.values(HAN).flatMap(({ probe }: Han) => probe ?? []);
    const hits = await Promise.all(
        names.map((name) =>
            Promise.resolve()
                .then(() => new FontFace("probe", local(name)).load())
                .then(
                    () => name,
                    () => "",
                ),
        ),
    );
    const there = new Set(hits);
    setFound(there);
    // 没有系统楷体时，强调用内置的文楷
    if (!there.has(HAN.kaiti.probe)) await attach(wenkaiSheet).catch(() => {});
}

/** 这台电脑上能不能用这套搭配 */
export function usable(id: PairingId): boolean {
    const { probe } = hanOf(id);
    return !probe || !!found()?.has(probe);
}
/** 选了却没装的，用宋体那一套顶替 */
export const standIn = (id: PairingId): PairingId =>
    found() && !usable(id) ? "paper" : id;

// ---------------------------------------------------------------- 备齐

/** 等到这时还没齐就先排，字体到了再换上 */
const LONGEST = 1500;

/** 备齐一套搭配：西文、标题，以及 `text` 里出现的汉字 */
export async function prepare(chosen: PairingId, text = ""): Promise<void> {
    const id = standIn(chosen);
    const { weight } = pairingOf(id);
    const { mixed, whole, head } = stacks(id);
    const letters = `${[...new Set(text)].join("")}Aa1`;
    const all = async () => {
        await Promise.all((hanOf(id).sheets ?? []).map(attach));
        await Promise.all(
            [
                `${weight.body} 18px ${mixed}`,
                `${weight.bold} 18px ${mixed}`,
                `${weight.body} 18px ${whole}`,
                `${weight.head} 18px ${head}`,
            ].map((font) => document.fonts?.load(font, letters)),
        );
    };
    await Promise.race([
        all().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, LONGEST)),
    ]);
}
