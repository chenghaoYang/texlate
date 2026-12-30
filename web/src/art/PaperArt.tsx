// PaperArt —— 由论文内容决定的剪纸封面。同样的参数总是画出同一张。
// 只在临近视野时才画；指针停上去时各层按深浅错动，离开后弹回。

import { createEffect, createMemo, on, onCleanup, onMount } from "solid-js";
import type { Art } from "../api/client";
import { calmMotion } from "../motion/spring";
import { interfaceScheme } from "../theme/preferences";
import { pixelRatio } from "../ui/pixelRatio";
import { easel } from "./easel";
import { inSight, nearby, whenIdle } from "./nearby";
import { paperPalette, type Scheme, type Tone } from "./paper";
import type { Design } from "./scene";
import { swaying } from "./sway";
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
    /** 固定用白天或夜里的纸，缺省跟着界面 */
    scheme?: Scheme;
    /** 没有指针时也缓慢漂移，一阵没有动作就停。只给一屏里最大的那张 */
    drift?: boolean;
    class?: string;
}

/** 短边小于这个尺寸时看不清层次，不做错动 */
const LIVELY = 200;
/** 每个 CSS 像素最多画几个点，再密也看不出来 */
const DENSEST = 2;
/** 窗口连续改变尺寸时先拉伸旧画面，停下来再重画，毫秒 */
const SETTLE = 120;
/** 用户在用这个窗口。有了这些动作就接着漂一阵 */
const ACTIONS = ["pointermove", "pointerdown", "scroll", "keydown", "focus"];
const HEAR = { capture: true, passive: true };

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
            scheme: props.scheme ?? interfaceScheme(),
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
            sway.repainted();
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

        const lively = () =>
            painted &&
            !calmMotion() &&
            Math.min(size.width, size.height) >= LIVELY;
        const sway = swaying(
            stand,
            () => drift() && near && lively() && inSight(host),
        );

        const forget = nearby(host, (next, visible) => {
            near = next;
            if (!near) return sway.halt();
            const show = () => {
                if (!painted) paint();
                sway.stir();
            };
            if (visible) show();
            else whenIdle(host, show);
        });

        // 卡片上盖着文字和按钮，所以听整张卡片的指针，而不是画布自己的
        const stage = host.closest<HTMLElement>("[data-stage]") ?? host;
        const move = (e: PointerEvent) => {
            if (e.pointerType !== "mouse" || !lively()) return;
            const box = stage.getBoundingClientRect();
            sway.follow(
                ((e.clientX - box.left) / box.width) * 2 - 1,
                ((e.clientY - box.top) / box.height) * 2 - 1,
            );
        };
        const pause = () => (document.hidden ? sway.halt() : sway.stir());
        stage.addEventListener("pointermove", move, { passive: true });
        stage.addEventListener("pointerleave", sway.release);
        document.addEventListener("visibilitychange", pause);
        createEffect(() => {
            if (!drift()) return;
            for (const action of ACTIONS)
                window.addEventListener(action, sway.stir, HEAR);
            onCleanup(() => {
                for (const action of ACTIONS)
                    window.removeEventListener(action, sway.stir, HEAR);
            });
        });

        onCleanup(() => {
            measure.disconnect();
            forget();
            window.clearTimeout(resizing);
            sway.release();
            sway.halt();
            stage.removeEventListener("pointermove", move);
            stage.removeEventListener("pointerleave", sway.release);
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
                    wanted().scheme,
                    props.tone,
                ).sheet(1),
            }}
            aria-hidden="true"
        >
            <canvas ref={(el) => (canvas = el)} />
        </div>
    );
}
