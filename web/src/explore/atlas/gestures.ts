// 触控板、鼠标与捏合手势，统一成平移、缩放、点按和圈选。
// 双指滚动自带系统惯性，鼠标拖动的惯性由镜头补上。

export interface Hands {
    pan(dx: number, dy: number): void;
    zoom(factor: number, x: number, y: number): void;
    /** 手离开，速度单位为像素每秒 */
    release(vx: number, vy: number): void;
    /** 指针移动；离开画布时没有坐标 */
    hover(at: [number, number] | undefined): void;
    tap(x: number, y: number, e: MouseEvent): void;
    twice(x: number, y: number): void;
    /** 按住 Shift 拖动：给出经过的点，松手时 done 为真；中途取消时没有点 */
    lasso(path: [number, number][] | undefined, done: boolean): void;
}

/** 标准类型库里没有 WebKit 的捏合事件 */
interface PinchEvent extends Event {
    scale: number;
    clientX: number;
    clientY: number;
}

const DRAG = 4;
/** 滚轮停了这么久算手离开，毫秒 */
const IDLE = 90;
/** 只用最后这段时间算离手速度，毫秒 */
const RECENT = 80;

export function listen(host: HTMLElement, hands: Hands): () => void {
    const done = new AbortController();
    const quiet = { signal: done.signal };
    const active = { ...quiet, passive: false };
    const at = (e: { clientX: number; clientY: number }): [number, number] => {
        const box = host.getBoundingClientRect();
        return [e.clientX - box.left, e.clientY - box.top];
    };

    let idle: ReturnType<typeof setTimeout> | undefined;
    host.addEventListener(
        "wheel",
        (e) => {
            e.preventDefault();
            const line = e.deltaMode === 1 ? 16 : 1;
            if (e.ctrlKey || e.metaKey) {
                const by = Math.max(-24, Math.min(24, e.deltaY * line));
                hands.zoom(Math.exp(-by * 0.012), ...at(e));
            } else hands.pan(-e.deltaX * line, -e.deltaY * line);
            clearTimeout(idle);
            idle = setTimeout(() => hands.release(0, 0), IDLE);
        },
        active,
    );

    let pinched = 1;
    const pinch = (e: Event) => {
        const { scale } = e as PinchEvent;
        e.preventDefault();
        clearTimeout(idle);
        if (e.type === "gesturestart") pinched = 1;
        else if (e.type === "gestureend") hands.release(0, 0);
        else {
            hands.zoom(scale / pinched, ...at(e as PinchEvent));
            pinched = scale;
        }
    };
    for (const type of ["gesturestart", "gesturechange", "gestureend"])
        host.addEventListener(type, pinch, active);

    let dragged = false;
    host.addEventListener(
        "pointerdown",
        (e) => {
            dragged = false;
            if (e.button || !e.isPrimary) return;
            const from = at(e);
            const path = [from];
            const trail = [{ x: from[0], y: from[1], t: e.timeStamp }];
            const lasso = e.shiftKey;
            // 按下即接住还在进行的飞行与惯性
            hands.pan(0, 0);
            const held = new AbortController();
            const { signal } = held;
            done.signal.addEventListener("abort", () => held.abort(), {
                signal,
            });
            const move = (m: PointerEvent) => {
                if (m.pointerId !== e.pointerId) return;
                const [x, y] = at(m);
                if (!dragged && Math.hypot(x - from[0], y - from[1]) < DRAG)
                    return;
                if (!dragged) host.dataset.drag = lasso ? "lasso" : "pan";
                dragged = true;
                const last = trail[trail.length - 1];
                if (lasso) {
                    path.push([x, y]);
                    hands.lasso(path, false);
                } else hands.pan(x - last.x, y - last.y);
                trail.push({ x, y, t: m.timeStamp });
            };
            const finish = (up: Event) => {
                held.abort();
                delete host.dataset.drag;
                if (lasso) {
                    const whole = up.type === "pointerup" && dragged;
                    hands.lasso(whole ? path : undefined, true);
                    return;
                }
                const recent = trail.filter((p) => up.timeStamp - p.t < RECENT);
                const a = recent[0];
                const b = recent[recent.length - 1];
                const span = a ? (b.t - a.t) / 1000 : 0;
                if (span > 0.008)
                    hands.release((b.x - a.x) / span, (b.y - a.y) / span);
                else hands.release(0, 0);
            };
            window.addEventListener("pointermove", move, { signal });
            for (const type of ["pointerup", "pointercancel", "blur"])
                window.addEventListener(type, finish, { signal });
        },
        quiet,
    );
    host.addEventListener(
        "click",
        (e) => {
            if (!dragged) hands.tap(...at(e), e);
        },
        quiet,
    );
    host.addEventListener("dblclick", (e) => hands.twice(...at(e)), quiet);
    host.addEventListener(
        "pointermove",
        (e) => {
            if (e.buttons || e.pointerType === "touch") return;
            hands.hover(at(e));
        },
        quiet,
    );
    host.addEventListener("pointerleave", () => hands.hover(undefined), quiet);
    return () => {
        clearTimeout(idle);
        done.abort();
    };
}
