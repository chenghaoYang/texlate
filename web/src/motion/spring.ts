// 弹簧动效 —— 用 SwiftUI 的「时长 + 回弹」描述弹簧，换算成 CSS linear() 缓动，
// 交给合成线程执行。系统要求减少动态效果时一律退化为短促的淡入淡出。

export interface Spring {
    /** 毫秒，含收尾的微小摆动 */
    duration: number;
    /** CSS linear(...) 缓动 */
    easing: string;
}

/** 取样误差低于千分之二即视为静止 */
const REST = 0.002;
const SAMPLES = 48;

/**
 * 单位质量弹簧从 0 到 1 的位移。
 * response 是无阻尼周期（秒），bounce 0 为恰好不回弹，越接近 1 摆动越久。
 */
export function springAt(t: number, response: number, bounce: number): number {
    const omega = (2 * Math.PI) / response;
    const zeta = 1 - bounce;
    if (zeta >= 1) return 1 - Math.exp(-omega * t) * (1 + omega * t);
    const damped = omega * Math.sqrt(1 - zeta * zeta);
    return (
        1 -
        Math.exp(-zeta * omega * t) *
            (Math.cos(damped * t) +
                ((zeta * omega) / damped) * Math.sin(damped * t))
    );
}

export function spring(response = 0.5, bounce = 0): Spring {
    let settle = response;
    for (let t = response * 4; t > 0; t -= 0.01) {
        if (Math.abs(1 - springAt(t, response, bounce)) > REST) {
            settle = t + 0.01;
            break;
        }
    }
    const stops = Array.from({ length: SAMPLES + 1 }, (_, i) =>
        i === SAMPLES
            ? "1"
            : springAt((settle * i) / SAMPLES, response, bounce).toFixed(4),
    );
    return {
        duration: Math.round(settle * 1000),
        easing: `linear(${stops.join(", ")})`,
    };
}

/** 与 SwiftUI 同名预设取值一致：布局平移、切换与归位、需要一点性格的进入 */
export const SMOOTH = spring(0.5, 0);
export const SNAPPY = spring(0.5, 0.15);
export const BOUNCY = spring(0.5, 0.3);
/** 按压、悬停等贴着手指的反馈 */
export const QUICK = spring(0.22, 0);

export const calmMotion = (): boolean =>
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** 写成 CSS 变量，样式表里用 transition: transform var(--spring-snappy) */
export function publishSprings(root: HTMLElement): void {
    const presets = {
        quick: QUICK,
        smooth: SMOOTH,
        snappy: SNAPPY,
        bouncy: BOUNCY,
    };
    for (const [name, { duration, easing }] of Object.entries(presets))
        root.style.setProperty(
            `--spring-${name}`,
            calmMotion() ? "1ms linear" : `${duration}ms ${easing}`,
        );
}

/** 播放一段动画并在结束时兑现；减少动态效果时只保留透明度变化 */
export function play(
    el: Element,
    frames: Keyframe[],
    motion: Spring = SMOOTH,
    options: KeyframeAnimationOptions = {},
): Animation | undefined {
    if (typeof el.animate !== "function") return undefined;
    if (calmMotion()) {
        const fades = frames.filter((frame) => "opacity" in frame);
        if (fades.length < 2) return undefined;
        return el.animate(
            fades.map((frame) => ({ opacity: frame.opacity as number })),
            { duration: 120, easing: "ease-out", fill: options.fill },
        );
    }
    return el.animate(frames, { ...motion, ...options });
}

/** 让元素从另一处矩形飞到自己当前的位置，等价于匹配几何过渡 */
export function flyFrom(
    el: HTMLElement,
    from: DOMRect,
    motion: Spring = SMOOTH,
): Animation | undefined {
    const to = el.getBoundingClientRect();
    if (!to.width || !to.height || !from.width) return undefined;
    const x = from.left + from.width / 2 - (to.left + to.width / 2);
    const y = from.top + from.height / 2 - (to.top + to.height / 2);
    return play(
        el,
        [
            {
                transform: `translate(${x}px, ${y}px) scale(${from.width / to.width}, ${from.height / to.height})`,
            },
            { transform: "none" },
        ],
        motion,
    );
}
