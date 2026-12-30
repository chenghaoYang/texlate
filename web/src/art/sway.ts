// 各层纸的错动：指针在上面时跟着走，没有指针时缓慢漂移。画面一直动着要占一成多的
// 处理器，所以过一阵没有动作就慢慢回到原位停下，停下以后一帧都不再申请。

import { calmMotion } from "../motion/spring";

/** 追随指针的弹簧：角频率与阻尼比 */
const OMEGA = 13;
const ZETA = 0.78;
/** 指针只是路过时不拆开图层，毫秒 */
const LINGER = 70;
/** 最后一次动作以后还漂多久，毫秒 */
const AWAKE = 20_000;
/** 拆开图层要几十毫秒，等手停下来再开始漂，免得滚动时卡一下，毫秒 */
const PAUSE = 200;
/** 漂移从原位到全幅、从全幅回原位各用几秒 */
const GLIDE = 3;
/** 漂得最远时离原位多远，1 是指针能带到的最远处 */
const REACH = 0.7;
/** 比这更小的错动看不出来，不重画 */
const SEEN = 0.01;

interface Point {
    x: number;
    y: number;
}
const HOME: Point = { x: 0, y: 0 };
const apart = (a: Point, b: Point): number =>
    Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

export interface Layers {
    /** x、y 在 −1 到 1 之间 */
    sway(x: number, y: number): void;
    /** 合上图层，画面留着 */
    close(): void;
}

/** drifts 说现在该不该漂：是头图、看得见、没有要求减少动态效果 */
export function swaying(layers: Layers, drifts: () => boolean) {
    let frame = 0;
    let last = 0;
    /** 等着开始漂，或等着合上图层 */
    let timer: number | undefined;
    let linger: number | undefined;
    let hovering = false;
    /** 过了这个时刻还没有新的动作就停下 */
    let until = 0;
    /** 漂移的幅度，0 到 1 */
    let power = 0;
    /** 漂了多少秒，停着时不走 */
    let phase = 0;
    let aim = HOME;
    const at = { x: 0, y: 0, vx: 0, vy: 0 };
    /** 画面上现在是哪一处 */
    let seen = HOME;

    const able = () => !hovering && document.hasFocus() && drifts();
    const show = () => {
        seen = { x: at.x, y: at.y };
        layers.sway(at.x, at.y);
    };
    const later = (job: () => void, wait: number) => {
        window.clearTimeout(timer);
        timer = window.setTimeout(job, wait);
    };
    const run = () => {
        window.clearTimeout(timer);
        frame ||= requestAnimationFrame(step);
    };

    function step(now: number) {
        frame = 0;
        // 漂移很慢，三十帧足够；追着指针或弹回原位时跟满屏幕刷新率
        if (!hovering && apart(at, aim) < 0.05 && now - last < 30) return run();
        const dt = Math.min(0.034, (now - last) / 1000);
        last = now;
        phase += dt;
        const drifting = now < until && able();
        if (hovering || calmMotion()) power = 0;
        else if (drifting) power = Math.min(1, power + dt / GLIDE);
        else power = Math.max(0, power - dt / GLIDE);
        if (!hovering) {
            // 幅度缓升缓降，起步和停下都看不出一顿
            const reach = REACH * power * power * (3 - 2 * power);
            aim = {
                x: Math.sin(phase / 5.2) * reach,
                y: Math.cos(phase / 7.3) * reach,
            };
        }
        for (const axis of ["x", "y"] as const) {
            const v = axis === "x" ? "vx" : "vy";
            const pull = OMEGA * OMEGA * (aim[axis] - at[axis]);
            at[v] += (pull - 2 * ZETA * OMEGA * at[v]) * dt;
            at[axis] += at[v] * dt;
        }
        const still =
            apart(at, aim) < 0.004 && Math.abs(at.vx) + Math.abs(at.vy) < 0.02;
        if (!still || drifting || power) {
            if (apart(at, seen) > SEEN) show();
            return run();
        }
        Object.assign(at, aim, { vx: 0, vy: 0 });
        if (apart(at, seen)) show();
        // 指针还停在上面，多半会接着动，图层先留一会儿
        if (hovering) later(layers.close, AWAKE);
        else layers.close();
    }

    return {
        /** 指针在上面，x、y 是它离中心多远，在 −1 到 1 之间 */
        follow(x: number, y: number) {
            aim = { x, y };
            if (hovering) return run();
            linger ??= window.setTimeout(() => {
                hovering = true;
                run();
            }, LINGER);
        },
        /** 指针离开，弹回原位 */
        release() {
            window.clearTimeout(linger);
            linger = undefined;
            if (!hovering) return;
            hovering = false;
            run();
        },
        /** 有了动作，接着漂一阵 */
        stir() {
            until = performance.now() + AWAKE;
            if (!frame && able()) later(run, PAUSE);
        },
        /** 重画以后画面在原位；还在动就马上接回刚才的位置，免得闪一下 */
        repainted() {
            if (frame || hovering) {
                show();
                return run();
            }
            Object.assign(at, HOME, { vx: 0, vy: 0 });
            seen = HOME;
            power = 0;
        },
        /** 马上停下，画面留在原处 */
        halt() {
            window.clearTimeout(timer);
            cancelAnimationFrame(frame);
            frame = 0;
            layers.close();
        },
    };
}
