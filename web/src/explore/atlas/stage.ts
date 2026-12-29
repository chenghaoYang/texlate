// 舞台：一张 WebGL 画布，画岛屿、关系线和论文点。
// 外面只说「该是什么样」，过渡都在这里逐帧完成；没有东西在动时不出帧。

import { createCamera, type Camera, type Viewport } from "./camera";
import { createCells, type Cells } from "./cells";
import type { Chart, Kind, Paper } from "./chart";
import { createField, islandAt, layerAt, raise, type Points } from "./field";
import type { Layout } from "./lenses";
import { CLOSEST } from "./levels";
import { advance, approach, clamp, glide, mix, still } from "./motion";
import { ARC_SIZE, createArcs } from "./paint/arcs";
import { createDots, DOT_SIZE } from "./paint/dots";
import type { Sight } from "./paint/sight";
import { createTerrain, ISLES } from "./paint/terrain";
import { tonesOf, type Rgb } from "./paint/tones";

export interface Look {
    dark: boolean;
    /** 点外圈的纸边 */
    paper: Rgb;
    /** 关系线 */
    ink: Rgb;
    /** 选中环 */
    ring: Rgb;
}

/** 弧线的一端：论文点，或世界里的一处 */
export type End = Paper | readonly [number, number];

export interface Arc {
    id: string;
    from: End;
    to: End;
    /** 弯度，占两端距离的比例；缺省一律向上拱 */
    bend?: number;
    style: "solid" | "dashed" | "dotted";
    width: number;
    alpha: number;
    /** 有方向的关系从起点到终点由粗变细 */
    taper: boolean;
}

export interface Scene {
    /** 1 为在场，0 为不在场；不在场的论文不占陆地 */
    present: Float32Array;
    /** 点的不透明度，退到背景的论文小于 1 */
    alpha: Float32Array;
    /** 选中环，0 到 1 */
    ring: Float32Array;
    /** 抬起来的岛 */
    lifted: readonly number[];
    /** 有焦点时其余的岛退后多少 */
    dim: number;
    arcs: Arc[];
}

export interface Spot {
    x: number;
    y: number;
    r: number;
}

export interface Stage {
    readonly camera: Camera;
    dress(look: Look): void;
    /** 画布或浮层尺寸变化；原来在看全貌的话，变化后仍是全貌 */
    resize(viewport: Viewport, calm: boolean): void;
    /** 换镜头：点从现在的位置出发，镜头同时退回全图 */
    arrange(layout: Layout, calm: boolean): void;
    show(scene: Scene, calm: boolean): void;
    /** 指针悬停的论文：恢复不透明，套一圈细环 */
    point(paper: Paper | undefined): void;
    /** 世界坐标在画布上的位置，CSS 像素 */
    project(x: number, y: number, layer?: number): [number, number];
    spot(paper: Paper): Spot;
    /** 指针附近最近的在场论文 */
    nearest(px: number, py: number, within: number): Paper | undefined;
    isleAt(px: number, py: number): number;
    /** 点还在换位置的途中 */
    travelling(): boolean;
    /** 安排下一帧 */
    wake(): void;
    dispose(): void;
}

/** 换镜头：单篇移动的时长，以及各岛先后出发的错开，秒 */
const TRAVEL = 0.82;
const STAGGER = 0.16;
/** 每高一层纸，平移时多走的比例 */
const DEPTH = 0.007;
const STYLES = { solid: 0, dashed: 1, dotted: 2 } as const;
/** 弧线拱起的高度，占两端距离的比例；一律向上拱 */
export const bendOf = (from: number, to: number): number =>
    to > from ? 0.16 : -0.16;
/** 后画的压在上面：库内论文最后画 */
const ORDER: Record<Kind, number> = { candidate: 0, cited: 1, library: 2 };

