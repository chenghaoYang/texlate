// PaperArt —— 由论文内容决定的剪纸封面。同样的参数总是画出同一张。
// 只在临近视野时才画；指针停上去时各层按深浅错动，离开后弹回。

import { createEffect, createMemo, on, onCleanup, onMount } from "solid-js";
import type { Art } from "../api/client";
import { calmMotion } from "../motion/spring";
import { interfaceScheme } from "../theme/preferences";
import { pixelRatio } from "../ui/pixelRatio";
import { easel } from "./easel";
import { inSight, nearby, whenIdle } from "./nearby";
import { paperPalette, type Tone } from "./paper";
import type { Design } from "./scene";
import "./paperArt.css";

export interface PaperArtProps {
    art: Art;
    /** 最前一层纸留给文字的占比：左边按宽度算，上下按高度算；也可按画幅决定 */
    plate?: number | ((width: number, height: number) => number);
    /** 文字区的位置，缺省在下方 */
    plateAt?: "top" | "bottom" | "left";
    /** 不用主题图案，换一种剪法；art 仍决定颜色与种子 */
    design?: Design;
    /** 用哪种纸，缺省最前一层近白 */
    tone?: Tone;
    /** 没有指针时也缓慢漂移，只给一屏里最大的那张 */
    drift?: boolean;
    class?: string;
}

/** 短边小于这个尺寸时看不清层次，不做错动 */
const LIVELY = 200;
/** 指针只是路过时不拆开图层，毫秒 */
const LINGER = 70;
/** 每个 CSS 像素最多画几个点，再密也看不出来 */
const DENSEST = 2;
/** 窗口连续改变尺寸时先拉伸旧画面，停下来再重画，毫秒 */
const SETTLE = 120;
/** 追随指针的弹簧：角频率与阻尼比 */
const OMEGA = 13;
const ZETA = 0.78;

const alike = <T extends object>(a: T, b: T): boolean =>
    (Object.keys(b) as (keyof T)[]).every((key) => a[key] === b[key]);

