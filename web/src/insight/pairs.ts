// 早期的文字版里成对的数，如“56.0% 对 37.8%”“从 14.7% 降至 5.3%”“为 $60.5，高于某某的 $39.0”：
// 按写法认出来，画在那句话下面。拿得准、也看得出差别的才画：单位对不上的、说的是题数层数
// 这类设置的、一句里多过两对的，以及两个数几乎一样大的，都只留文字。

import { withUnit } from "../blocks/numbers";

/** 一对同单位的数 */
export interface Pair {
    /** 比的是什么，取自前面的几个字；一句里只比了这一处时不必写，为空 */
    name: string;
    bars: [Bar, Bar];
    /** 这句话说的是哪一个：“A 对 B”是前一个，“从 A 降到 B”是后一个 */
    lead: 0 | 1;
}
export interface Bar {
    text: string;
    /** 从零量起，占整条的几成 */
    share: number;
}

/** 一句里多过这么多对就都不画：那是一张表 */
const MOST = 2;
/** 小的超过大的这么多成时，两根条看着一样长 */
const CLOSE = 0.92;
/** 比的是什么，比这还长的多半不是名字。一个汉字算两格，字母和数字算一格 */
const NAME = 28;
/** 两对数同单位时共用一把尺子；小的那对连这么长都画不出来时各用各的 */
const LEAST = 0.1;

/** 说结果用的单位。帧、题、条、步说的是怎么测的，画出来没有意义 */
const UNITS = [
    ...["个百分点", "%", "×", "倍", "分钟", "小时", "天", "毫秒", "秒"],
    ...["分", "点", "美元", "tokens/s", "token/s", "GB", "MB", "ms", "s"],
].join("|");
/** 一个量。型号、区间、误差范围、门槛和用斜线并排的几个数都不是 */
const QUANTITY = new RegExp(
    String.raw`(约|近)?\s*(\$?)(?<![\w.,/=≥≤<>+−–~～±-])(\d[\d,]*(?:\.\d+)?)(?!\.?\d)(?:\s*(${UNITS})(?![A-Za-z/]))?(?!\s*[/–~～±-])(?!\w)`,
    "gu",
);

const CHANGED = "升|降|增|减|涨|跌|变|提高|提升|增加|减少|下降|上升|缩短|扩大";
/** 两个数中间只写着这些：直接相比，或者从一个变成另一个 */
const VERSUS = /^\s*(?:对|vs\.?)\s*$/u;
const CHANGE = new RegExp(
    String.raw`^\s*(?:→|(?:${CHANGED})(?:到|至|为))\s*$`,
    "u",
);
/** 中间还写着和谁比：“，高于某某的”“，比某某的”“对某某的” */
const AGAINST =
    /^\s*(?:（[^（）]*）)?，?\s*(?:但|却|已|仍|反|也|略|远|明显)*(?:高于|低于|超过|超出|优于|好于|多于|少于|不及|不如|落后于|持平于?|接近|比)[^，。；：（）]{1,30}的\s*$|^\s*对(?![应比照齐于])(?:[^，。；：、（）]{1,20}的\s*|[^，。；：、（）\d]{1,20})$/u;
/** 后面到此为止，或者接着说高了多少，才算比完了 */
const DONE = /^\s*(?:（[^（）]*）)?\s*(?:$|[，。；、）”])/u;
const BY = /^\s*(?:还|仍|要|略)?[高低多少快慢大小好差长短强弱]/u;
const ALSO = /^\s*(?:$|[，。；、：（）”]|和|与)/u;

interface Quantity {
    from: number;
    to: number;
    text: string;
    size: number;
    unit: string;
}

const quantitiesIn = (sentence: string): Quantity[] =>
    [...sentence.matchAll(QUANTITY)].map((hit) => {
        const [whole, about = "", dollar, digits, unit = ""] = hit;
        return {
            from: hit.index,
            to: hit.index + whole.length,
            text: about + dollar + digits,
            size: Number(digits.replaceAll(",", "")),
            unit: dollar || unit,
        };
    });

/** 说的是结果：带单位，或者写了小数。没有单位的整数多半是题数、层数 */
const isResult = ({ text, unit }: Quantity) => !!unit || text.includes(".");

/** 是不是同一种量。“814.5→532.3 ms”只在后面写一次单位 */
const alike = (a: Quantity, b: Quantity) =>
    a.unit === b.unit
        ? isResult(a) || isResult(b)
        : !a.unit && b.unit !== "$" && !!b.unit;

