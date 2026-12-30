// 小图：同一套画笔离屏画几张地图。四季度小图里，各季的论文合起来是灰色的底，要看的那些从底上
// 隆起、上色；等待时的插画没有底，一层一层把纸放下。

import type { Chart, Paper } from "./chart";
import { createField, layerAt, raise, type Points } from "./field";
import type { Layout } from "./lenses";
import { clamp, mix } from "./motion";
import { createDots, DOT_SIZE } from "./paint/dots";
import type { Sight } from "./paint/sight";
import { createTerrain } from "./paint/terrain";
import { LAYERS, tonesOf, type Rgb, type Tones } from "./paint/tones";
import type { Look } from "./stage";

const KIND = { library: 0, cited: 1, candidate: 2 } as const;
/** 四周留给投影的空，像素 */
const EDGE = 9;

export interface Small {
    draw(canvas: HTMLCanvasElement, view: View): void;
    dispose(): void;
}
interface View {
    papers: readonly Paper[];
    /** 先把这些论文画成灰色的底 */
    backdrop?: readonly Paper[];
    /** 已经放下几层纸，可以是小数；缺省为全部 */
    laid?: number;
}

/** 画不出 WebGL 时没有小图 */
export function createSmall(
    { papers, isles }: Chart,
    layout: Layout,
    look: Look,
): Small | undefined {
    const source = document.createElement("canvas");
    const gl = source.getContext("webgl2", {
        antialias: false,
        depth: false,
        stencil: false,
    });
    if (!gl) return undefined;
    gl.drawingBufferColorSpace = "display-p3";
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const terrain = createTerrain(gl);
    const dots = createDots(gl);
    const field = createField();
    const points: Points = {
        count: papers.length,
        x: layout.x,
        y: layout.y,
        mass: new Float32Array(papers.length),
        island: Uint8Array.from(papers, (paper) => paper.isle),
    };
    const tones = isles.map(({ hue }) =>
        tonesOf(hue, look.dark ? "dark" : "light"),
    );
    const grey = (share: number) =>
        look.paper.map((v, i) => mix(v, look.ink[i], share)) as unknown as Rgb;
    const plain: Tones = {
        layers: Array.from({ length: LAYERS }, (_, k) =>
            grey(0.05 + k * 0.022),
        ),
        dot: grey(0.4),
    };
    dots.tint(
        tones.map((tone) => tone.dot),
        look.paper,
        look.ring,
    );
    const relief = { sea: 0, dim: 0, lift: new Float32Array(isles.length) };
    /** 画布上现在是哪些论文的地形；没换就不必重算 */
    let raised: readonly Paper[] | undefined;
    let layers: number[] = [];
    const land = (
        sight: Sight,
        on: readonly Paper[],
        ink: Tones[],
        laid: number,
    ) => {
        if (raised !== on) {
            raised = on;
            points.mass.fill(0);
            for (const { index } of on) points.mass[index] = 1;
            raise(field, points, isles.length, layout.reach);
            terrain.load(field);
            layers = on.map(({ index }) =>
                Math.max(0, layerAt(field, layout.x[index], layout.y[index])),
            );
        }
        terrain.tint(ink, look.dark);
        terrain.draw(sight, { ...relief, laid });
    };
    const [left, top, right, bottom] = layout.box;

    return {
        draw(canvas, { papers: on, backdrop, laid = LAYERS + 1 }) {
            const dpr = Math.min(3, window.devicePixelRatio || 1);
            const width = Math.round(canvas.clientWidth * dpr);
            const height = Math.round(canvas.clientHeight * dpr);
            if (!width || !height) return;
            for (const it of [source, canvas])
                if (it.width !== width || it.height !== height) {
                    it.width = width;
                    it.height = height;
                }
            const sight: Sight = {
                size: [width, height],
                dpr,
                camera: [(left + right) / 2, (top + bottom) / 2],
                eye: [width / 2, height / 2],
                scale: Math.min(
                    (width - EDGE * 2 * dpr) / (right - left),
                    (height - EDGE * 2 * dpr) / (bottom - top),
                ),
                slant: [0, 0],
            };
            gl.viewport(0, 0, width, height);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            if (backdrop)
                land(
                    sight,
                    backdrop,
                    isles.map(() => plain),
                    LAYERS,
                );
            land(sight, on, tones, laid);
            const data = new Float32Array(on.length * DOT_SIZE);
            on.forEach(({ index, kind, isle }, n) =>
                data.set(
                    [
                        layout.x[index],
                        layout.y[index],
                        0,
                        kind === "library" ? 3.6 : 2.2,
                        KIND[kind],
                        isle,
                        // 踩着的那层纸落定后点才出现
                        clamp((laid - layers[n] - 0.7) * 3, 0, 1),
                        0,
                    ],
                    n * DOT_SIZE,
                ),
            );
            dots.draw(sight, data, on.length);
            const flat = canvas.getContext("2d", { colorSpace: "display-p3" });
            flat?.clearRect(0, 0, width, height);
            flat?.drawImage(source, 0, 0);
        },
        dispose: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
    };
}
