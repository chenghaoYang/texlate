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

/** 等比放大到正好盖住 there 要多少倍 */
const covering = (own: DOMRect, there: DOMRect): number =>
    Math.max(there.width / own.width, there.height / own.height);

/** 把元素挪到让 part 盖住另一处矩形的变换：等比缩放、中心对齐，内容不变形 */
export function onto(
    el: HTMLElement,
    there: DOMRect,
    part: Element = el,
): string | undefined {
    const here = el.getBoundingClientRect();
    const own = part === el ? here : part.getBoundingClientRect();
    if (!own.width || !own.height || !there.width) return undefined;
    const scale = covering(own, there);
    const middle = (box: DOMRect) => ({
        x: box.left + box.width / 2,
        y: box.top + box.height / 2,
    });
    const [centre, piece, target] = [here, own, there].map(middle);
    // 缩放以整个元素的中心为准，part 不在正中时要把它偏出去的那段算回来
    const x = target.x - centre.x - scale * (piece.x - centre.x);
    const y = target.y - centre.y - scale * (piece.y - centre.y);
    return `translate(${x}px, ${y}px) scale(${scale})`;
}

/** 框比元素大出一圈，投影也露出来 */
const BEYOND = "inset(-80px round 80px)";

/** 元素从 part 展开成一整张：起先裁得只剩盖在 there 上的那块，没展开的不会叠住页面的字 */
export function unfolding(
    el: HTMLElement,
    part: Element,
    there: DOMRect,
): Keyframe[] {
    const [all, own] = [el, part].map((it) => it.getBoundingClientRect());
    const corner = (it: Element) =>
        getComputedStyle(it).borderTopLeftRadius || "0px";
    // part 比 there 宽或高时，两边各多出来的一截也裁掉
    const scale = covering(own, there);
    const x = (own.width - there.width / scale) / 2;
    const y = (own.height - there.height / scale) / 2;
    const edges = [
        own.top - all.top + y,
        all.right - own.right + x,
        all.bottom - own.bottom + y,
        own.left - all.left + x,
    ].map((edge) => `${edge.toFixed(1)}px`);
    return [
        { clipPath: `inset(${edges.join(" ")} round ${corner(part)})` },
        // 走完九成就是完整的一张，圆角都在；剩下的一成把投影放出来
        { clipPath: `inset(0px round ${corner(el)})`, offset: 0.9 },
        { clipPath: BEYOND },
    ];
}

/** 让元素从另一处矩形飞到自己当前的位置，等价于匹配几何过渡 */
export function flyFrom(
    el: HTMLElement,
    from: DOMRect,
    motion: Spring = SMOOTH,
    part?: Element,
): Animation | undefined {
    const transform = onto(el, from, part);
    if (!transform) return undefined;
    if (part) play(el, unfolding(el, part, from), motion);
    return play(el, [{ transform }, { transform: "none" }], motion);
}

/** 停在半路时的样子 */
export interface Pose {
    transform: string;
    clipPath: string;
    opacity: string;
}

/** 停下正在播放的动画并记住停在哪里，接下来的动画从这里走 */
export function halt(el: HTMLElement): Pose {
    const { transform, clipPath, opacity } = getComputedStyle(el);
    for (const running of el.getAnimations?.() ?? []) running.cancel();
    el.style.transform = "";
    return {
        transform,
        clipPath: clipPath?.startsWith("inset") ? clipPath : BEYOND,
        opacity,
    };
}

/** 反过来：从停住的样子缩回另一处矩形，快贴上时才淡出，停在终点等调用方撤下它 */
export function flyInto(
    el: HTMLElement,
    to: DOMRect,
    from: Pose,
    part?: Element,
): Animation | undefined {
    const transform = onto(el, to, part);
    if (!transform) return undefined;
    const { opacity, clipPath } = from;
    const stay = { fill: "forwards" } as const;
    if (part) {
        const [piece, whole] = unfolding(el, part, to);
        play(
            el,
            clipPath === BEYOND
                ? [{ clipPath }, { ...whole, offset: 0.1 }, piece]
                : [{ clipPath }, piece],
            QUICK,
            stay,
        );
    }
    play(el, [{ transform: from.transform }, { transform }], QUICK, stay);
    return play(
        el,
        [{ opacity }, { opacity, offset: part ? 0.7 : 0.4 }, { opacity: 0 }],
        { duration: part ? 240 : 210, easing: "linear" },
        stay,
    );
}
