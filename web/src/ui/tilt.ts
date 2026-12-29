// 封面随指针微倾并带一道高光，离开时弹回。只作用于鼠标，触屏与减少动态效果时不启用。

import { onCleanup } from "solid-js";
import { calmMotion, play, SNAPPY } from "../motion/spring";

const MAX_DEG = 7;

/** ref 用法：<div ref={tilt}>。样式从 --tilt-x、--tilt-y、--glare-x、--glare-y 取值 */
export function tilt(el: HTMLElement): void {
    let frame = 0;
    const move = (e: PointerEvent) => {
        if (e.pointerType !== "mouse" || calmMotion()) return;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
            const box = el.getBoundingClientRect();
            const x = (e.clientX - box.left) / box.width - 0.5;
            const y = (e.clientY - box.top) / box.height - 0.5;
            el.dataset.tilted = "";
            el.style.setProperty("--tilt-x", `${(-y * MAX_DEG).toFixed(2)}deg`);
            el.style.setProperty("--tilt-y", `${(x * MAX_DEG).toFixed(2)}deg`);
            el.style.setProperty(
                "--glare-x",
                `${((x + 0.5) * 100).toFixed(1)}%`,
            );
            el.style.setProperty(
                "--glare-y",
                `${((y + 0.5) * 100).toFixed(1)}%`,
            );
        });
    };
    const leave = () => {
        cancelAnimationFrame(frame);
        if (!("tilted" in el.dataset)) return;
        const from = getComputedStyle(el).transform;
        delete el.dataset.tilted;
        for (const name of ["--tilt-x", "--tilt-y", "--glare-x", "--glare-y"])
            el.style.removeProperty(name);
        if (from !== "none")
            play(el, [{ transform: from }, { transform: "none" }], SNAPPY);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", leave);
    onCleanup(() => {
        cancelAnimationFrame(frame);
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerleave", leave);
    });
}