/** 紧挨在前面的几个字说的就是它；中间夹着括号时，说的是括号前面那几个字 */
function nameBefore(text: string): string {
    const [clause] = /[^，。；：、（）]*$/u.exec(
        text.replace(/\s*(?:（[^（）]*）|[（：])\s*$/u, ""),
    )!;
    const name = clause
        .replace(/^.*来自/u, "")
        .replace(/^\s*(?:但|而|和|与|则|其中|例如|如|仅)+\s*/u, "")
        .replace(/\s*(?:仅|只有|反而|略低|落后|为|是|达|得|从|由)*\s*$/u, "")
        .trim();
    const cells = name.length + (name.match(/\p{Script=Han}/gu)?.length ?? 0);
    return cells <= NAME ? name : "";
}

interface Found {
    pair: [Quantity, Quantity];
    lead: 0 | 1;
}

/** 按写法找出相比的两个数 */
function matched(sentence: string, all: Quantity[]): Found[] {
    const between = (a: Quantity, b: Quantity) => sentence.slice(a.to, b.from);
    const after = (b: Quantity) => sentence.slice(b.to);
    const direct = all.slice(1).flatMap((b, i): Found[] => {
        const a = all[i];
        const text = between(a, b);
        const lead = VERSUS.test(text) ? 0 : CHANGE.test(text) ? 1 : undefined;
        return lead === undefined || !alike(a, b) || !ALSO.test(after(b))
            ? []
            : [{ pair: [a, b], lead }];
    });
    const results = all.filter(isResult);
    const against = results.slice(1).flatMap((b, i): Found[] => {
        const a = results[i];
        const text = between(a, b);
        const compared =
            AGAINST.test(text) &&
            a.unit === b.unit &&
            (/，?\s*比/u.test(text) ? BY : DONE).test(after(b));
        // 接连和几个比时，只画一处会以偏概全
        const again =
            (i > 0 && AGAINST.test(between(results[i - 1], a))) ||
            results.slice(i + 2).some(({ unit }) => unit === b.unit);
        return compared && !again ? [{ pair: [a, b], lead: 0 }] : [];
    });
    return [...direct, ...against].sort(
        (one, other) => one.pair[0].from - other.pair[0].from,
    );
}

/** 一句话里画得出来的几对数 */
export function pairsIn(sentence: string): Pair[] {
    const all = quantitiesIn(sentence);
    const found = matched(sentence, all);
    const used = found.flatMap(({ pair }) => pair);
    if (found.length > MOST || new Set(used).size < used.length) return [];
    const ends = found.map(({ pair: [{ size: a }, { size: b }] }) =>
        a < b ? [a, b] : [b, a],
    );
    if (ends.every(([least, most]) => least > most * CLOSE)) return [];
    const tops = ends.map(([, most]) => most);
    const together =
        new Set(found.map(({ pair }) => pair[1].unit)).size < 2 &&
        Math.min(...tops) >= Math.max(...tops) * LEAST;
    const names = found.map(({ pair }) =>
        nameBefore(sentence.slice(0, pair[0].from)),
    );
    const { unit: common } = found[0].pair[1];
    const busy = all.filter((one) => isResult(one) && one.unit === common);
    const named = names.every(Boolean) && (found.length > 1 || busy.length > 2);
    return found.map(({ pair, lead }, i) => {
        const top = together ? Math.max(...tops) : tops[i];
        const { unit } = pair[1];
        const bar = ({ text, size }: Quantity): Bar => ({
            text: unit === "$" ? text : withUnit(text, unit),
            share: size / top,
        });
        return {
            name: named ? names[i] : "",
            bars: [bar(pair[0]), bar(pair[1])],
            lead,
        };
    });
}

/** 一句话，连同收尾的引号和跟在后面的角标；括号、引号里的句号不算到头 */
const SENTENCE =
    /(?:（[^（）]*）|“[^“”]*”|[^。！？])+(?:[。！？]+[”’）]*(?:\s*\[\d[^\]]*\])*|$)/gu;
const ESCAPED = /\\([\\`*_$<~])/g;
/** 正文里给成对的数留的位置，画在这里 */
export const PAIRS = "pairs";

/** 成对的数画在说到它们的那句话下面，这一段的后半接着排在图下 */
export const withPairs = (text: string): string =>
    text.replace(/^( *- )?(?!#)(.*)$/gmu, (_, mark = "", words: string) => {
        const indent = " ".repeat(mark.length);
        const parts = (words.match(SENTENCE) ?? []).map((sentence) => {
            const pairs = pairsIn(sentence.replace(ESCAPED, "$1"));
            return pairs.length
                ? [
                      sentence,
                      "",
                      `\`\`\`${PAIRS}`,
                      JSON.stringify(pairs),
                      "```",
                      "",
                      "",
                  ].join(`\n${indent}`)
                : sentence;
        });
        return mark + parts.join("");
    });
