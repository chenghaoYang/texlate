// 把样式里写的颜色算成屏幕上看到的颜色，好量对比度。jsdom 不认 color-mix 和 oklch，这里只
// 实现样式里用到的几种写法。

type Triple = [number, number, number];
/** 线性光的红绿蓝与不透明度，都在 0 到 1 之间 */
export type Color = [...Triple, number];

const times = (rows: Triple[], [a, b, c]: Triple) =>
    rows.map(([x, y, z]) => x * a + y * b + z * c) as Triple;
const linear = (v: number) =>
    v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const encoded = (v: number) =>
    v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
const clamp = (v: number) => Math.min(Math.max(v, 0), 1);

const toOklab = (rgb: Triple): Triple =>
    times(
        [
            [0.2104542553, 0.793617785, -0.0040720468],
            [1.9779984951, -2.428592205, 0.4505937099],
            [0.0259040371, 0.7827717662, -0.808675766],
        ],
        times(
            [
                [0.4122214708, 0.5363325363, 0.0514459929],
                [0.2119034982, 0.6806995451, 0.1073969566],
                [0.0883024619, 0.2817188376, 0.6299787005],
            ],
            rgb,
        ).map(Math.cbrt) as Triple,
    );
const fromOklab = (lab: Triple): Triple =>
    times(
        [
            [4.0767416621, -3.3077115913, 0.2309699292],
            [-1.2684380046, 2.6097574011, -0.3413193965],
            [-0.0041960863, -0.7034186147, 1.707614701],
        ],
        times(
            [
                [1, 0.3963377774, 0.2158037573],
                [1, -0.1055613458, -0.0638541728],
                [1, -0.0894841775, -1.291485548],
            ],
            lab,
        ).map((v) => v ** 3) as Triple,
    ).map(clamp) as Triple;
const fromOklch = (l: number, c: number, h: number): Triple =>
    fromOklab([l, c * Math.cos(h), c * Math.sin(h)]);

/** 在括号外面的 `mark` 处断开 */
export function split(text: string, mark: string): string[] {
    const parts = [""];
    let depth = 0;
    for (const char of text) {
        depth += char === "(" ? 1 : char === ")" ? -1 : 0;
        if (char === mark && !depth) parts.push("");
        else parts[parts.length - 1] += char;
    }
    return parts.map((part) => part.trim()).filter(Boolean);
}

/** 30%，或者 calc(0.5 * 70%) */
function share(text: string): number {
    const [, times = "1", percent] =
        text.match(/^(?:calc\(([\d.]+) \* )?([\d.]+)%\)?$/) ?? [];
    return (Number(times) * Number(percent)) / 100;
}

/** 相对颜色里的一项：原样取用，或用 min、max 限在一边 */
function channel(text: string, own: Record<string, number>): number {
    const [, bound, name, by] =
        text.match(/^(min|max)\((\w), ([\d.]+)\)$/) ?? [];
    if (bound) return Math[bound as "min" | "max"](own[name], Number(by));
    return own[text] ?? Number(text);
}

const KINDS: Record<string, (inner: string) => Color> = {
    rgb(inner) {
        const [r, g, b, , alpha = "1"] = split(inner, " ");
        const rgb = [r, g, b].map((v) => linear(Number(v) / 255)) as Triple;
        return [...rgb, alpha.endsWith("%") ? share(alpha) : Number(alpha)];
    },
    oklch(inner) {
        const parts = split(inner, " ");
        if (parts[0] !== "from") {
            const [l, c, h] = parts.map(Number);
            return [...fromOklch(l, c, (h * Math.PI) / 180), 1];
        }
        const [r, g, b, alpha] = colorOf(parts[1]);
        const [l, x, y] = toOklab([r, g, b]);
        const own = { l, c: Math.hypot(x, y), h: Math.atan2(y, x) };
        const [light, chroma, hue] = parts
            .slice(2)
            .map((part) => channel(part, own));
        return [...fromOklch(light, chroma, hue), alpha];
    },
    "color-mix"(inner) {
        const [space, first, second] = split(inner, ",");
        const [color, amount = "50%"] = split(first, " ");
        return mix(
            colorOf(color),
            colorOf(second),
            share(amount),
            space === "in oklab",
        );
    },
};

/** 一个颜色值，里面的变量已经换成了值 */
export function colorOf(value: string): Color {
    const text = value.trim();
    if (text === "transparent") return [0, 0, 0, 0];
    if (text.startsWith("#")) {
        const raw = text.slice(1);
        const full = raw.length === 3 ? raw.replace(/./g, "$&$&") : raw;
        const rgb = [0, 2, 4].map((at) =>
            linear(parseInt(full.slice(at, at + 2), 16) / 255),
        ) as Triple;
        return [...rgb, 1];
    }
    const [, kind = "", inner = ""] = text.match(/^([\w-]+)\((.*)\)$/) ?? [];
    if (!KINDS[kind]) throw new Error(`不认识的颜色：${text}`);
    return KINDS[kind](inner);
}

/** `part` 份的 a 与其余的 b；透明的一方按不透明度折算 */
function mix(a: Color, b: Color, part: number, oklab: boolean): Color {
    const into = ([r, g, bl]: Color): Triple =>
        oklab ? toOklab([r, g, bl]) : [encoded(r), encoded(g), encoded(bl)];
    const [x, y] = [into(a), into(b)];
    const [p, q] = [a[3] * part, b[3] * (1 - part)];
    const alpha = p + q;
    if (!alpha) return [0, 0, 0, 0];
    const mixed = x.map((v, i) => (v * p + y[i] * q) / alpha) as Triple;
    const rgb = oklab
        ? fromOklab(mixed)
        : (mixed.map((v) => linear(clamp(v))) as Triple);
    return [...rgb, alpha];
}

/** 半透明的一层盖在底上看到的颜色 */
export const over = (top: Color, under: Color): Color => {
    const seen = [0, 1, 2].map((i) =>
        linear(encoded(top[i]) * top[3] + encoded(under[i]) * (1 - top[3])),
    ) as Triple;
    return [...seen, 1];
};

const luminance = ([r, g, b]: Color) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** WCAG 的对比度 */
export function contrast(a: Color, b: Color): number {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
}

/** 红色弱与绿色弱的人看到的颜色，按最重的算（Machado 等，2009） */
const WEAK: Triple[][] = [
    [
        [0.152286, 1.052583, -0.204868],
        [0.114503, 0.786281, 0.099216],
        [-0.003882, -0.048116, 1.051998],
    ],
    [
        [0.367322, 0.860646, -0.227968],
        [0.280085, 0.672501, 0.047413],
        [-0.01182, 0.04294, 0.968881],
    ],
];

/** 两种颜色看上去差多远：一般人看，和红绿色弱的人看。在 OKLab 里量，黑白相差 100 */
export function apart(a: Color, b: Color): { normal: number; weak: number } {
    const far = (view: (rgb: Triple) => Triple) => {
        const [x, y] = [a, b].map(([r, g, bl]) => toOklab(view([r, g, bl])));
        return 100 * Math.hypot(...x.map((v, i) => v - y[i]));
    };
    return {
        normal: far((rgb) => rgb),
        weak: Math.min(
            ...WEAK.map((rows) =>
                far((rgb) => times(rows, rgb).map(clamp) as Triple),
            ),
        ),
    };
}
