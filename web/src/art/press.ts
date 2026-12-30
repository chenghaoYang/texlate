// 压纸机：把一叠剪好的纸画到画布上。每层都有落在下一层上的近影和柔影，
// 受光的切口亮一线，背光的暗一线，最后统一压一遍纸的颗粒。
// 光固定从左上来；星图的岛屿也用它，两处的纸看起来出自同一张桌子。

import { paperPalette, type PaperPalette, type Scheme } from "./paper";
import { dice } from "./random";
import type { Letters, Point, Sheet } from "./scene";

export interface Table {
    /** 画布像素尺寸 */
    width: number;
    height: number;
    /** 每个画幅单位合多少画布像素 */
    unit: number;
    /** 画布四周多留的像素，图层错动时用 */
    pad: number;
    /** 图案整体右移的像素，文字在左边时使用 */
    left?: number;
    /** 上下翻转：文字区在上方时使用。光的方向不变 */
    flip?: boolean;
    /** 切口亮线的粗细，画布像素 */
    rim: number;
}

/** 光照方向：影子朝右下，竖向比横向落得远 */
const FALL: Point = [0.55, 1];

export const blank = (width: number, height: number) => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(width));
    canvas.height = Math.max(1, Math.ceil(height));
    return canvas;
};

export const brush = (canvas: HTMLCanvasElement): CanvasRenderingContext2D =>
    canvas.getContext("2d", { colorSpace: "display-p3" })!;

/** 剪纸用的草稿，每种尺寸留一张。画布互相取用时整张拷贝，
    草稿比画面大多少就白拷多少，所以不共用一张大的 */
const drafts = new Map<string, HTMLCanvasElement>();
const KEEP = 5;

function draft(
    { width, height }: Table,
    use = "sheet",
): CanvasRenderingContext2D {
    const key = `${use} ${width}x${height}`;
    const canvas = drafts.get(key) ?? blank(width, height);
    // 重新放到末尾，超出数量时先丢最久没用的
    drafts.delete(key);
    drafts.set(key, canvas);
    if (drafts.size > KEEP) {
        const [oldest, unused] = drafts.entries().next().value!;
        unused.width = unused.height = 0;
        drafts.delete(oldest);
    }
    const g = brush(canvas);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.clearRect(0, 0, width, height);
    return g;
}

/** 同一张纸上的明暗：白天从左上到右下渐暗，夜里离光源越近越亮。
    渐变随画布变换缩放，所以按画幅坐标定义 */
function shade(
    g: CanvasRenderingContext2D,
    { width, height, pad, unit, left = 0, flip }: Table,
    tone: (shift: number) => string,
    [x, y]: Point,
    scheme: Scheme,
): CanvasGradient {
    const w = (width - 2 * pad - left) / unit;
    const h = (height - 2 * pad) / unit;
    const day = scheme === "light";
    const light = day
        ? g.createLinearGradient(0, flip ? h : 0, w * 0.7, flip ? 0 : h)
        : g.createRadialGradient(x, y, 0, x, y, Math.max(w, h) * 0.8);
    light.addColorStop(0, tone(day ? 0.018 : 0.035));
    light.addColorStop(1, tone(day ? -0.022 : -0.05));
    return light;
}

/** 画出一层纸本身（不含影子），返回草稿 */
function cutOut(
    sheet: Sheet,
    table: Table,
    colors: PaperPalette,
    focus: Point,
    scheme: Scheme,
): HTMLCanvasElement {
    const { height, unit, pad, left = 0, rim, flip } = table;
    const g = draft(table);
    const tone = (shift: number) =>
        sheet.accent
            ? colors.accent(shift)
            : sheet.block
              ? colors.block(shift)
              : colors.sheet(sheet.depth, shift);
    const solid = sheet.solid.map((d) => new Path2D(d));
    const holes = sheet.cut?.map((d) => new Path2D(d)) ?? [];
    /** shift 沿光的方向错开几个像素 */
    const place = (shift: number) =>
        g.setTransform(
            unit,
            0,
            0,
            flip ? -unit : unit,
            pad + left + shift * 0.8,
            (flip ? height - pad : pad) + shift,
        );
    const fill = (paths: Path2D[], rule?: CanvasFillRule) => {
        for (const path of paths) g.fill(path, rule);
    };
    // 先铺受光的亮边，再盖上错开一线的纸色，只有朝左上的边缘露出亮边
    place(0);
    g.fillStyle = tone(colors.rim);
    fill(solid, sheet.rule);
    g.globalCompositeOperation = "source-atop";
    place(rim);
    g.fillStyle = shade(g, table, tone, focus, scheme);
    fill(solid, sheet.rule);
    // 剪口同理：错开的剪口落在纸上的那一线，一侧亮、一侧暗
    g.fillStyle = tone(-colors.crease);
    place(-rim);
    fill(holes);
    g.fillStyle = tone(colors.rim);
    place(rim);
    fill(holes);
    g.globalCompositeOperation = "destination-out";
    place(0);
    fill(holes);
    for (const run of sheet.letters?.runs ?? []) {
        const hole = draft(table, "letters");
        stamp(run, sheet.letters!.inset * run.size, table, hole);
        const press = (color: string, shift: number) => {
            hole.globalCompositeOperation = "source-in";
            hole.fillStyle = color;
            hole.fillRect(0, 0, table.width, height);
            g.drawImage(hole.canvas, shift * 0.8, shift);
        };
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalCompositeOperation = "source-atop";
        press(tone(-colors.crease), -rim);
        press(tone(colors.rim), rim);
        g.globalCompositeOperation = "destination-out";
        g.drawImage(hole.canvas, 0, 0);
    }
    return g.canvas;
}

