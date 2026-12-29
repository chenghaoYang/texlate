// 镜头：看向世界的哪一点、放大多少。平移缩放越界时有阻力，松手弹回；
// 飞行沿最顺的缩放平移路径走。所有动作随时可以被手势接住。

import type { Box } from "./lenses";
import { clamp, glide } from "./motion";

export interface View {
    x: number;
    y: number;
    /** 1 为整张地图刚好放下 */
    k: number;
}

export interface Viewport {
    width: number;
    height: number;
    /** 被浮层挡住的边距：上、右、下、左 */
    inset: readonly [number, number, number, number];
}

export interface Camera {
    readonly view: View;
    /** 每单位世界坐标的像素数 */
    scale(): number;
    /** 镜头对准的点落在画布上的位置：没被浮层挡住的部分的中心 */
    eye(): [number, number];
    /** 画布上一点对应世界的哪里；那里的东西比海面近多少倍由 near 说，见 Stage.nearAt */
    toWorld(px: number, py: number, near?: number): [number, number];
    /** 正好放下全图时的比例 */
    base(): number;
    /** 全图时看得见的范围，世界坐标；放大后也只能在这里面走 */
    frame(): Box;
    /** 正飞往哪里；没有在飞时就是现在的视角 */
    goal(): View;
    /** 飞到以后看得见的范围 */
    seen(): Box;
    /** 画布尺寸、浮层或内容变化。画面上的东西先留在原处，正在飞的接着飞；closest 是最大比例 */
    fit(viewport: Viewport, box: Box, closest: number): void;
    /** 停在全貌，或正在回全貌的路上 */
    atHome(): boolean;
    /** 按像素平移；手指往哪边，画面就往哪边 */
    pan(dx: number, dy: number): void;
    /** 以画布上一点为中心缩放，那里的东西留在原处；near 同上 */
    zoom(factor: number, px: number, py: number, near?: number): void;
    /** 手指离开：带着速度（像素每秒）滑行，越界则弹回 */
    release(vx?: number, vy?: number): void;
    /** 飞过去；calm 时直接到位 */
    fly(to: View, calm: boolean): void;
    /** 刚好容下一块区域的视角 */
    framing(area: Box, most?: number): View;
    /**
     * 让一块区域进入视野，左右与上下各留 air 像素：已经看得见就不动；移一移就够的
     * 不缩放；移也不够才缩小。k 是最多放大到多少倍，缺省保持现在的；centred 时一律
     * 摆到正中。
     */
    holding(
        area: Box,
        air: readonly [number, number],
        k?: number,
        centred?: boolean,
    ): View;
    /** 推进 dt 秒，返回是否还在动 */
    tick(dt: number): boolean;
}

/** 滑行速度每过这么多秒降到 1/e，接近系统滚动的手感 */
const COAST = 0.34;
const CURVE = 1.4;
/** 只有一两篇时，岛也不要大得占满屏幕 */
const WIDEST = 900;

interface Sight {
    x: number;
    y: number;
    width: number;
}

/**
 * 两个视角之间最顺的路径（van Wijk 与 Nuij，2003）：先拉远、平移、再推近。
 * length 是看上去的路程，路程越长飞得越久；width 是视野宽度。
 */
export function flight(
    from: Sight,
    to: Sight,
): { length: number; at(t: number): Sight } {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const far = Math.hypot(dx, dy);
    const w0 = from.width;
    const w1 = to.width;
    if (far < w0 * 1e-4) {
        const zoom = Math.log(w1 / w0);
        return {
            length: Math.abs(zoom) / CURVE,
            at: (t) => ({
                x: from.x + dx * t,
                y: from.y + dy * t,
                width: w0 * Math.exp(zoom * t),
            }),
        };
    }
    const square = CURVE * CURVE;
    const turn = (w: number, sign: number) => {
        const b =
            (w1 * w1 - w0 * w0 + sign * (square * far) ** 2) /
            (2 * w * square * far);
        return Math.log(Math.sqrt(b * b + 1) - b);
    };
    const r0 = turn(w0, 1);
    const length = (turn(w1, -1) - r0) / CURVE;
    return {
        length,
        at(t) {
            const s = CURVE * length * t + r0;
            const u =
                (w0 / (square * far)) *
                (Math.cosh(r0) * Math.tanh(s) - Math.sinh(r0));
            return {
                x: from.x + u * dx,
                y: from.y + u * dy,
                width: (w0 * Math.cosh(r0)) / Math.cosh(s),
            };
        },
    };
}

