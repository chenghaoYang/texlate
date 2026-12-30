// 一张方向签抽出多高，就是今日里多看还是少看它。高低与权重之间的换算、拖动和按键都在这里，
// 不依赖界面。高度以能抽出来的全部为 1。

/** 静音的塞到底，只露一条边 */
export const SUNK = 0.07;
/** 权重再小也露出这么多，抓得住 */
const LOW = 0.2;
/** 权重最小到这里，再往下就是静音 */
export const LEAST = 0.05;
/** 抽到头以后还能再拉一点，拉得越多越沉 */
const GIVE = 0.22;

const clamp = (value: number, low: number, high: number): number =>
    Math.min(high, Math.max(low, value));
/** 权重只留两位，免得同一处来回几次记成不同的数 */
const round = (weight: number): number => Math.round(weight * 100) / 100;

/** 现在的样子：多高，或者静音 */
export interface Lift {
    weight: number;
    muted: boolean;
}

export const heightOf = ({ weight, muted }: Lift): number =>
    muted ? SUNK : LOW + (1 - LOW) * weight;

/** 抽到这么高时算多少；塞过了最低处的一半就是静音，权重不变 */
export function liftAt(height: number, before: number): Lift {
    if (height < (SUNK + LOW) / 2) return { weight: before, muted: true };
    const weight = (height - LOW) / (1 - LOW);
    return { weight: round(clamp(weight, LEAST, 1)), muted: false };
}

/** 跟着指针走到哪里：到头以后跟得越来越慢，往下最多塞到底 */
export const followed = (height: number): number =>
    height > 1 ? 1 + (height - 1) * GIVE : Math.max(SUNK, height);
/** 反过来：从眼前的高度接着拖，指针该算作在哪里，抓住的那一下才不会跳 */
export const gripped = (height: number): number =>
    height > 1 ? 1 + (height - 1) / GIVE : height;

/** 每秒走过这么多倍的高度才算甩，慢慢放手的停在原处 */
const FLICK = 3;
/** 甩出去还会滑这么久，秒 */
const COAST = 0.14;
/** 松手后会停在哪里 */
export const thrown = (height: number, speed: number): number =>
    Math.abs(speed) < FLICK ? height : height + speed * COAST;

/** 用话说有多少，从多到少 */
export const AMOUNTS = ["more", "usual", "less", "rare"] as const;
export type Amount = (typeof AMOUNTS)[number];
/** 前三档各从多大的权重起 */
const FLOORS: Record<Amount, number> = {
    more: 0.75,
    usual: 0.45,
    less: 0.25,
    rare: 0,
};
export const amountOf = (weight: number): Amount =>
    AMOUNTS.find((amount) => weight >= FLOORS[amount])!;

/** 按一下走多少 */
const STEPS = new Map([
    ["ArrowUp", 0.05],
    ["ArrowDown", -0.05],
    ["PageUp", 0.25],
    ["PageDown", -0.25],
]);

/** 滑块的按键：上下走一小步，翻页键走一大步，到底再往下是静音，静音时往上恢复原样 */
export function nudged(key: string, now: Lift): Lift | undefined {
    if (key === "End") return { weight: 1, muted: false };
    if (key === "Home") return { ...now, muted: true };
    const step = STEPS.get(key);
    if (step === undefined) return undefined;
    if (now.muted) return { ...now, muted: step < 0 };
    if (step < 0 && now.weight <= LEAST) return { ...now, muted: true };
    return { weight: round(clamp(now.weight + step, LEAST, 1)), muted: false };
}
