// 舞台：一张 WebGL 画布，画岛屿、关系线和论文点。
// 外面只说「该是什么样」，过渡都在这里逐帧完成；没有东西在动时不出帧。

import { calmMotion } from "../../motion/spring";
import { createCamera, type Camera, type Viewport } from "./camera";
import { createCells, type Cells, type Rect } from "./cells";
import type { Chart, Kind, Paper } from "./chart";
import { bendOf, type Point } from "./curve";
import { createField, islandAt, layerAt, raise, type Points } from "./field";
import type { Layout } from "./lenses";
import { CLOSEST, dotScale } from "./levels";
import { advance, approach, clamp, glide, mix, still } from "./motion";
import { createLines, LINE_SIZE, STYLES } from "./paint/lines";
import { createDots, DOT_SIZE } from "./paint/dots";
import type { Sight } from "./paint/sight";
import { createTerrain } from "./paint/terrain";
import { LAYERS, tonesOf, type Rgb } from "./paint/tones";
import type { Veiled } from "./veil";

export interface Look {
    dark: boolean;
    /** 点外圈的纸边 */
    paper: Rgb;
    /** 关系线 */
    ink: Rgb;
    /** 选中环 */
    ring: Rgb;
}

export interface Line {
    id: string;
    /** 连着两篇论文的弧线，或依次经过这些地方的航线 */
    way: { from: Paper; to: Paper } | { path: readonly Point[] };
    style: keyof typeof STYLES;
    width: number;
    alpha: number;
    /** 有方向的关系从起点到终点由粗变细 */
    taper: boolean;
    /** 放大到这个比例才画；缺省总是画 */
    from?: number;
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
    lines: Line[];
}

/** 指针停在什么上：论文恢复不透明并套一圈细环，岛抬起一点，航线变深 */
export interface Pointed {
    paper?: Paper;
    isles?: readonly number[];
    line?: string;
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
    /** 换镜头：点从现在的位置出发，镜头同时退回全图。pace 是走得比平常快几倍 */
    arrange(layout: Layout, calm: boolean, pace?: number): void;
    show(scene: Scene, calm: boolean): void;
    /** 第一次露面：从海岸到山顶，一层一层把纸放下 */
    unfold(): void;
    point(at: Pointed): void;
    /** 哪些论文在哪段比例里被岛名压着，压着时不画 */
    veil(names: readonly Veiled[]): void;
    /** 这些字压着线，线到那里断开；画布上的位置，CSS 像素 */
    part(texts: readonly Rect[]): void;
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
/** 推着走时，每高一层纸慢这么多秒，最多错开 FRAY 像素，看得出是一叠纸 */
const LAG = 0.0024;
const FRAY = 2.6;
/** 第一次露面时每秒放下几层纸 */
const LAYING = 6.5;
/** 指针停在岛上时抬起多少，选中是 1 */
const NUDGE = 0.6;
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
    const shade = new Float32Array(count);
    const shadeGoal = new Float32Array(count);
    let veiled: readonly Veiled[] = [];
    let texts: readonly Rect[] = [];
    const layer = new Float32Array(count);
    const layerGoal = new Float32Array(count);
    const lift = new Float32Array(isles.length);
    const liftGoal = new Float32Array(isles.length);
    const sea = still(0);
    const dim = still(0);
    /** 已经放下几层纸 */
    let laid: number = LAYERS;
    const live = new Map<string, { line: Line; grow: number; alpha: number }>();
    const order = [...papers].sort(
        (a, b) =>
            ORDER[a.kind] - ORDER[b.kind] ||
            a.cited - b.cited ||
            a.index - b.index,
    );
    const dotData = new Float32Array(count * DOT_SIZE);
    let lineData = new Float32Array(LINE_SIZE * 64);
    let layout: Layout | undefined;
    let cells: Cells<Paper> = createCells(1);
    let scene: Scene = {
        present: new Float32Array(count).fill(1),
        alpha: new Float32Array(count).fill(1),
        ring: new Float32Array(count),
        lifted: [],
        dim: 0,
        lines: [],
    };
    const alphaGoal = new Float32Array(count).fill(1);
    const ringGoal = new Float32Array(count);
    let pointed: Pointed = {};
    let look: Look | undefined;
    let viewport: Viewport = { width: 1, height: 1, inset: [0, 0, 0, 0] };
    let spent = Infinity;
    let hurry = 1;
    let stale = true;
    let peak = 1;
    let request = 0;
    let last = 0;
    /** 每高一层纸错开多少，像素 */
    const slant: [number, number] = [0, 0];
    /** 上一帧画面中央是世界的哪里，在画布的哪里 */
    let middle: { at: Point; on: Point } | undefined;

