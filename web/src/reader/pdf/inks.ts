/**
 * 换纸色：pdf.js 照原样画好一页，再把白纸黑字整页换成读者选的纸和墨。
 *
 * 灰度只看深浅：白变成纸色，黑变成墨色，中间按比例。彩色在浅色纸上随纸色变暖变暗，像印在
 * 那张纸上；在深色纸上深浅对调、色相不变：浅黄的底变成深黄，深红的字变成亮红。深浅的次序
 * 不乱，原来看得清的字还看得清，图例和图里的线也还对得上。
 *
 * 图片不能这样换，照片会变成底片：浅色纸上按印在那张纸上算，深色纸上略微压暗。
 */

type Rgb = readonly [number, number, number];

export interface Paper {
    background: string;
    foreground: string;
}

const STEPS = 32;
const SIDE = STEPS + 1;
/** 三个通道各走一格，在表里隔多远 */
const [RED, GREEN, BLUE] = [SIDE * SIDE * 3, SIDE * 3, 3];
const ALL = RED + GREEN + BLUE;
/** 到这么鲜艳就算彩色，不再当作带一点颜色的灰 */
const VIVID = 0.12;
/** 深色纸上，彩色比同样深浅的灰更亮一些，浅色的底和线才不会陷进纸里 */
const LIFT = 0.5;
/** 太亮的彩色会淡成白，看不出是什么颜色 */
const BRIGHTEST = 0.82;
/** 深色纸上的照片留几成亮度 */
const DIMMED = 0.88;

export class Inks {
    readonly dark: boolean;
    private readonly paper: Rgb;
    private readonly ink: Rgb;
    /** 颜色立方体各格点换成什么，中间的按比例取 */
    private readonly table = new Float32Array(SIDE ** 3 * 3);
    /** 照片的三个通道各乘几成 */
    private readonly wash: Rgb;

    constructor(paper: Paper) {
        this.paper = parse(paper.background);
        this.ink = parse(paper.foreground);
        this.dark = oklab(this.paper)[0] < oklab(this.ink)[0];
        this.wash = this.dark
            ? [DIMMED, DIMMED, DIMMED]
            : [this.paper[0], this.paper[1], this.paper[2]];
        let at = 0;
        for (let r = 0; r < SIDE; r++)
            for (let g = 0; g < SIDE; g++)
                for (let b = 0; b < SIDE; b++) {
                    const node = [r / STEPS, g / STEPS, b / STEPS] as const;
                    for (const channel of this.swap(node))
                        this.table[at++] = channel * 255;
                }
    }

    /** 一个颜色换成什么，各通道 0–1 */
    swap(color: Rgb): Rgb {
        const onGrey = (depth: Rgb) =>
            each(
                (i) => this.paper[i] + (this.ink[i] - this.paper[i]) * depth[i],
            );
        if (!this.dark) return onGrey(each((i) => 1 - color[i]));
        const [light, a, b] = oklab(color);
        const vivid = Math.min(1, Math.hypot(a, b) / VIVID);
        const grey = encode(light ** 3);
        const depth = Math.max(0, 1 - grey) ** (1 - LIFT * vivid);
        const plain = onGrey([depth, depth, depth]);
        if (vivid < 1e-4) return plain;
        const [base, tintA, tintB] = oklab(plain);
        const lit = Math.min(base, 1 - (1 - BRIGHTEST) * vivid);
        // 色相不变，屏幕显示不出那么鲜艳时减到能显示为止。
        let [low, high] = [0, 1];
        let best = plain;
        for (let step = 0; step < 7; step++) {
            const share = step ? (low + high) / 2 : 1;
            const tried = fromOklab([
                lit,
                tintA + a * share,
                tintB + b * share,
            ]);
            if (tried.every((v) => v > -0.002 && v < 1.002)) {
                best = tried;
                if (share === 1) break;
                low = share;
            } else high = share;
        }
        return best;
    }

    /**
     * 换掉一块画面里的颜色，就地改。``pictures`` 与它一样大，不透明处是照片，半透明的是
     * 照片的边和影子。
     */
    repaint(page: ImageData, pictures?: ImageData | null): void {
        const { data } = page;
        const pixels = new Uint32Array(data.buffer, data.byteOffset);
        let [before, after] = [-1, 0];
        for (let i = 0; i < pixels.length; i++) {
            const cover = pictures ? pictures.data[i * 4 + 3]! : 0;
            const pixel = pixels[i]!;
            if (pixel !== before) {
                before = pixel;
                after = this.look(pixel);
            }
            if (cover) this.expose(data, i * 4, after, cover / 255);
            else pixels[i] = after;
        }
    }

    /**
     * 查表。取这个颜色所在的那个四面体的四个角，从最大的通道往小的走；灰度恰好落在对角线
     * 上，没有误差。这里每个像素都要走一遍，所以不建临时的数组。
     */
    private look(pixel: number): number {
        const { table } = this;
        const x = ((pixel & 255) * STEPS) / 255;
        const y = (((pixel >> 8) & 255) * STEPS) / 255;
        const z = (((pixel >> 16) & 255) * STEPS) / 255;
        const xi = x < STEPS ? x | 0 : STEPS - 1;
        const yi = y < STEPS ? y | 0 : STEPS - 1;
        const zi = z < STEPS ? z | 0 : STEPS - 1;
        const fx = x - xi;
        const fy = y - yi;
        const fz = z - zi;
        const most = Math.max(fx, fy, fz);
        const least = Math.min(fx, fy, fz);
        const middle = fx + fy + fz - most - least;
        const first = fx === most ? RED : fy === most ? GREEN : BLUE;
        const last = fz === least ? BLUE : fy === least ? GREEN : RED;
        const from = xi * RED + yi * GREEN + zi * BLUE;
        const through = from + ALL - last;
        let out = 0xff000000;
        for (let c = 0; c < 3; c++) {
            const value =
                table[from + c]! * (1 - most) +
                table[from + first + c]! * (most - middle) +
                table[through + c]! * (middle - least) +
                table[from + ALL + c]! * least;
            out |= Math.max(0, Math.min(255, Math.round(value))) << (c * 8);
        }
        return out >>> 0;
    }

    /** 照片上的一个点；边和影子叠在白纸上，换掉透出来的那部分白 */
    private expose(
        data: Uint8ClampedArray,
        at: number,
        around: number,
        cover: number,
    ): void {
        // 盖得很薄的地方多半是影子的尽头，照旧当作纸面。
        const share = Math.min(1, cover * 4);
        for (let c = 0; c < 3; c++) {
            const seen =
                data[at + c]! * this.wash[c]! +
                (1 - cover) * 255 * (this.paper[c]! - this.wash[c]!);
            const page = (around >> (c * 8)) & 255;
            data[at + c] = page + (Math.max(0, seen) - page) * share;
        }
    }
}

// ---------- 颜色换算 ----------

const each = (pick: (channel: 0 | 1 | 2) => number): Rgb => [
    pick(0),
    pick(1),
    pick(2),
];

function parse(hex: string): Rgb {
    const value = parseInt(hex.replace("#", ""), 16);
    return each((i) => ((value >> (16 - i * 8)) & 255) / 255);
}

const decode = (v: number) =>
    v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;

const encode = (v: number) =>
    v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;

/** OKLab：深浅和色相分开的颜色空间，调深浅时蓝不会偏紫 */
function oklab(color: Rgb): Rgb {
    const [r, g, b] = each((i) => decode(color[i]));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
}

function fromOklab([light, a, b]: Rgb): Rgb {
    const l = (light + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (light - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (light - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
        encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
        encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
        encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    ];
}
