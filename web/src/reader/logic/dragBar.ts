/** 拖一条分界线：按住之后每动一下调 `move`，松手或被系统打断时调一次 `end` */
export function dragBar(
    e: PointerEvent,
    on: { move(x: number): void; end(): void },
): void {
    e.preventDefault();
    const bar = e.currentTarget as HTMLElement;
    try {
        bar.setPointerCapture?.(e.pointerId);
    } catch {
        /* 指针已经抬起，照样等下面的收尾事件 */
    }
    const over = new AbortController();
    const until = { signal: over.signal };
    const end = () => {
        if (over.signal.aborted) return;
        over.abort();
        on.end();
    };
    bar.addEventListener("pointermove", (ev) => on.move(ev.clientX), until);
    for (const name of [
        "pointerup",
        "pointercancel",
        "lostpointercapture",
    ] as const)
        bar.addEventListener(name, end, until);
}