export function createStage(
    canvas: HTMLCanvasElement,
    chart: Chart,
    /** 每画完一帧调用一次；moving 为假表示停稳了 */
    onFrame: (moving: boolean) => void,
): Stage | undefined {
    const gl = canvas.getContext("webgl2", {
        antialias: false,
        depth: false,
        stencil: false,
    });
    if (!gl) return undefined;

    const { papers, isles } = chart;
    const count = papers.length;
    const camera = createCamera();
    const field = createField();
    const points: Points = {
        count,
        x: new Float32Array(count),
        y: new Float32Array(count),
        mass: new Float32Array(count),
        island: Uint8Array.from(papers, (paper) => paper.isle),
    };
    const start = { x: points.x, y: points.y, reach: 0.3 };
    const alpha = new Float32Array(count);
    const ring = new Float32Array(count);
    const layer = new Float32Array(count);
    const layerGoal = new Float32Array(count);
    const lift = new Float32Array(ISLES);
    const liftGoal = new Float32Array(ISLES);
    const sea = still(0);
    const dim = still(0);
    const live = new Map<string, { arc: Arc; grow: number; alpha: number }>();
    const order = [...papers].sort(
        (a, b) =>
            ORDER[a.kind] - ORDER[b.kind] ||
            a.cited - b.cited ||
            a.index - b.index,
    );
    const dotData = new Float32Array(count * DOT_SIZE);
    let arcData = new Float32Array(ARC_SIZE * 32);
    let layout: Layout | undefined;
    let cells: Cells<Paper> = createCells(1);
    let scene: Scene = {
        present: new Float32Array(count).fill(1),
        alpha: new Float32Array(count).fill(1),
        ring: new Float32Array(count),
        lifted: [],
        dim: 0,
        arcs: [],
    };
    const alphaGoal = new Float32Array(count).fill(1);
    const ringGoal = new Float32Array(count);
    let pointed: Paper | undefined;
    let look: Look | undefined;
    let viewport: Viewport = { width: 1, height: 1, inset: [0, 0, 0, 0] };
    let spent = Infinity;
    let stale = true;
    let peak = 1;
    let request = 0;
    let last = 0;

    // 画笔随上下文重建：系统回收显存后画布会丢失，恢复时重新来过
    let brushes = open();
    function open() {
        gl!.drawingBufferColorSpace = "display-p3";
        gl!.enable(gl!.BLEND);
        gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_ALPHA);
        return {
            terrain: createTerrain(gl!),
            arcs: createArcs(gl!),
            dots: createDots(gl!),
        };
    }
    const paint = () => {
        if (!look) return;
        const tones = isles.map((isle) =>
            tonesOf(isle.hue, look!.dark ? "dark" : "light"),
        );
        brushes.terrain.tint(tones, look.dark);
        brushes.dots.tint(
            tones.map((tone) => tone.dot),
            look.paper,
            look.ring,
        );
    };
    const lost = (e: Event) => e.preventDefault();
    const restored = () => {
        brushes = open();
        paint();
        stale = true;
        wake();
    };
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);

    const depth = () => DEPTH;
    /** 挤在一起时整体缩小，相邻的点不会糊成一片 */
    const radius = (paper: Paper): number =>
        paper.r *
        clamp((layout?.near ?? 0.1) * camera.scale() * 0.055, 0.42, 1);
    const project = (x: number, y: number, z = 0): [number, number] => {
        const [ex, ey] = camera.eye();
        const scale = camera.scale() * (1 + depth() * z);
        return [
            ex + (x - camera.view.x) * scale,
            ey + (y - camera.view.y) * scale,
        ];
    };

    /** 点沿途的位置；各岛先后出发 */
    const travel = (dt: number): boolean => {
        if (!layout || spent > TRAVEL + STAGGER) return false;
        spent += dt;
        const lag = isles.length > 1 ? STAGGER / (isles.length - 1) : 0;
        for (const { index, isle } of papers) {
            const t = glide(clamp((spent - isle * lag) / TRAVEL, 0, 1));
            points.x[index] = mix(start.x[index], layout.x[index], t);
            points.y[index] = mix(start.y[index], layout.y[index], t);
        }
        return true;
    };
    /** 位置、所在层、与点之间留的空 */
    const endOf = (end: End): [number, number, number, number] =>
        "index" in end
            ? [
                  points.x[end.index],
                  points.y[end.index],
                  layer[end.index],
                  radius(end) + 3,
              ]
            : [end[0], end[1], 0, 0];
    const drawArcs = (sight: Sight, dt: number): boolean => {
        let moving = false;
        let n = 0;
        if (arcData.length < live.size * ARC_SIZE)
            arcData = new Float32Array(live.size * ARC_SIZE * 2);
        for (const [key, item] of live) {
            const goal = scene.arcs.includes(item.arc) ? item.arc.alpha : 0;
            const step = 1 - Math.exp(-dt / (goal ? 0.09 : 0.05));
            if (Math.abs(goal - item.alpha) > 0.004) {
                item.alpha += (goal - item.alpha) * step;
                moving = true;
            } else item.alpha = goal;
            if (item.grow < 1) {
                item.grow = Math.min(1, item.grow + dt / 0.34);
                moving = true;
            }
            if (!goal && item.alpha === 0) {
                live.delete(key);
                continue;
            }
            const { style, width, taper, bend } = item.arc;
            const from = endOf(item.arc.from);
            const to = endOf(item.arc.to);
            arcData.set(
                [
                    ...from,
                    ...to,
                    bend ?? bendOf(from[0], to[0]),
                    width,
                    STYLES[style],
                    item.alpha,
                    glide(item.grow),
                    taper ? 0.35 : 1,
                    0,
                    0,
                ],
                n * ARC_SIZE,
            );
            n++;
        }
        if (look) brushes.arcs.draw(sight, look.ink, arcData, n);
        return moving;
    };
    const drawDots = (sight: Sight) => {
        let n = 0;
        // 先画退后的，再画平常的，选中与悬停的最后
        for (const pass of [0, 1, 2])
            for (const paper of order) {
                const { index: i, kind, isle } = paper;
                const rank = ring[i] > 0.01 ? 2 : alpha[i] < 0.9 ? 0 : 1;
                const shown = alpha[i] * Math.min(1, points.mass[i] * 1.6);
                if (rank !== pass || shown < 0.004) continue;
                dotData.set(
                    [
                        points.x[i],
                        points.y[i],
                        layer[i],
                        radius(paper) *
                            mix(0.5, 1, Math.min(1, points.mass[i])),
                        2 - ORDER[kind],
                        isle,
                        shown,
                        ring[i],
                    ],
                    n * DOT_SIZE,
                );
                n++;
            }
        brushes.dots.draw(sight, dotData, n);
    };

    const frame = (now: number) => {
        request = 0;
        const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
        last = now;
        let moving = camera.tick(dt);
        const walked = travel(dt);
        const grown = approach(points.mass, scene.present, dt, 0.13);
        if (walked || grown || stale) {
            const t = glide(clamp(spent / (TRAVEL + STAGGER), 0, 1));
            const reach = mix(start.reach, layout?.reach ?? 0.3, t);
            raise(field, points, Math.min(isles.length, ISLES), reach);
            peak = field.height.reduce((a, b) => Math.max(a, b), 0);
            brushes.terrain.load(field);
            for (let i = 0; i < count; i++)
                layerGoal[i] = Math.max(
                    0,
                    layerAt(field, points.x[i], points.y[i]),
                );
            stale = false;
            moving = true;
        }
        sea.target = layout?.lens === "citation" ? peak + 1 : 0;
        moving = advance(sea, dt, 0.7, 0, 0.01) || moving;
        moving = advance(dim, dt, 0.28, 0, 0.004) || moving;
        moving = approach(alpha, alphaGoal, dt, 0.06) || moving;
        moving = approach(ring, ringGoal, dt, 0.045) || moving;
        moving = approach(layer, layerGoal, dt, 0.09) || moving;
        moving = approach(lift, liftGoal, dt, 0.08) || moving;

        const dpr = canvas.width / viewport.width;
        const [ex, ey] = camera.eye();
        const sight: Sight = {
            size: [canvas.width, canvas.height],
            dpr,
            camera: [camera.view.x, camera.view.y],
            eye: [ex * dpr, ey * dpr],
            scale: camera.scale() * dpr,
            depth: depth(),
        };
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (sea.value < peak)
            brushes.terrain.draw(sight, {
                sea: sea.value,
                dim: dim.value,
                lift,
            });
        moving = drawArcs(sight, dt) || moving;
        drawDots(sight);
        if (moving) wake();
        else last = 0;
        onFrame(moving);
    };
    const wake = () => {
        if (!request) request = requestAnimationFrame(frame);
    };
    const aim = () => {
        alphaGoal.set(scene.alpha);
        ringGoal.set(scene.ring);
        if (!pointed) return;
        alphaGoal[pointed.index] = 1;
        ringGoal[pointed.index] = Math.max(ringGoal[pointed.index], 0.55);
    };

    return {
        camera,
        dress(next) {
            look = next;
            paint();
            wake();
        },
        resize(next, calm) {
            const dpr = Math.min(3, window.devicePixelRatio || 1);
            const width = Math.round(next.width * dpr);
            const height = Math.round(next.height * dpr);
            const resized = canvas.width !== width || canvas.height !== height;
            // 改画布尺寸会清空画面，没变就不要碰
            if (resized) {
                canvas.width = width;
                canvas.height = height;
            }
            const home = camera.atHome();
            viewport = next;
            if (layout) {
                camera.fit(next, layout.box, CLOSEST / layout.near);
                if (home)
                    camera.fly(camera.framing(layout.box), calm || resized);
            }
            wake();
        },
        arrange(next, calm) {
            start.x = points.x.slice();
            start.y = points.y.slice();
            start.reach = layout?.reach ?? next.reach;
            spent = layout && !calm ? 0 : Infinity;
            if (spent) {
                points.x.set(next.x);
                points.y.set(next.y);
            }
            const first = !layout;
            layout = next;
            camera.fit(viewport, next.box, CLOSEST / next.near);
            camera.fly(camera.framing(next.box), first || calm);
            cells = createCells(0.1);
            for (const paper of papers)
                cells.add(paper, {
                    x: next.x[paper.index],
                    y: next.y[paper.index],
                    w: 0,
                    h: 0,
                });
            stale = true;
            wake();
        },
        show(next, calm) {
            scene = next;
            liftGoal.fill(0);
            for (const isle of next.lifted) liftGoal[isle] = 1;
            dim.target = next.dim;
            for (const arc of next.arcs) {
                const old = live.get(arc.id);
                live.set(arc.id, {
                    arc,
                    grow: old?.grow ?? (calm ? 1 : 0),
                    alpha: old?.alpha ?? 0,
                });
            }
            aim();
            if (calm) {
                points.mass.set(next.present);
                alpha.set(alphaGoal);
                ring.set(ringGoal);
                stale = true;
            }
            wake();
        },
        point(paper) {
            pointed = paper;
            aim();
            wake();
        },
        project,
        spot(paper) {
            const [x, y] = project(
                points.x[paper.index],
                points.y[paper.index],
                layer[paper.index],
            );
            return { x, y, r: radius(paper) };
        },
        nearest(px, py, within) {
            const [x, y] = camera.toWorld(px, py);
            // 上层纸的点有透视偏移，多找一圈
            const reach = (within + 40) / camera.scale();
            let best: Paper | undefined;
            let least = within;
            cells.visit(
                { x: x - reach, y: y - reach, w: reach * 2, h: reach * 2 },
                (paper) => {
                    if (scene.present[paper.index] < 0.5) return;
                    const at = this.spot(paper);
                    const gap = Math.hypot(at.x - px, at.y - py) - at.r * 0.5;
                    if (gap >= least) return;
                    least = gap;
                    best = paper;
                },
            );
            return best;
        },
        isleAt(px, py) {
            if (layout?.lens === "citation") return -1;
            return islandAt(field, ...camera.toWorld(px, py));
        },
        travelling: () => spent <= TRAVEL + STAGGER,
        wake,
        dispose() {
            cancelAnimationFrame(request);
            canvas.removeEventListener("webglcontextlost", lost);
            canvas.removeEventListener("webglcontextrestored", restored);
            gl.getExtension("WEBGL_lose_context")?.loseContext();
        },
    };
}