export function createCamera(): Camera {
    const view: View = { x: 0, y: 0, k: 1 };
    let port: Viewport = { width: 1, height: 1, inset: [0, 0, 0, 0] };
    let frame: Box = [-1, -1, 1, 1];
    let most = 8;
    let base = 1;
    /** 手指还按着，或已经停稳：不再自己动 */
    let held = true;
    let speed = [0, 0];
    let trip:
        | { at(t: number): Sight; time: number; spent: number; end: View }
        | undefined;

    const room = () => [
        Math.max(80, port.width - port.inset[1] - port.inset[3]),
        Math.max(80, port.height - port.inset[0] - port.inset[2]),
    ];
    const scale = () => base * view.k;
    const eye = (): [number, number] => [
        port.inset[3] + room()[0] / 2,
        port.inset[0] + room()[1] / 2,
    ];
    /** 镜头在一个方向上允许停留的范围；放得下整张图时只能停在正中 */
    const span = (axis: 0 | 1, k: number): [number, number] => {
        const half = room()[axis] / 2 / (base * k);
        const middle = (frame[axis] + frame[axis + 2]) / 2;
        return [
            Math.min(middle, frame[axis] + half),
            Math.max(middle, frame[axis + 2] - half),
        ];
    };
    /** 某个视角下看得见的范围 */
    const windowOf = ({ x, y, k }: View): Box => {
        const [w, h] = room().map((side) => side / 2 / (base * k));
        return [x - w, y - h, x + w, y + h];
    };
    const inside = (to: View): View => {
        const k = clamp(to.k, 1, most);
        return {
            x: clamp(to.x, ...span(0, k)),
            y: clamp(to.y, ...span(1, k)),
            k,
        };
    };
    /** 越界越远，同样的手指位移走得越少；最多拉出去可见区的四成 */
    const resist = (axis: 0 | 1, at: number, by: number): number => {
        const [low, high] = span(axis, clamp(view.k, 1, most));
        const free = Math.max(0, by < 0 ? at - low : high - at);
        const more = Math.abs(by) - free;
        if (more <= 0) return by;
        const over = Math.max(0, by < 0 ? low - at : at - high);
        const limit = (room()[axis] / scale()) * 0.4;
        // 刚过界时走五成半，按 (1 - 已越界的比例)² 递减；这是它累计起来的样子，
        // 一步拖到和分几步拖到的结果相同
        const pulled =
            1 / (1 - Math.min(0.99, over / limit)) + (0.55 * more) / limit;
        return Math.sign(by) * (free + limit * (1 - 1 / pulled) - over);
    };
    /** 过了两端的极限，余下的倍率只生效三成 */
    const soften = (factor: number): number => {
        const next = view.k * factor;
        const edge = factor > 1 ? Math.max(view.k, most) : Math.min(view.k, 1);
        const past = factor > 1 ? next > edge : next < edge;
        return past ? edge * (next / edge) ** 0.3 : next;
    };
    const stop = () => {
        trip = undefined;
        speed = [0, 0];
    };

    return {
        view,
        scale,
        base: () => base,
        frame: () => frame,
        goal: () => trip?.end ?? view,
        seen: () => windowOf(trip?.end ?? view),
        eye,
        toWorld(px, py, near = 1) {
            const [ex, ey] = eye();
            const unit = scale() * near;
            return [view.x + (px - ex) / unit, view.y + (py - ey) / unit];
        },
        fit(next, area, closest) {
            const was = scale();
            const from = eye();
            const bound = trip && { ...trip.end, scale: base * trip.end.k };
            port = next;
            const [w, h] = room();
            base = Math.min(
                w / (area[2] - area[0]),
                h / (area[3] - area[1]),
                WIDEST,
            );
            frame = windowOf({
                x: (area[0] + area[2]) / 2,
                y: (area[1] + area[3]) / 2,
                k: 1,
            });
            most = Math.max(2, closest / base);
            const to = eye();
            view.k = was / base;
            view.x += (to[0] - from[0]) / was;
            view.y += (to[1] - from[1]) / was;
            stop();
            held = false;
            if (bound) this.fly({ ...bound, k: bound.scale / base }, false);
        },
        atHome: () => (trip?.end ?? view).k < 1.02,
        pan(dx, dy) {
            stop();
            held = true;
            view.x += resist(0, view.x, -dx / scale());
            view.y += resist(1, view.y, -dy / scale());
        },
        zoom(factor, px, py, near = 1) {
            stop();
            held = true;
            const [x, y] = this.toWorld(px, py, near);
            view.k = clamp(soften(factor), 0.6, most * 1.6);
            const [ex, ey] = eye();
            const unit = scale() * near;
            view.x = x - (px - ex) / unit;
            view.y = y - (py - ey) / unit;
        },
        release(vx = 0, vy = 0) {
            held = false;
            speed = [-vx / scale(), -vy / scale()];
        },
        fly(to, calm) {
            stop();
            held = false;
            const end = inside(to);
            const [w] = room();
            const path = flight(
                { x: view.x, y: view.y, width: w / scale() },
                { x: end.x, y: end.y, width: w / (base * end.k) },
            );
            if (calm || path.length < 1e-3) Object.assign(view, end);
            else
                trip = {
                    at: path.at,
                    time: clamp(0.3 + path.length * 0.24, 0.32, 0.8),
                    spent: 0,
                    end,
                };
        },
        framing(area, limit = most) {
            const [w, h] = room();
            const k = Math.min(
                w / (area[2] - area[0]) / base,
                h / (area[3] - area[1]) / base,
                limit,
            );
            return inside({
                x: (area[0] + area[2]) / 2,
                y: (area[1] + area[3]) / 2,
                k,
            });
        },
        holding(area, air, k, centred) {
            const from = trip?.end ?? view;
            const sides = room();
            const fits = Math.min(
                ...sides.map(
                    (side, axis) =>
                        (side - air[axis] * 2) /
                        Math.max(area[axis + 2] - area[axis], 1e-6) /
                        base,
                ),
            );
            const next = Math.max(1, Math.min(k ?? from.k, fits));
            const [x, y] = sides.map((side, axis) => {
                const slack = (side / 2 - air[axis]) / (base * next);
                const low = area[axis + 2] - slack;
                const high = area[axis] + slack;
                return centred || low > high
                    ? (low + high) / 2
                    : clamp(axis ? from.y : from.x, low, high);
            });
            return inside({ x, y, k: next });
        },
        tick(dt) {
            if (trip) {
                trip.spent += dt;
                const done = Math.min(1, trip.spent / trip.time);
                const { x, y, width } = trip.at(glide(done));
                Object.assign(view, { x, y, k: room()[0] / width / base });
                if (done === 1) trip = undefined;
                return true;
            }
            if (held) return false;
            const decay = Math.exp(-dt / COAST);
            view.x += speed[0] * COAST * (1 - decay);
            view.y += speed[1] * COAST * (1 - decay);
            const rest = inside(view);
            // 越界后尽快交出惯性，由回弹接手
            const brake = Math.exp(-dt / 0.03);
            speed[0] *= rest.x === view.x ? decay : brake;
            speed[1] *= rest.y === view.y ? decay : brake;
            const pull = 1 - Math.exp(-dt / 0.085);
            view.x += (rest.x - view.x) * pull;
            view.y += (rest.y - view.y) * pull;
            view.k += (rest.k - view.k) * pull;
            const tiny = 0.15 / scale();
            const settled =
                Math.hypot(speed[0], speed[1]) < 4 / scale() &&
                Math.abs(rest.x - view.x) < tiny &&
                Math.abs(rest.y - view.y) < tiny &&
                Math.abs(rest.k - view.k) < 0.0008 * view.k;
            if (settled) {
                Object.assign(view, rest);
                held = true;
            }
            return true;
        },
    };
}
