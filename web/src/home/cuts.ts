// 翻译页的剪纸：台面是一叠散开的色纸，两页纸上各剪出一个字，一边原文、一边译文。

import { LETTER_FONT } from "../art/press";
import {
    BLEED,
    type Design,
    type Point,
    type Scene,
    type Sheet,
} from "../art/scene";
import { polygon, wholeSheet } from "../art/shapes";

/** 最外两张之间张开多少度；轴心在画面下方多远，以露出的高度计 */
const SPREAD = 62;
const REACH = 1.35;

/** 铺在下面、印着字的那张纸，上缘剪成一道舒缓的弧 */
function foreground({ w, h, open, dice }: Scene): Sheet {
    const sway = dice.between(2, 3.4) * dice.pick([1, -1]);
    const edge = (share: number): string =>
        `${(-BLEED + share * (w + 2 * BLEED)).toFixed(2)} ${(open + sway * Math.sin((share - 0.12) * Math.PI * 1.5)).toFixed(2)}`;
    return {
        solid: [
            `M${edge(0)}C${edge(1 / 3)} ${edge(2 / 3)} ${edge(1)}L${w + BLEED} ${h + BLEED}H${-BLEED}Z`,
        ],
        depth: 1,
        rise: 1.5,
    };
}

/** 一叠色纸绕着画面下方的一点散开 */
export const fan: Design = (scene) => {
    const { w, h, open, levels } = scene;
    const [cx, cy]: Point = [w / 2, open * REACH];
    const half = Math.min(w, open) * 0.31;
    const leaf = (degrees: number): string => {
        const turn = (degrees * Math.PI) / 180;
        const corner = (x: number, y: number): Point => [
            cx + x * Math.cos(turn) - y * Math.sin(turn),
            cy + x * Math.sin(turn) + y * Math.cos(turn),
        ];
        const top = -cy * 1.02;
        return polygon([
            corner(-half, top),
            corner(half, top),
            corner(half, 0),
            corner(-half, 0),
        ]);
    };
    const leaves = Array.from({ length: levels + 1 }, (_, k): Sheet => {
        const share = k / levels;
        return {
            solid: [leaf((share - 0.5) * SPREAD)],
            depth: 0.12 + share * 0.66,
        };
    });
    return {
        sheets: [
            { solid: [wholeSheet(scene)], depth: 0 },
            ...leaves,
            ...(open < h ? [foreground(scene)] : []),
        ],
        focus: [w / 2, open / 2],
    };
};

/** 圆头的一道细缝 */
const slit = (x: number, y: number, length: number, thick: number): string => {
    const r = thick / 2;
    const end = `a${r} ${r} 0 0 1 0`;
    return `M${x + r} ${y}h${length - thick}${end} ${thick}h${thick - length}${end} ${-thick}Z`;
};

/** 三行字各占版心多宽，末行短一些 */
const LINES = [1, 0.94, 0.52];

let pen: CanvasRenderingContext2D | undefined;
/** 把字摆在上半页的正中 */
function centred(text: string, size: number, { w, h }: Scene) {
    pen ??= document.createElement("canvas").getContext("2d")!;
    pen.font = LETTER_FONT(size);
    const box = pen.measureText(text);
    const width = box.actualBoundingBoxLeft + box.actualBoundingBoxRight;
    const at: Point = [
        (w - width) / 2 + box.actualBoundingBoxLeft,
        h * 0.12 + box.actualBoundingBoxAscent,
    ];
    return { text, at, size };
}

/** 一页纸：上面剪出一个字，下面几行剪成细缝，都露出底下一级级的色纸 */
const page =
    (text: string, size: number): Design =>
    (scene) => {
        const { w, h, levels } = scene;
        const steps = levels - 1;
        const runs = [centred(text, size, scene)];
        const lines = (inset: number) =>
            LINES.map((share, i) =>
                slit(
                    13 + inset,
                    h * 0.745 + i * 8.4 + inset,
                    (w - 26) * share - inset * 2,
                    3.4 - inset * 2,
                ),
            );
        const sheets = Array.from({ length: steps }, (_, k): Sheet => {
            /** 离最前一层还有几层 */
            const below = steps - 1 - k;
            return {
                solid: [wholeSheet(scene)],
                letters: { runs, inset: below * 0.0085 },
                cut: below < 3 ? lines(below * 0.55) : [],
                depth: (k + 1) / steps,
                rise: below ? 0.6 : 1,
            };
        });
        return {
            sheets: [
                { solid: [wholeSheet(scene)], depth: 0, accent: true },
                ...sheets,
            ],
            focus: [w / 2, h / 2],
        };
    };

/** 汉字笔画多、四面撑满，字号要小一些才和拉丁字母一样重 */
export const letterPage = (text: string): Design =>
    page(text, /\p{Script=Han}/u.test(text) ? 82 : 100);
