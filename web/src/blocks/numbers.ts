// 数字与刻度：论文里的数值怎样写、坐标轴怎样取整。不依赖 DOM。

const MINUS = "−";

/** 比这小的写成科学记数 */
const TINY = 1e-4;
/** 小数最多写四位；很小的数写到第三位有效数字，否则 0.00015 会变成 0.0002 */
const deepest = (size: number): number =>
    size ? Math.max(4, 2 - Math.floor(Math.log10(size))) : 4;

/** 一组数值共用的小数位 */
function decimals(values: readonly number[]): number {
    let most = 0;
    let limit = 4;
    for (const value of values) {
        const size = Math.abs(value);
        if (!Number.isFinite(value) || size >= 1e6 || size < TINY) continue;
        limit = Math.max(limit, deepest(size));
        // 先去掉 0.1 + 0.2 这类尾数，免得白白多出几位
        const digits =
            String(Number(value.toPrecision(12)))
                .split("e")[0]
                .split(".")[1]?.length ?? 0;
        most = Math.max(most, digits);
    }
    return Math.min(most, limit);
}

const SUPER = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const raised = (n: number) =>
    (n < 0 ? "⁻" : "") +
    [...String(Math.abs(n))].map((d) => SUPER[Number(d)]).join("");

/** 完整写法：千分位、真正的负号；极小与极大的数用科学记数 */
export function num(value: number, digits?: number): string {
    if (!Number.isFinite(value)) return "—";
    const size = Math.abs(value);
    if (size && (size < TINY || size >= 1e12)) {
        const power = Math.floor(Math.log10(size));
        const head = Number((value / 10 ** power).toPrecision(3));
        return `${head === 1 ? "" : `${num(head)}×`}10${raised(power)}`;
    }
    const text = size.toLocaleString("en-US", {
        minimumFractionDigits: digits ?? 0,
        maximumFractionDigits: digits ?? (size < 1 ? deepest(size) : 3),
    });
    return value < 0 && /[1-9]/.test(text) ? MINUS + text : text;
}

/** 写到这么多位小数时，一共写出几位有效数字 */
const figures = (value: number, digits: number): number =>
    value && Number.isFinite(value)
        ? Math.floor(Math.log10(Math.abs(value))) + 1 + digits
        : 0;

/** 一组数值的写法：小数补到一样多位，上下对得齐。补出来的不比组里写得最细的那个还精确，
 *  否则论文里的 728 跟着同组的 2.5 写成 728.0，好像量得更准 */
export function formatterFor(
    values: readonly number[],
): (value: number) => string {
    const digits = decimals(values);
    const own = (value: number) => Math.min(digits, decimals([value]));
    const finest = Math.max(
        ...values.map((value) => figures(value, own(value))),
    );
    return (value) =>
        num(value, figures(value, digits) > finest ? own(value) : digits);
}

const SCALE: [number, string][] = [
    [1e12, "T"],
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
];

/** 相邻两格的差都一样；对数刻度和数据自己的横坐标多半不是 */
const evenly = (ticks: readonly number[]): boolean => {
    const steps = ticks.slice(1).map((tick, i) => tick - ticks[i]);
    const [least, most] = [Math.min(...steps), Math.max(...steps)];
    return most - least < Math.abs(most) * 1e-6;
};

/** 一排刻度的写法：一万以上写短，写短了分不清相邻两格时写全；等距的小数补到一样多位 */
export function tickLabels(ticks: readonly number[]): string[] {
    const digits = evenly(ticks) ? decimals(ticks) : undefined;
    const parts = ticks.map((tick): [number, string] => {
        const found = SCALE.find(
            ([unit]) => Math.abs(tick) >= Math.max(unit, 1e4),
        );
        return found ? [tick / found[0], found[1]] : [tick, ""];
    });
    const rounded = (value: number, precision: number) =>
        Number(value.toPrecision(precision));
    /** 三四位有效数字就能写准时照着写；数据自己的横坐标多半写不准，取三位 */
    const enough = [3, 4].find((precision) =>
        parts.every(
            ([value, unit]) =>
                !unit || rounded(value, precision) === rounded(value, 12),
        ),
    );
    const brief = parts.map(([value, unit]) =>
        unit ? num(rounded(value, enough ?? 3)) + unit : num(value, digits),
    );
    return new Set(brief).size < new Set(ticks).size
        ? ticks.map((tick) => num(tick, digits))
        : brief;
}

/** 全是 1900 到 2100 之间的整数时当作年份，不加千分位 */
export const areYears = (values: readonly number[]): boolean =>
    values.length > 0 &&
    values.every(
        (value) => Number.isInteger(value) && value >= 1900 && value <= 2100,
    );

const YEAR = /^(?:19|20)\d\d$/;

/** 文字里四位以上的整数加千分位；年份不加 */
export const grouped = (text: string, unit = ""): string =>
    /^(?:年|year)/iu.test(unit) || (!unit && YEAR.test(text.trim()))
        ? text
        : text.replace(/(?<![\d.,])\d{4,}/g, (digits) =>
              digits.replace(/\B(?=(?:\d{3})+$)/g, ","),
          );

