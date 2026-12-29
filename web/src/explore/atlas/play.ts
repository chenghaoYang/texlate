// 播放：按月份重演论文出现的先后。论文多的时段走得慢，空着的年份很快带过。

import { createMemo, createSignal, onCleanup } from "solid-js";
import { timeScale } from "./timeline";
import type { Model } from "./model";

/** 从头播到尾的时长，秒 */
const DURATION = 9;

export function createPlayer(model: Model) {
    const [playing, setPlaying] = createSignal(false);
    let request = 0;
    let last = 0;
    /** 播到几成 */
    let at = 0;

    const scale = createMemo(() => {
        const [from, to] = model.span() ?? [-Infinity, Infinity];
        const months = model
            .kept()
            .flatMap(({ month }) =>
                month !== undefined && month >= from && month <= to
                    ? month
                    : [],
            );
        return months.length ? timeScale(months, 0, 1) : undefined;
    });
    /** 播到几成时是哪个月；刻度单调，二分即可 */
    const monthAt = (share: number): number => {
        const { first, last: end, x } = scale()!;
        let low = first;
        let high = end;
        for (let i = 0; i < 16; i++) {
            const middle = (low + high) / 2;
            if (x(middle) < share) low = middle;
            else high = middle;
        }
        return low;
    };
    const pause = () => {
        cancelAnimationFrame(request);
        setPlaying(false);
    };
    const stop = () => {
        pause();
        at = 0;
        model.setClock(undefined);
    };
    const step = (now: number) => {
        at += Math.min(0.05, (now - last) / 1000) / DURATION;
        last = now;
        if (at >= 1 || !scale()) {
            stop();
            return;
        }
        model.setClock(monthAt(at));
        request = requestAnimationFrame(step);
    };
    onCleanup(stop);
    return {
        playing,
        /** 停在半途；再播放时接着往下走 */
        toggle() {
            if (playing()) {
                pause();
                return;
            }
            if (!scale()) return;
            setPlaying(true);
            last = performance.now();
            request = requestAnimationFrame(step);
        },
        /** 退出播放，回到全部论文 */
        stop,
    };
}

export type Player = ReturnType<typeof createPlayer>;