/** 镂空字用笔画最粗的窄体，才容得下几级台阶 */
export const LETTER_FONT = (size: number) =>
    `900 ${size}px "Avenir Next Condensed", -apple-system, sans-serif`;

/** 汉字的字形是一笔一笔叠出来的，笔画交叉处也有轮廓 */
const STACKED = /\p{Script=Han}/u;
/** 收这种字时朝几个方向各挪一次 */
const TURNS = 16;

/** 一段字的形状，四周往里收 inset */
function stamp(
    { text, at, size }: Letters["runs"][number],
    inset: number,
    table: Table,
    g: CanvasRenderingContext2D,
) {
    const { unit, pad, left = 0 } = table;
    g.setTransform(unit, 0, 0, unit, pad + left, pad);
    g.font = LETTER_FONT(size);
    g.fillText(text, ...at);
    if (inset && STACKED.test(text)) {
        // 沿轮廓擦会在交叉处也擦出缝来，所以让字和挪开一点的自己求交
        const whole = draft(table, "whole");
        whole.drawImage(g.canvas, 0, 0);
        const box = g.measureText(text);
        const [x, y] = [
            at[0] - box.actualBoundingBoxLeft,
            at[1] - box.actualBoundingBoxAscent,
        ];
        g.save();
        // 求交会动到整张画布，只圈出字的那一块，省下大半时间
        g.beginPath();
        g.rect(
            x,
            y,
            at[0] + box.actualBoundingBoxRight - x,
            at[1] + box.actualBoundingBoxDescent - y,
        );
        g.clip();
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalCompositeOperation = "destination-in";
        for (let i = 0; i < TURNS; i++) {
            const angle = (i / TURNS) * 2 * Math.PI;
            const reach = inset * unit;
            g.drawImage(
                whole.canvas,
                Math.cos(angle) * reach,
                Math.sin(angle) * reach,
            );
        }
        g.restore();
    } else if (inset) {
        // 先写满，再沿笔画的边擦掉一圈
        g.globalCompositeOperation = "destination-out";
        g.lineJoin = "round";
        g.lineWidth = inset * 2;
        g.strokeText(text, ...at);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
}

/** 把一层纸连同影子放到目标画布上 */
export function lay(
    target: CanvasRenderingContext2D,
    sheet: Sheet,
    table: Table,
    colors: PaperPalette,
    focus: Point,
    scheme: Scheme,
) {
    const { width, unit } = table;
    const own =
        sheet.hue === undefined
            ? colors
            : paperPalette(sheet.hue, scheme, colors.tone);
    const paper = cutOut(sheet, table, own, focus, scheme);
    const rise = sheet.rise ?? 1;
    /** 纸画在画布外，只让影子落进来，切口的抗锯齿因此不会被叠粗 */
    const cast = (fall: number, blur: number, color: string) => {
        target.shadowColor = color;
        target.shadowBlur = blur * unit * rise;
        target.shadowOffsetX = FALL[0] * fall * unit * rise + width * 2;
        target.shadowOffsetY = FALL[1] * fall * unit * rise;
        target.drawImage(paper, -width * 2, 0);
    };
    target.save();
    cast(2.1, 5.2, colors.shadow);
    cast(0.45, 0.9, colors.contact);
    target.restore();
    target.drawImage(paper, 0, 0);
}

let grainTile: HTMLCanvasElement | undefined;
/** 纸的颗粒：深浅各半的细噪点 */
function grain(): HTMLCanvasElement {
    if (grainTile) return grainTile;
    const size = 192;
    const roll = dice(20261229);
    const tile = blank(size, size);
    const g = tile.getContext("2d")!;
    const image = g.createImageData(size, size);
    for (let i = 0; i < image.data.length; i += 4) {
        const v = roll() > 0.5 ? 255 : 0;
        image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
        image.data[i + 3] = 6 + roll() * 16;
    }
    g.putImageData(image, 0, 0);
    grainTile = tile;
    return tile;
}

export function texture(
    target: CanvasRenderingContext2D,
    width: number,
    height: number,
) {
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalCompositeOperation = "soft-light";
    target.fillStyle = target.createPattern(grain(), "repeat")!;
    target.fillRect(0, 0, width, height);
    target.restore();
}