/** 数字和贴着它的单位分开，单位可以小一号 */
export function splitValue(value: string, unit: string): [string, string] {
    const found = /^([^\p{L}%‰]*[\d.,]+)\s*([%‰×x倍]|[\p{L}/]+.*)?$/u.exec(
        value.trim(),
    );
    if (!found) return [value, unit];
    const [, digits, own = ""] = found;
    const after = [own, own === unit ? "" : unit].filter(Boolean).join("");
    return [grouped(digits, after), after];
}

const TIGHT = /^[%‰×°\p{Script=Han}]/u;

/** 数值配单位：百分号、倍数与汉字单位紧跟数字，字母单位隔一条细缝 */
export const withUnit = (text: string, unit: string): string =>
    unit ? text + (TIGHT.test(unit) ? "" : "\u2009") + unit : text;

/** 坐标轴的名字配单位，如「总延迟 (ms)」。名字里已经写着的，和「个」这样的量词，不再写 */
export const withAxisUnit = (name: string, unit: string): string =>
    !unit || unit === "个" || name.includes(unit)
        ? name
        : `${name}${name.endsWith("）") ? "" : " "}(${unit})`;

/** 差值：百分比之差写成百分点 */
export const gap = (
    value: number,
    unit: string,
    points: string,
    write: (value: number) => string,
) =>
    unit.trim() === "%"
        ? `${write(Math.abs(value))}${points}`
        : withUnit(write(Math.abs(value)), unit);

/** 把一段文字里的第一个数取出来，读不出时返回空 */
export function readNumber(text: string): number | undefined {
    const found =
        /[-−–]?\s?\d[\d,]*(?:\.\d+)?(?:e[+-]?\d+)?\s*([KMBT](?![a-z]))?/iu.exec(
            text,
        );
    if (!found) return undefined;
    const value = Number(
        found[0]
            .replace(/[−–]/u, "-")
            .replace(/[,\s]/gu, "")
            .replace(/[KMBT]$/iu, ""),
    );
    const scale = SCALE.find(
        ([, suffix]) => suffix === found[1]?.toUpperCase(),
    );
    return Number.isFinite(value) ? value * (scale?.[0] ?? 1) : undefined;
}

/** 同一行里的单位互相能换算，换成一种再比大小 */
const UNITS: Record<string, Record<string, number>> = {
    个: { "": 1, K: 1e3, k: 1e3, M: 1e6, B: 1e9, T: 1e12, 万: 1e4, 亿: 1e8 },
    "%": { "%": 1, "‰": 0.1 },
    字节: { KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, PB: 1e15 },
    秒: {
        ...{ ns: 1e-9, us: 1e-6, µs: 1e-6, μs: 1e-6, ms: 1e-3, 毫秒: 1e-3 },
        ...{ s: 1, sec: 1, 秒: 1, min: 60, 分钟: 60 },
        ...{ h: 3600, hr: 3600, 小时: 3600, 天: 86400 },
    },
    倍: { "×": 1, x: 1, X: 1, 倍: 1 },
};
const QUANTITY =
    /^[~≈<>≤≥\s]*([$¥€£]?)\s*([+\-−–]?\s?\d[\d,]*(?:\.\d+)?(?:e[+-]?\d+)?)\s*(?:±\s*[\d.]+\s*)?([^\d()（）]*)$/iu;

/** 一格里的数和它的单位。数旁边还写着别的条件时没法直接比，返回空 */
function quantity(text: string): { value: number; unit: string } | undefined {
    const found = QUANTITY.exec(text.trim());
    if (!found) return undefined;
    const [, currency, digits, tail] = found;
    const value = Number(digits.replace(/[−–]/u, "-").replace(/[,\s]/gu, ""));
    const written = tail.trim();
    for (const [unit, sizes] of Object.entries(UNITS))
        if (!currency && Object.hasOwn(sizes, written))
            return { value: value * sizes[written], unit };
    return { value, unit: currency + written.toLowerCase() };
}

/** 几格写的数换成同一个单位，才好比大小；有一格读不准或者单位换算不了，返回空 */
export function comparable(texts: readonly string[]): number[] | undefined {
    const all = texts.map(quantity);
    if (!all.every((one) => one !== undefined)) return undefined;
    const units = new Set(all.map(({ unit }) => unit));
    if (units.size < 2) return all.map(({ value }) => value);
    // 有的写 71%，有的写 0.71，有的只写 71
    if (units.size > 2 || !units.has("%") || !units.has("个")) return undefined;
    return all.map(({ value, unit }) =>
        unit === "个" && Math.abs(value) <= 1 ? value * 100 : value,
    );
}

// ---------------------------------------------------------------- 坐标

export interface Scale {
    /** 数值到 0–1 的位置 */
    at(value: number): number;
    /** 0–1 的位置回到数值 */
    from(share: number): number;
    ticks: number[];
    min: number;
    max: number;
}

const STEPS = [1, 2, 2.5, 5, 10];

