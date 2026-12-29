// frecency —— 记住每次输入之后选了什么，用得越多、越近，下次越靠前。
// 只存在这台电脑的浏览器里。

const KEY = "texlate-palette-uses";
const HOUR = 3_600_000;
/** 距今多久以内记多少分 */
const POINTS: readonly [number, number][] = [
    [4 * HOUR, 100],
    [24 * HOUR, 80],
    [72 * HOUR, 60],
    [168 * HOUR, 40],
    [720 * HOUR, 20],
    [2160 * HOUR, 10],
];
/** 每条只留最近这么多次 */
const KEPT = 10;
/** 总共记这么多条，再多就丢掉最久没用的 */
const MOST = 500;
/** 刚选过三次就算满分 */
const FULL = 300;

interface Use {
    /** 总次数 */
    n: number;
    /** 最近几次的时间，新的在后 */
    at: number[];
}

let uses: Map<string, Use> | undefined;

function load(): Map<string, Use> {
    if (uses) return uses;
    try {
        const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
        uses = new Map(Object.entries(saved as Record<string, Use>));
    } catch {
        uses = new Map();
    }
    return uses;
}

function save(): void {
    const all = load();
    if (all.size > MOST)
        for (const [key] of [...all]
            .sort((a, b) => a[1].at.at(-1)! - b[1].at.at(-1)!)
            .slice(0, all.size - MOST))
            all.delete(key);
    try {
        localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(all)));
    } catch {
        // 隐私模式下只在本次会话生效
    }
}

const pair = (typed: string, id: string): string => `${typed}\n${id}`;

function points(use: Use | undefined, now: number): number {
    if (!use?.at.length) return 0;
    const sum = use.at.reduce(
        (total, time) =>
            total + (POINTS.find(([within]) => now - time <= within)?.[1] ?? 0),
        0,
    );
    return Math.min(1, (use.n * (sum / use.at.length)) / FULL);
}

/** 选了一个结果 */
export function remember(typed: string, id: string, now = Date.now()): void {
    const all = load();
    for (const key of new Set([pair(typed, id), pair("", id)])) {
        const use = all.get(key) ?? { n: 0, at: [] };
        all.set(key, { n: use.n + 1, at: [...use.at, now].slice(-KEPT) });
    }
    save();
}

/** 0 到 1。这个输入下常选它得满分，别的输入下常选它得一半 */
export function habit(typed: string, id: string, now = Date.now()): number {
    const all = load();
    return Math.min(
        1,
        points(all.get(pair(typed, id)), now) +
            points(all.get(pair("", id)), now) / 2,
    );
}

/** 这个输入下已经反复选它 */
export const settled = (typed: string, id: string, now = Date.now()): boolean =>
    points(load().get(pair(typed, id)), now) >= 0.6;

/** 忘掉一个结果的全部记录 */
export function forget(id: string): void {
    const all = load();
    for (const key of [...all.keys()])
        if (key.endsWith(`\n${id}`)) all.delete(key);
    save();
}

/** 测试用：重新从存储读取 */
export const resetHabits = (): void => void (uses = undefined);