    // 画笔随上下文重建：系统回收显存后画布会丢失，恢复时重新来过
    let brushes = open();
    function open() {
        gl!.drawingBufferColorSpace = "display-p3";
        gl!.enable(gl!.BLEND);
        gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_ALPHA);
        return {
            terrain: createTerrain(gl!),
            lines: createLines(gl!),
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

    const radius = (paper: Paper): number =>
        paper.r * dotScale((layout?.near ?? 0.1) * camera.scale());
    const project = (x: number, y: number, z = 0): [number, number] => {
        const [ex, ey] = camera.eye();
        const scale = camera.scale();
        return [
            ex + (x - camera.view.x) * scale + slant[0] * z,
            ey + (y - camera.view.y) * scale + slant[1] * z,
        ];
    };
    /** 照画面中央的东西走得多快把各层纸错开；停下以后对齐，与排好的位置分毫不差 */
    const sway = (dt: number): boolean => {
        const eye = camera.eye();
        const to = middle ? project(...middle.at) : eye;
        const from = middle?.on ?? eye;
        middle = { at: [camera.view.x, camera.view.y], on: eye };
        const step = [to[0] - from[0], to[1] - from[1]];
        // 一步跨出这么远是换了一张图，不是推着走
        const jumped = Math.hypot(...step) > 240 || calmMotion();
        const rate = 1 - Math.exp(-dt / 0.07);
        for (const axis of [0, 1]) {
            const goal = jumped
                ? 0
                : FRAY * Math.tanh((-LAG * step[axis]) / dt / FRAY);
            slant[axis] += (goal - slant[axis]) * rate;
            if (!goal && Math.abs(slant[axis]) < 0.02) slant[axis] = 0;
        }
        return slant.some(Boolean);
    };

    /** 点沿途的位置；各岛先后出发 */
    const travel = (dt: number): boolean => {
        if (!layout || spent > TRAVEL + STAGGER) return false;
        spent += dt * hurry;
        const lag = isles.length > 1 ? STAGGER / (isles.length - 1) : 0;
        for (const { index, isle } of papers) {
            const t = glide(clamp((spent - isle * lag) / TRAVEL, 0, 1));
            points.x[index] = mix(start.x[index], layout.x[index], t);
            points.y[index] = mix(start.y[index], layout.y[index], t);
        }
        return true;
    };
    /** 位置、所在层、与点之间留的空 */
    const endOf = (paper: Paper): [number, number, number, number] => [
        points.x[paper.index],
        points.y[paper.index],
        layer[paper.index],
        radius(paper) + 3,
    ];
    /** 一条线拆成画笔认识的小段，追加到 lineData；返回一共写了几段 */
    const writeLine = (
        { way, style, width, taper }: Line,
        grow: number,
        alpha: number,
        n: number,
    ): number => {
        const pieces = "path" in way ? way.path.length - 1 : 1;
        if (lineData.length < (n + pieces) * LINE_SIZE) {
            const wider = new Float32Array((n + pieces) * LINE_SIZE * 2);
            wider.set(lineData);
            lineData = wider;
        }
        const pen = [width, STYLES[style], alpha];
        if ("from" in way) {
            const from = endOf(way.from);
            const to = endOf(way.to);
            const bend = bendOf(to[0] - from[0], to[1] - from[1]);
            lineData.set(
                [...from, ...to, bend, ...pen, grow, taper ? 0.35 : 1, 0, 0],
                n * LINE_SIZE,
            );
            return n + 1;
        }
        let gone = 0;
        const { path } = way;
        const spans = path
            .slice(1)
            .map(([x, y], i) => Math.hypot(x - path[i][0], y - path[i][1]));
        const reach = spans.reduce((a, b) => a + b, 0) * grow;
        spans.forEach((span, i) => {
            const share = clamp((reach - gone) / span, 0, 1);
            if (share)
                lineData.set(
                    [
                        ...path[i],
                        0,
                        0,
                        ...path[i + 1],
                        0,
                        0,
                        0,
                        ...pen,
                        share,
                        1,
                        gone,
                        0,
                    ],
                    n++ * LINE_SIZE,
                );
            gone += span;
        });
        return n;
    };
    const drawLines = (sight: Sight, dt: number): boolean => {
        let moving = false;
        let n = 0;
        for (const [key, item] of live) {
            const shown =
                scene.lines.includes(item.line) &&
                camera.scale() >= (item.line.from ?? 0);
            const goal = !shown
                ? 0
                : pointed.line === key
                  ? 0.9
                  : item.line.alpha;
            const step = 1 - Math.exp(-dt / (goal ? 0.09 : 0.05));
            if (Math.abs(goal - item.alpha) > 0.004) {
                item.alpha += (goal - item.alpha) * step;
                moving = true;
            } else item.alpha = goal;
            if (item.grow < 1 && shown) {
                item.grow = Math.min(1, item.grow + dt / 0.34);
                moving = true;
            }
            if (!item.alpha) {
                if (!scene.lines.includes(item.line)) live.delete(key);
                continue;
            }
            n = writeLine(item.line, glide(item.grow), item.alpha, n);
        }
        if (look) brushes.lines.draw(sight, look.ink, lineData, n, texts);
        return moving;
    };
    const drawDots = (sight: Sight) => {
        let n = 0;
        // 先画退后的，再画平常的，选中与悬停的最后
        for (const pass of [0, 1, 2])
            for (const paper of order) {
                const { index: i, kind, isle } = paper;
                const rank = ring[i] > 0.01 ? 2 : alpha[i] < 0.9 ? 0 : 1;
                const shown =
                    alpha[i] *
                    Math.min(1, points.mass[i] * 1.6) *
                    // 岛名底下的不画，选中或指着它时照画
                    (1 - shade[i] * (1 - ring[i])) *
                    // 自己踩着的那层纸落定后才出现
                    clamp((laid - layer[i] - 0.7) * 3, 0, 1);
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
        // 从后台回来时，接连几帧可能是同一个时刻；算速度要除以它，不能是零
        const dt = last ? clamp((now - last) / 1000, 1e-3, 0.05) : 1 / 60;
        last = now;
        let moving = camera.tick(dt);
        moving = sway(dt) || moving;
        const walked = travel(dt);
        const grown = approach(points.mass, scene.present, dt, 0.13);
        if (walked || grown || stale) {
            const t = glide(clamp(spent / (TRAVEL + STAGGER), 0, 1));
            const reach = mix(start.reach, layout?.reach ?? 0.3, t);
            raise(field, points, isles.length, reach);
            peak = field.height.reduce((a, b) => Math.max(a, b), 0);
            brushes.terrain.load(field);
            // 按引用排列时没有陆地，点都在同一层
            const land = layout?.lens !== "citation";
            for (let i = 0; i < count; i++)
                layerGoal[i] = land
                    ? Math.max(0, layerAt(field, points.x[i], points.y[i]))
                    : 0;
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
        if (laid < LAYERS) {
            laid = Math.min(LAYERS, laid + dt * LAYING);
            moving = true;
        }
        const scale = camera.scale();
        shadeGoal.fill(0);
        for (const { paper, from, to } of veiled)
            if (from <= scale && to > scale) shadeGoal[paper] = 1;
        moving = approach(shade, shadeGoal, dt, 0.08) || moving;

        const dpr = canvas.width / viewport.width;
        const [ex, ey] = camera.eye();
        const sight: Sight = {
            size: [canvas.width, canvas.height],
            dpr,
            camera: [camera.view.x, camera.view.y],
            eye: [ex * dpr, ey * dpr],
            scale: camera.scale() * dpr,
            slant: [slant[0] * dpr, slant[1] * dpr],
        };
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (sea.value < peak)
            brushes.terrain.draw(sight, {
                sea: sea.value,
                dim: dim.value,
                lift,
                laid,
            });
        moving = drawLines(sight, dt) || moving;
        drawDots(sight);
        if (moving) wake();
        else last = 0;
        onFrame(moving);
    };
    const wake = () => {
        if (!request) request = requestAnimationFrame(frame);
    };
    const aim = () => {
        const { paper, isles = [] } = pointed;
        alphaGoal.set(scene.alpha);
        ringGoal.set(scene.ring);
        liftGoal.fill(0);
        for (const isle of isles) liftGoal[isle] = NUDGE;
        for (const isle of scene.lifted) liftGoal[isle] = 1;
        if (!paper) return;
        alphaGoal[paper.index] = 1;
        ringGoal[paper.index] = Math.max(ringGoal[paper.index], 0.55);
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
                if (home) camera.fly(camera.home(), calm || resized);
            }
            wake();
        },
        arrange(next, calm, pace = 1) {
            start.x = points.x.slice();
            start.y = points.y.slice();
            start.reach = layout?.reach ?? next.reach;
            hurry = pace;
            spent = layout && !calm ? 0 : Infinity;
            if (spent) {
                points.x.set(next.x);
                points.y.set(next.y);
            }
            const first = !layout;
            layout = next;
            camera.fit(viewport, next.box, CLOSEST / next.near);
            camera.fly(camera.home(), first || calm);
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
            dim.target = next.dim;
            for (const line of next.lines) {
                const old = live.get(line.id);
                live.set(line.id, {
                    line,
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
        unfold() {
            laid = 0;
            wake();
        },
        point(at) {
            pointed = at;
            aim();
            wake();
        },
        veil(names) {
            if (names === veiled) return;
            veiled = names;
            wake();
        },
        part(next) {
            const same =
                next.length === texts.length &&
                next.every(
                    ({ x, y, w, h }, i) =>
                        x === texts[i].x &&
                        y === texts[i].y &&
                        w === texts[i].w &&
                        h === texts[i].h,
                );
            if (same) return;
            texts = next;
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
            // 点有大小，走动时还会错开一点，多找一圈
            const reach = (within + 24) / camera.scale();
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
        travelling: () => spent <= TRAVEL + STAGGER || laid < LAYERS / 2,
        wake,
        dispose() {
            cancelAnimationFrame(request);
            canvas.removeEventListener("webglcontextlost", lost);
            canvas.removeEventListener("webglcontextrestored", restored);
            gl.getExtension("WEBGL_lose_context")?.loseContext();
        },
    };
}
