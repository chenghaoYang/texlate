// 纸张配色 —— 从一个色相推出一叠纸的颜色。封面与星图的岛屿共用，浅深两套界面各一套：
// 白天是浮雕，最前一层近白、越往里越深；夜里是纸雕灯，最前一层沉下去，光从最里面透出来。

export type Scheme = "light" | "dark";

/** 封面用哪种纸：最前一层近白的、浅彩的、深色的，或外面一种颜色、里面一种颜色。
    缺省是近白的；只有论文封面按种子换着用，同一个主题放在一排才不会一个样 */
export const TONES = ["white", "tint", "solid", "duet"] as const;
/** plain 是还没染色的白纸，只看得出层次，不用在封面上 */
export type Tone = (typeof TONES)[number] | "plain";

/** 亮度 0–1、彩度、色相角 */
type Lch = readonly [l: number, c: number, h: number];

/** 从最里一层到最前一层的亮度与彩度，中间层按位置插值 */
const RAMP: Record<Scheme, readonly (readonly [number, number])[]> = {
    light: [
        [0.31, 0.1],
        [0.43, 0.135],
        [0.565, 0.16],
        [0.7, 0.145],
        [0.835, 0.088],
        [0.945, 0.03],
    ],
    dark: [
        [0.83, 0.1],
        [0.7, 0.135],
        [0.565, 0.135],
        [0.44, 0.11],
        [0.335, 0.078],
        [0.255, 0.046],
    ],
};

/** 黄色天生偏亮，压暗就发绿发脏，所以单独配一套：越暗越走向橙红，最深也不到褐黑。
    第三个数是色相 */
const GOLD: Record<Scheme, readonly Lch[]> = {
    light: [
        [0.48, 0.14, 41],
        [0.58, 0.165, 47],
        [0.68, 0.172, 56],
        [0.78, 0.158, 68],
        [0.88, 0.098, 80],
        [0.956, 0.034, 88],
    ],
    dark: [
        [0.87, 0.118, 86],
        [0.77, 0.155, 74],
        [0.655, 0.16, 60],
        [0.5, 0.132, 47],
        [0.365, 0.086, 41],
        [0.262, 0.038, 48],
    ],
};

/** 深色纸：最前一层压暗，越往里越亮，像从背后打了光。白天用；夜里的纸本来就是这样，
    只把整叠提亮一档 */
const SOLID: readonly (readonly [number, number])[] = [
    [0.93, 0.05],
    [0.84, 0.1],
    [0.74, 0.14],
    [0.63, 0.155],
    [0.52, 0.15],
    [0.43, 0.13],
];
const SOLID_GOLD: readonly Lch[] = [
    [0.95, 0.08, 92],
    [0.89, 0.13, 84],
    [0.81, 0.16, 74],
    [0.71, 0.17, 60],
    [0.6, 0.16, 49],
    [0.5, 0.138, 43],
];
/** 没染色的纸只有明暗 */
const PLAIN: Record<Scheme, readonly (readonly [number, number])[]> = {
    light: [
        [0.8, 0.006],
        [0.985, 0.002],
    ],
    dark: [
        [0.48, 0.006],
        [0.285, 0.004],
    ],
};
/** 浅彩的纸用到整叠颜色的哪里为止 */
const TINT = 0.8;
/** 夜里的深色纸从整叠颜色的哪里开始 */
const LIFTED = 0.62;

/** 八种主题色相各配三个搭档，按色环上看着舒服的组合手工挑选：点睛色只露一小块，两张纸各占半幅时
    另一半用 partner 的浅色，third 和前两种都分得开，用来画对照 */
const MATCHES: readonly {
    hue: number;
    accent: number;
    partner: number;
    third: number;
}[] = [
    { hue: 255, accent: 45, partner: 45, third: 165 },
    { hue: 45, accent: 235, partner: 255, third: 165 },
    { hue: 165, accent: 45, partner: 85, third: 255 },
    { hue: 85, accent: 25, partner: 255, third: 255 },
    { hue: 350, accent: 75, partner: 85, third: 255 },
    { hue: 145, accent: 75, partner: 85, third: 255 },
    { hue: 295, accent: 65, partner: 45, third: 165 },
    { hue: 25, accent: 220, partner: 220, third: 145 },
];