/** 把一段分成大约这么多格，每格取个整数，如 0.2、5、25 */
export function roundStep(span: number, count: number): number {
    const raw = span / Math.max(1, count);
    const power = 10 ** Math.floor(Math.log10(raw));
    return STEPS.find((m) => m * power >= raw * 0.999)! * power;
}

/** 线性坐标，两端取整到刻度；只有一个取值时在它两侧各留一格 */
export function linear(
    values: readonly number[],
    { count = 4, zero = false } = {},
): Scale {
    let min = Math.min(...values, ...(zero ? [0] : []));
    let max = Math.max(...values, ...(zero ? [0] : []));
    if (!Number.isFinite(min) || !Number.isFinite(max)) [min, max] = [0, 1];
    if (min === max) {
        const pad = Math.abs(min) * 0.1 || 1;
        [min, max] = [min - pad, max + pad];
    }
    // 离零不远时从零起，免得差距被放大
    if (min > 0 && min < (max - min) * 0.5) min = 0;
    if (max < 0 && -max < (max - min) * 0.5) max = 0;
    const each = roundStep(max - min, count);
    const low = Math.floor(min / each + 1e-9) * each;
    const high = Math.ceil(max / each - 1e-9) * each;
    const ticks: number[] = [];
    for (let i = 0; low + i * each <= high + each * 1e-6 && i < 24; i++)
        ticks.push(Number((low + i * each).toPrecision(12)));
    return {
        at: (value) => (value - low) / (high - low),
        from: (share) => low + share * (high - low),
        ticks,
        min: low,
        max: high,
    };
}

/** 对数坐标；跨度不足一个量级时在中间补 2 与 5 */
export function log(values: readonly number[], pad = 0): Scale {
    const positive = values.filter((value) => value > 0);
    let low = Math.log10(Math.min(...positive));
    let high = Math.log10(Math.max(...positive));
    if (!Number.isFinite(low)) [low, high] = [0, 1];
    if (low === high) [low, high] = [low - 0.5, high + 0.5];
    const extra = (high - low) * pad;
    [low, high] = [low - extra, high + extra];
    const marks = high - low > 2.2 ? [1] : [1, 2, 5];
    const ticks: number[] = [];
    for (let p = Math.floor(low); p <= Math.ceil(high); p++)
        for (const mark of marks) {
            const value = Number((mark * 10 ** p).toPrecision(6));
            const at = Math.log10(value);
            if (at >= low - 1e-9 && at <= high + 1e-9) ticks.push(value);
        }
    return {
        at: (value) => (Math.log10(value) - low) / (high - low),
        from: (share) => 10 ** (low + share * (high - low)),
        ticks,
        min: 10 ** low,
        max: 10 ** high,
    };
}

// ---------------------------------------------------------------- 日期

/** 年、年月或年月日换成小数年份；读不出时返回空 */
export function yearOf(date: string): number | undefined {
    const found =
        /^\s*((?:19|20)\d\d)(?:\s*[-/.年]\s*(\d{1,2}))?(?:\s*[-/.月]\s*(\d{1,2}))?\s*[月日]?\s*$/u.exec(
            date,
        );
    if (!found) return undefined;
    const month = found[2] ? Number(found[2]) : 1;
    const day = found[3] ? Number(found[3]) : 1;
    if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
    return Number(found[1]) + (month - 1) / 12 + (day - 1) / 365;
}

// ---------------------------------------------------------------- 好坏方向

export type Better = "" | "higher" | "lower";

/** 「训练时间」越短越好，「发表时间」不分好坏 */
const DURATION =
    /(?:训练|微调|推理|运行|响应|执行|处理|计算|生成|采样|编码|解码|预填充|等待|搜索|检索|构建|收敛|端到端|单步|每步|每轮|平均|总)时间|时间\s*[（(/]\s*(?:小时|分钟?|毫?秒|天|ms|s|min|h)(?![a-z])/iu;
const LOWER =
    /↓|越低越好|越小越好|越少越好|lower is better|延迟|时延|耗时|用时|成本|代价|费用|价格|开销|误差|错误率|幻觉率|损失|困惑度|显存|内存|参数量|算力|计算量|能耗|latency|\bcost|\bloss|\berror|perplexity|\bppl\b|\bfid\b|\bfvd\b|\bwer\b|\bcer\b|\bmae\b|\brmse\b|\bmse\b|memory|vram|flops|runtime|seconds|美元|\$/iu;
const HIGHER =
    /↑|越高越好|越大越好|越多越好|higher is better|准确率|正确率|精度|召回|胜率|成功率|通过率|得分|分数|评分|吞吐|加速|提速|命中率|保真|accuracy|\bacc\b|precision|recall|\bf1\b|bleu|rouge|\bscore|win rate|success|throughput|speedup|tokens\/s|\bpsnr\b|\bssim\b|\bmap\b|\bauc\b|\bmmlu\b|\belo\b/iu;

/** 从坐标轴或行名的字面判断哪边更好；写法不明确时返回空，不猜 */
export function betterOf(label: string): Better {
    const lower = LOWER.test(label) || DURATION.test(label);
    const higher = HIGHER.test(label);
    return lower === higher ? "" : lower ? "lower" : "higher";
}
