// 卡片展开成故事页。画面由一个进度推着走：0 是今日里的那张卡，1 铺满页面。
// 卡片与故事页的封面叠在同一个框里一起走，边走边换；白纸从它背后铺开，正文挨着它的边进来。
// 进度跟着弹簧，中途可以掉头，位置和速度都接得上。

export interface Box {
    left: number;
    top: number;
    width: number;
    height: number;
}

export const mix = (from: number, to: number, p: number): number =>
    from + (to - from) * p;

export const mixBox = (from: Box, to: Box, p: number): Box => ({
    left: mix(from.left, to.left, p),
    top: mix(from.top, to.top, p),
    width: mix(from.width, to.width, p),
    height: mix(from.height, to.height, p),
});

/** 把 view 裁到只剩 hole 这一块 */
export function clipTo(hole: Box, view: Box, radius: number): string {
    const px = (value: number) => `${Math.max(0, value).toFixed(2)}px`;
    return (
        `inset(${px(hole.top)} ${px(view.width - hole.left - hole.width)} ` +
        `${px(view.height - hole.top - hole.height)} ${px(hole.left)} ` +
        `round ${px(radius)})`
    );
}

/** 摆在 own 的元素要正好盖满 frame：等比缩放，多出来的裁掉。上下从中间裁；
    左右看 anchor，0 是贴着左边、只裁右边，0.5 是两边一样多 */
export function fillFrame(
    own: Box,
    frame: Box,
    radius: number,
    anchor = 0.5,
): { transform: string; clipPath: string } {
    const scale = Math.max(frame.width / own.width, frame.height / own.height);
    const spare = {
        x: Math.max(0, own.width - frame.width / scale),
        y: Math.max(0, own.height - frame.height / scale),
    };
    // 缩放以元素中心为准，所以挪的是中心
    const x =
        frame.left +
        frame.width * anchor +
        own.width * scale * (0.5 - anchor) -
        (own.left + own.width / 2);
    const y = frame.top + frame.height / 2 - (own.top + own.height / 2);
    const px = (value: number) => `${value.toFixed(2)}px`;
    return {
        transform: `translate(${px(x)}, ${px(y)}) scale(${scale.toFixed(4)})`,
        clipPath:
            `inset(${px(spare.y / 2)} ${px(spare.x * (1 - anchor))} ` +
            `${px(spare.y / 2)} ${px(spare.x * anchor)} ` +
            `round ${px(radius / scale)})`,
    };
}

/** 画面还比最后宽多少（正文在它下面时是高多少），正文就退开多少，不被它压着 */
export function giveWay(own: Box, frame: Box, beside: boolean): string {
    const past = (at: Box) =>
        beside ? at.left + at.width : at.top + at.height;
    const by = `${Math.max(0, past(frame) - past(own)).toFixed(2)}px`;
    return beside ? `translateX(${by})` : `translateY(${by})`;
}

/** 恰好不回弹的弹簧走 dt 秒；x 是离目标还差多少 */
export function settle(
    x: number,
    speed: number,
    omega: number,
    dt: number,
): [x: number, speed: number] {
    const push = speed + omega * x;
    const fade = Math.exp(-omega * dt);
    return [(x + push * dt) * fade, (speed - omega * push * dt) * fade];
}

/** p 在 from 到 to 之间时从 0 渐到 1 */
const ramp = (p: number, from: number, to: number): number => {
    const t = Math.min(1, Math.max(0, (p - from) / (to - from)));
    return t * t * (3 - 2 * t);
};

/** 角频率：展开约半秒，收起快一些 */
const OPENING = (Math.PI * 2) / 0.52;
const CLOSING = (Math.PI * 2) / 0.44;
const RADIUS = 17;

export interface Stage {
    /** 整张故事页，裁成卡片大小后逐渐放开 */
    layer: HTMLElement;
    /** 故事页里的封面 */
    cover: HTMLElement;
    /** 封面旁边或下面的正文 */
    words: HTMLElement;
    /** 顶上的工具栏 */
    bar: HTMLElement;
    /** 压暗今日页的一层 */
    dim: HTMLElement;
}

const boxIn = (el: Element, view: DOMRect): Box => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return { left: left - view.left, top: top - view.top, width, height };
};

/** 卡片的影印件：画布连同画面一起抄下来 */
function copyOf(card: HTMLElement, at: Box): HTMLElement {
    const copy = card.cloneNode(true) as HTMLElement;
    const drawn = card.querySelectorAll("canvas");
    copy.querySelectorAll("canvas").forEach((canvas, i) => {
        const { width, height } = drawn[i];
        if (!width || !height) return;
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d")?.drawImage(drawn[i], 0, 0);
    });
    copy.inert = true;
    copy.setAttribute("aria-hidden", "true");
    copy.removeAttribute("data-story");
    Object.assign(copy.style, {
        position: "absolute",
        left: `${at.left}px`,
        top: `${at.top}px`,
        width: `${at.width}px`,
        height: `${at.height}px`,
        zIndex: "3",
        boxShadow: "none",
        visibility: "visible",
    });
    copy.classList.add("story-copy");
    return copy;
}