/** 色环上从 a 转到 b 的最短角度，带方向 */
const turn = (a: number, b: number) => ((b - a + 540) % 360) - 180;

/** 离黄色有多近，0–1；越近越用 GOLD 那一套 */
const goldness = (hue: number) => Math.exp(-((turn(hue, 88) / 26) ** 2));

/** 画画的老办法：暗处偏蓝紫，亮处偏黄。返回该亮度下应偏转到的色相 */
function lean(hue: number, l: number): number {
    const h = ((hue % 360) + 360) % 360;
    const warm = h < 90 || h > 270;
    const side = l < 0.6 ? 270 : 90;
    const distance = Math.abs(turn(h, side));
    // 暖色向红、紫一侧走，冷色向蓝、绿一侧走，都不穿过对面
    const sign = (side === 270) === warm ? -1 : 1;
    const amount =
        Math.min(18, distance) * Math.min(1, Math.abs(l - 0.6) / 0.3);
    return (h + sign * amount + 360) % 360;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** 两种颜色按色环上较近的方向混合 */
const blend = (a: Lch, b: Lch, t: number): Lch => [
    mix(a[0], b[0], t),
    mix(a[1], b[1], t),
    (a[2] + turn(a[2], b[2]) * t + 360) % 360,
];

/** OKLCH 换算成线性 Display P3 的三个分量 */
export function toLinearP3([l, c, h]: Lch): [number, number, number] {
    const a = c * Math.cos((h * Math.PI) / 180);
    const b = c * Math.sin((h * Math.PI) / 180);
    const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const x = 1.2268798759 * L - 0.5578149945 * M + 0.281391045 * S;
    const y = -0.0405757452 * L + 1.1122868033 * M - 0.0717110581 * S;
    const z = -0.0763729367 * L - 0.4214933324 * M + 1.5869240198 * S;
    return [
        2.4934969119 * x - 0.9313836179 * y - 0.4027107845 * z,
        -0.8294889696 * x + 1.7626640603 * y + 0.0236246858 * z,
        0.0358458302 * x - 0.0761723893 * y + 0.956884524 * z,
    ];
}

const inGamut = (color: Lch) =>
    toLinearP3(color).every((v) => v >= -0.0005 && v <= 1.0005);

/** 屏幕显示不了的彩度就收到能显示为止，避免浏览器截断时把颜色带偏 */
function fit(l: number, c: number, h: number): Lch {
    if (inGamut([l, c, h])) return [l, c, h];
    let low = 0;
    let high = c;
    for (let i = 0; i < 12; i++) {
        const mid = (low + high) / 2;
        if (inGamut([l, mid, h])) low = mid;
        else high = mid;
    }
    return [l, low, h];
}

/** 沿一叠颜色取一处；黄色另用 golden 那一叠 */
function along(
    ramp: readonly (readonly [number, number])[],
    golden: readonly Lch[],
    hue: number,
    depth: number,
): Lch {
    const at = Math.min(1, Math.max(0, depth)) * (ramp.length - 1);
    const i = Math.min(ramp.length - 2, Math.floor(at));
    const l = mix(ramp[i][0], ramp[i + 1][0], at - i);
    const c = mix(ramp[i][1], ramp[i + 1][1], at - i);
    const gold = blend(golden[i], golden[i + 1], at - i);
    return fit(...blend([l, c, lean(hue, l)], gold, goldness(hue)));
}

/** 里面透着光的一叠：越往里越亮 */
const glow = (hue: number, depth: number, scheme: Scheme): Lch =>
    scheme === "light"
        ? along(SOLID, SOLID_GOLD, hue, depth)
        : along(RAMP.dark, GOLD.dark, hue, depth);

/** 一层纸的颜色；depth 0 在最里面，1 在最前面 */
export function paperLch(
    hue: number,
    depth: number,
    scheme: Scheme,
    tone: Tone = "white",
): Lch {
    if (tone === "plain") {
        const [inner, front] = PLAIN[scheme];
        const at = Math.min(1, Math.max(0, depth));
        return [mix(inner[0], front[0], at), mix(inner[1], front[1], at), 260];
    }
    // 里面那种颜色总是亮的，像盒子里点着灯；压暗了与外面的颜色叠在一起会发脏
    if (tone === "duet" && depth < 0.5)
        return glow(matchOf(hue).accent, 0.1 + depth * 0.9, scheme);
    if (tone === "solid")
        return glow(hue, scheme === "light" ? depth : depth * LIFTED, scheme);
    return along(
        RAMP[scheme],
        GOLD[scheme],
        hue,
        tone === "tint" ? depth * TINT : depth,
    );
}

/** 离得最近的那种主题色相配好的几个搭档 */
export const matchOf = (
    hue: number,
): { accent: number; partner: number; third: number } =>
    MATCHES.reduce((best, next) =>
        Math.abs(turn(hue, next.hue)) < Math.abs(turn(hue, best.hue))
            ? next
            : best,
    );

export const css = ([l, c, h]: Lch, alpha = 1): string =>
    `oklch(${l.toFixed(4)} ${c.toFixed(4)} ${h.toFixed(1)}${alpha < 1 ? ` / ${alpha}` : ""})`;

export interface PaperPalette {
    tone: Tone;
    /** 一层纸的颜色；shift 微调亮度，用来画同一张纸上的明暗 */
    sheet(depth: number, shift?: number): string;
    /** 点睛的那张纸 */
    accent(shift?: number): string;
    /** 受光的切口亮多少、背光的暗多少，都是相对纸色的亮度差 */
    rim: number;
    crease: number;
    /** 贴着纸边的近影，与落得更远的柔影 */
    contact: string;
    shadow: string;
    /** 印在最前一层上的字：标题与说明 */
    ink: string;
    inkSoft: string;
    /** 整面铺开的色纸，与印在上面的浅色字 */
    block(shift?: number): string;
    blockInk: string;
    blockInkSoft: string;
}

/** 色纸的亮度与彩度：白天浓一些，夜里沉一些，浅色字都看得清 */
const BLOCK: Record<Scheme, readonly [number, number]> = {
    light: [0.47, 0.145],
    dark: [0.36, 0.1],
};
export function blockLch(hue: number, scheme: Scheme, shift = 0): Lch {
    const [l, c] = BLOCK[scheme];
    const [, , h] = blend([l, c, lean(hue, l)], [l, c, 42], goldness(hue));
    return fit(l + shift, c, h);
}

export function paperPalette(
    hue: number,
    scheme: Scheme,
    tone: Tone = "white",
): PaperPalette {
    const day = scheme === "light";
    // 里外两色时里面已经是搭档色，点睛就用回自己的颜色；白纸上没有点睛色
    const spot: Lch =
        tone === "duet"
            ? glow(hue, 0.35, scheme)
            : tone === "plain"
              ? paperLch(hue, 0.3, scheme, tone)
              : [day ? 0.72 : 0.78, day ? 0.17 : 0.15, matchOf(hue).accent];
    const pale = !day || tone === "solid";
    /** 影子带一点纸的颜色；白纸上的浅，也不带颜色 */
    const cast = (alpha: number) => {
        if (!day) return "rgb(0 0 0 / 0.5)";
        if (tone === "plain") return `rgb(0 0 0 / ${alpha * 0.45})`;
        return css(fit(0.16, 0.06, lean(hue, 0.16)), alpha);
    };
    return {
        tone,
        sheet(depth, shift = 0) {
            const [l, c, h] = paperLch(hue, depth, scheme, tone);
            return css(fit(l + shift, c, h));
        },
        accent: (shift = 0) => css(fit(spot[0] + shift, spot[1], spot[2])),
        rim: 0.16,
        crease: 0.09,
        contact: cast(0.4),
        shadow: cast(0.42),
        ink: pale ? css(fit(0.975, 0.012, hue)) : css(fit(0.25, 0.07, hue)),
        inkSoft: pale
            ? css(fit(tone === "solid" ? 0.9 : 0.8, 0.035, hue))
            : css(fit(0.43, 0.075, hue)),
        block: (shift = 0) => css(blockLch(hue, scheme, shift)),
        blockInk: css(fit(0.985, 0.012, hue)),
        blockInkSoft: css(fit(0.9, 0.035, hue)),
    };
}
