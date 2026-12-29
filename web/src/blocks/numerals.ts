// 说到的数在引文里写没写着。认法和服务端核对时一样：千分位、百分数、量级和英文单词写的都
// 算同一个数，紧跟在字母后面的数字是名字的一部分（Qwen3），不算。

/** 量级的写法和它的倍数 */
const SCALES: Readonly<Record<string, number>> = {
    k: 1e3,
    K: 1e3,
    千: 1e3,
    thousand: 1e3,
    万: 1e4,
    十万: 1e5,
    m: 1e6,
    M: 1e6,
    百万: 1e6,
    million: 1e6,
    千万: 1e7,
    亿: 1e8,
    b: 1e9,
    B: 1e9,
    十亿: 1e9,
    billion: 1e9,
    T: 1e12,
    万亿: 1e12,
    trillion: 1e12,
};
const UNITS = Object.keys(SCALES)
    .sort((a, b) => b.length - a.length)
    .join("|");
const NUMERAL = String.raw`(?<![A-Za-z0-9_.])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?:[\s-]?(${UNITS})(?![A-Za-z]))?`;
/** 英文写出的小整数 */
const WORDS: Readonly<Record<string, number>> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    eleven: 11,
    twelve: 12,
    twice: 2,
    double: 2,
    half: 0.5,
};
const WORD = Object.keys(WORDS)
    .map(
        ([first, ...rest]) =>
            `[${first}${first.toUpperCase()}]${rest.join("")}`,
    )
    .join("|");
/** 百分号和倍数连着数字一起标出来 */
const SIGN = "(?:%|[×x](?![A-Za-z0-9]))?";
const WRITTEN = new RegExp(String.raw`${NUMERAL}${SIGN}|\b(${WORD})\b`, "g");
/** 回答里的话，字母后面带连字符的也是名字（INTELLECT-4）；原文里则可能是 top-38% */
const CLAIMED = new RegExp(`(?<![A-Za-z]-)${NUMERAL}${SIGN}`, "g");
const YEAR = /^(?:199|20[0-2])\d$/;

/** 文字里的一个数 */
export interface Numeral {
    /** 连同量级照原样写出 */
    text: string;
    /** 从第几个字起 */
    at: number;
    /** 几种读法：8B 可以是 8，也可以是 80 亿 */
    readings: number[];
    /** 写到三位有效数字的多半是实测值；年份和整百整千不算 */
    measured: boolean;
}

function precise(digits: string): boolean {
    const plain = digits.replaceAll(",", "");
    const told = plain.includes(".")
        ? plain.replace(".", "").replace(/^0+/, "")
        : plain.replace(/0+$/, "");
    return told.length >= 3 && !YEAR.test(plain);
}

const read = (text: string, pattern: RegExp): Numeral[] =>
    [...text.matchAll(pattern)].map((match) => {
        const [text, digits = "", unit, word] = match;
        const value = word
            ? WORDS[word.toLowerCase()]
            : Number(digits.replaceAll(",", ""));
        return {
            text,
            at: match.index,
            readings: unit ? [value, value * SCALES[unit]] : [value],
            measured: precise(digits),
        };
    });

/** 回答里的一句话说到的数 */
export const claimed = (text: string): Numeral[] => read(text, CLAIMED);

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(a, b);

/** 小数和百分数、不同的量级写法视为同一个数 */
const same = (a: Numeral, b: Numeral): boolean =>
    a.readings.some((x) =>
        b.readings.some((y) => {
            const [low, high] = x < y ? [x, y] : [y, x];
            return near(low, high) || (low <= 1 && near(low * 100, high));
        }),
    );

/** 这几句引文里没写着的那几个数 */
export function lacking(
    wanted: readonly Numeral[],
    quotes: readonly string[],
): Numeral[] {
    const written = quotes.flatMap((quote) => read(quote, WRITTEN));
    return wanted.filter((claim) => !written.some((each) => same(claim, each)));
}

/** 把引文切成几段，said 为真的是所说的那几个数 */
export function spotted(
    quote: string,
    claims: readonly Numeral[],
): { text: string; said: boolean }[] {
    const parts: { text: string; said: boolean }[] = [];
    let from = 0;
    const cut = (to: number, said: boolean) => {
        if (to > from) parts.push({ text: quote.slice(from, to), said });
        from = to;
    };
    for (const each of read(quote, WRITTEN)) {
        if (!claims.some((claim) => same(claim, each))) continue;
        cut(each.at, false);
        cut(each.at + each.text.length, true);
    }
    cut(quote.length, false);
    return parts;
}