/** 展开时写在各块上的样式，走到头就撤掉 */
const MOVED = ["opacity", "transform", "clip-path", "z-index", "--open"];

export function createUnfold(stage: Stage) {
    let at = 1;
    let speed = 0;
    let target: 0 | 1 = 1;
    let frame = 0;
    let last = 0;
    let done: (() => void) | undefined;
    let plan:
        | {
              card: HTMLElement;
              copy: HTMLElement;
              from: Box;
              view: Box;
              own: Box;
              /** 正文在封面右边，而不是下面 */
              beside: boolean;
          }
        | undefined;

    const draw = () => {
        const { layer, cover, words, bar, dim } = stage;
        for (const el of [words, bar])
            el.style.opacity = String(ramp(at, 0.45, 0.9));
        dim.style.opacity = String(at);
        // 数字封面上，每级的数值和名字从左到右依次出来，见 stairs.css
        cover.style.setProperty("--open", String(at));
        if (!plan) {
            // 卡片不在画面里：整页淡入淡出
            layer.style.opacity = String(ramp(at, 0, 1));
            return;
        }
        const { copy, from, view, own, beside } = plan;
        const frame = mixBox(from, own, at);
        layer.style.clipPath = clipTo(
            mixBox(from, view, at),
            view,
            mix(RADIUS, 0, at),
        );
        Object.assign(cover.style, fillFrame(own, frame, RADIUS));
        words.style.transform = giveWay(own, frame, beside);
        // 卡片上的字排在左边，从右边裁才不会缺头
        Object.assign(copy.style, fillFrame(from, frame, RADIUS, 0));
        // 字先隐去，画面再换，两层图案因此不会叠着字。换得快，看不出两幅画的重影
        copy.style.setProperty("--words", String(1 - ramp(at, 0.02, 0.15)));
        copy.style.opacity = String(1 - ramp(at, 0.16, 0.34));
    };
    const clear = () => {
        cancelAnimationFrame(frame);
        frame = 0;
        const { layer, cover, words, bar, dim } = stage;
        for (const el of [layer, cover, words, bar, dim])
            for (const name of MOVED) el.style.removeProperty(name);
        plan?.copy.remove();
        plan?.card.style.removeProperty("visibility");
        plan = undefined;
    };
    const finish = () => {
        at = target;
        speed = 0;
        // 收到底时留着最后的样子，由调用方撤下整页
        if (target) clear();
        else {
            draw();
            plan?.card.style.removeProperty("visibility");
        }
        const tell = done;
        done = undefined;
        tell?.();
    };
    const step = (now: number) => {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        const [gap, next] = settle(
            at - target,
            speed,
            target ? OPENING : CLOSING,
            dt,
        );
        at = target + gap;
        speed = next;
        if (Math.abs(gap) < 0.002 && Math.abs(next) < 0.05) return finish();
        draw();
        frame = requestAnimationFrame(step);
    };
    const measure = (card: HTMLElement | undefined) => {
        const view = stage.layer.getBoundingClientRect();
        const from = card?.getBoundingClientRect();
        const seen =
            from &&
            from.width > 0 &&
            from.bottom > view.top &&
            from.top < view.bottom;
        if (!card || !seen) return;
        const box = boxIn(card, view);
        const own = boxIn(stage.cover, view);
        const copy = copyOf(card, box);
        plan = {
            card,
            copy,
            from: box,
            view: { left: 0, top: 0, width: view.width, height: view.height },
            own,
            beside: boxIn(stage.words, view).left >= own.left + own.width,
        };
        stage.layer.append(copy);
        stage.cover.style.zIndex = "2";
        card.style.visibility = "hidden";
    };

    return {
        /** 走向展开或收起；到头后兑现，中途掉头时前一次不再兑现 */
        go(to: 0 | 1, card: HTMLElement | undefined): Promise<void> {
            const resting = !frame;
            target = to;
            if (resting) {
                at = 1 - to;
                speed = 0;
                measure(card);
                draw();
                last = performance.now();
                frame = requestAnimationFrame(step);
            }
            return new Promise((resolve) => (done = resolve));
        },
        /** 不做动画，直接到头 */
        jump(to: 0 | 1): void {
            target = to;
            at = to;
            speed = 0;
            done = undefined;
            clear();
        },
        stop: clear,
    };
}
