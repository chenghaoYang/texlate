// 可复现的随机数 —— 同一个种子总是给出同一串数，封面因此每次都一样。

export interface Dice {
    /** [0, 1) */
    (): number;
    between(low: number, high: number): number;
    /** 从两端都含的整数里取一个 */
    whole(low: number, high: number): number;
    pick<T>(items: readonly T[]): T;
}

export function dice(seed: number): Dice {
    // mulberry32：状态只有一个 32 位整数，够画图用
    let state = seed >>> 0;
    const next = () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return Object.assign(next, {
        between: (low: number, high: number) => low + (high - low) * next(),
        whole: (low: number, high: number) =>
            Math.floor(low + (high - low + 1) * next()),
        pick: <T>(items: readonly T[]) =>
            items[Math.floor(next() * items.length)],
    });
}