export default function PaperArt(props: PaperArtProps) {
    let host!: HTMLDivElement;
    let canvas!: HTMLCanvasElement;

    // 作画发生在观察器的回调里，那里不属于任何组件；JSX 里带条件的 props 在那里读一次
    // 就多一个没人释放的计算。所以先在这里取好，作画时只读现成的
    const wanted = createMemo(
        () => ({
            motif: props.art.motif,
            hue: props.art.hue,
            seed: props.art.seed,
            plate: props.plate ?? 0,
            plateAt: props.plateAt,
            design: props.design,
            tone: props.tone ?? ("white" as const),
            scheme: interfaceScheme(),
            density: Math.min(DENSEST, pixelRatio()),
        }),
        undefined,
        { equals: alike },
    );
    const drift = createMemo(() => !!props.drift);

    onMount(() => {
        const stand = easel(canvas);
        let size = { width: 0, height: 0 };
        let near = false;
        let painted = false;
        let resizing: number | undefined;

        const paint = () => {
            if (!near || !size.width || !size.height) return;
            const { plate, plateAt, design, scheme, tone, density, ...art } =
                wanted();
            stand.paint({
                art,
                frame: {
                    ...size,
                    plate:
                        typeof plate === "number"
                            ? plate
                            : plate(size.width, size.height),
                    at: plateAt,
                },
                scheme,
                tone,
                design,
                density,
            });
            painted = true;
        };
        createEffect(on(wanted, paint, { defer: true }));

        const measure = new ResizeObserver(([entry]) => {
            const { width, height } = entry.contentRect;
            if (width === size.width && height === size.height) return;
            size = { width, height };
            // 首屏的封面赶在第一次绘制之前画好，不闪空白
            near ||= inSight(host);
            if (!painted) return paint();
            window.clearTimeout(resizing);
            resizing = window.setTimeout(paint, SETTLE);
        });
        measure.observe(host);

        // ---- 错动 ----
        let frame = 0;
        let last = 0;
        let hovering = false;
        let linger: number | undefined;
        const aim = { x: 0, y: 0 };
        const at = { x: 0, y: 0, vx: 0, vy: 0 };
        const lively = () =>
            painted &&
            !calmMotion() &&
            Math.min(size.width, size.height) >= LIVELY;

        const step = (now: number) => {
            frame = 0;
            // 漂到一半打开了“减弱动态效果”，就回到原位停下
            const drifting = !hovering && drift() && !calmMotion();
            // 漂移很慢，三十帧足够；指针在上面时跟满屏幕刷新率
            if (drifting && now - last < 30) return run();
            const dt = Math.min(0.034, (now - last) / 1000 || 0.016);
            last = now;
            if (!hovering) {
                aim.x = drifting ? Math.sin(now / 5200) * 0.7 : 0;
                aim.y = drifting ? Math.cos(now / 7300) * 0.7 : 0;
            }
            for (const axis of ["x", "y"] as const) {
                const v = axis === "x" ? "vx" : "vy";
                const pull = OMEGA * OMEGA * (aim[axis] - at[axis]);
                at[v] += (pull - 2 * ZETA * OMEGA * at[v]) * dt;
                at[axis] += at[v] * dt;
            }
            const still =
                Math.abs(at.x) + Math.abs(at.y) < 0.004 &&
                Math.abs(at.vx) + Math.abs(at.vy) < 0.02;
            if (still && !hovering && !drifting) {
                Object.assign(at, { x: 0, y: 0, vx: 0, vy: 0 });
                stand.sway(0, 0);
                stand.close();
                return;
            }
            stand.sway(at.x, at.y);
            run();
        };
        const run = () => {
            if (!frame) frame = requestAnimationFrame(step);
        };
        const halt = () => {
            cancelAnimationFrame(frame);
            frame = 0;
            stand.close();
        };
        const wake = () => {
            if (drift() && lively() && near) run();
        };

        const forget = nearby(host, (next, visible) => {
            near = next;
            if (!near) return halt();
            const show = () => {
                if (!painted) paint();
                wake();
            };
            if (visible) show();
            else whenIdle(host, show);
        });

        // 卡片上盖着文字和按钮，所以听整张卡片的指针，而不是画布自己的
        const stage = host.closest<HTMLElement>("[data-stage]") ?? host;
        const move = (e: PointerEvent) => {
            if (e.pointerType !== "mouse" || !lively()) return;
            const box = stage.getBoundingClientRect();
            aim.x = ((e.clientX - box.left) / box.width) * 2 - 1;
            aim.y = ((e.clientY - box.top) / box.height) * 2 - 1;
            if (hovering || linger) return;
            linger = window.setTimeout(() => {
                linger = undefined;
                hovering = true;
                run();
            }, LINGER);
        };
        const leave = () => {
            window.clearTimeout(linger);
            linger = undefined;
            hovering = false;
            aim.x = aim.y = 0;
        };
        const pause = () => (document.hidden ? halt() : wake());
        stage.addEventListener("pointermove", move, { passive: true });
        stage.addEventListener("pointerleave", leave);
        document.addEventListener("visibilitychange", pause);

        onCleanup(() => {
            measure.disconnect();
            forget();
            window.clearTimeout(resizing);
            leave();
            halt();
            stage.removeEventListener("pointermove", move);
            stage.removeEventListener("pointerleave", leave);
            document.removeEventListener("visibilitychange", pause);
            stand.dispose();
        });
    });

    return (
        <div
            ref={(el) => (host = el)}
            class={`paper-art ${props.class ?? ""}`}
            // 还没轮到画时先铺上最前一层纸的颜色
            style={{
                background: paperPalette(
                    props.art.hue,
                    interfaceScheme(),
                    props.tone,
                ).sheet(1),
            }}
            aria-hidden="true"
        >
            <canvas ref={(el) => (canvas = el)} />
        </div>
    );
}
