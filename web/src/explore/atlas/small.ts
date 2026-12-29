// 小图：同一套画笔离屏画几张静止的地图。全部论文是灰色的底，
// 要看的那些从底上隆起、上色。

import type { Chart, Paper } from "./chart";
import { createField, raise, type Points } from "./field";
import type { Layout } from "./lenses";
import { mix } from "./motion";
import { createDots, DOT_SIZE } from "./paint/dots";
import type { Sight } from "./paint/sight";
import { createTerrain, ISLES } from "./paint/terrain";
import { LAYERS, tonesOf, type Rgb, type Tones } from "./paint/tones";
import type { Look } from "./stage";

const KIND = { library: 0, cited: 1, candidate: 2 } as const;

export function drawSmall(
    { papers, isles }: Chart,
    layout: Layout,
    look: Look,
    views: readonly { canvas: HTMLCanvasElement; papers: readonly Paper[] }[],
): void {
    const source = document.createElement("canvas");
    const gl = source.getContext("webgl2", {
        antialias: false,
        depth: false,
        stencil: false,
    });
    if (!gl) return;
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
    const relief = { sea: 0, dim: 0, lift: new Float32Array(ISLES) };
    const land = (sight: Sight, on: readonly Paper[], ink: Tones[]) => {
        points.mass.fill(0);
        for (const { index } of on) points.mass[index] = 1;
        raise(field, points, Math.min(isles.length, ISLES), layout.reach);
        terrain.tint(ink, look.dark);
        terrain.load(field);
        terrain.draw(sight, relief);
    };

    const [left, top, right, bottom] = layout.box;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    for (const { canvas, papers: on } of views) {
        const width = Math.round(canvas.clientWidth * dpr);
        const height = Math.round(canvas.clientHeight * dpr);
        if (!width || !height) continue;
        source.width = canvas.width = width;
        source.height = canvas.height = height;
        const sight: Sight = {
            size: [width, height],
            dpr,
            camera: [(left + right) / 2, (top + bottom) / 2],
            eye: [width / 2, height / 2],
            scale: Math.min(width / (right - left), height / (bottom - top)),
            depth: 0,
        };
        gl.viewport(0, 0, width, height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        land(
            sight,
            papers,
            isles.map(() => plain),
        );
        land(sight, on, tones);
        const data = new Float32Array(on.length * DOT_SIZE);
        on.forEach((paper, n) =>
            data.set(
                [
                    layout.x[paper.index],
                    layout.y[paper.index],
                    0,
                    3,
                    KIND[paper.kind],
                    paper.isle,
                    1,
                    0,
                ],
                n * DOT_SIZE,
            ),
        );
        dots.draw(sight, data, on.length);
        canvas
            .getContext("2d", { colorSpace: "display-p3" })
            ?.drawImage(source, 0, 0);
    }
    gl.getExtension("WEBGL_lose_context")?.loseContext();
}
