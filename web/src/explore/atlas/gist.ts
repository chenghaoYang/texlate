// 摘要里先看哪一句：说自己做了什么的那句。其余的由读者点开再看。

const HAN = /\p{Script=Han}/u;

/** 「本文提出……」「We introduce ……」 */
const CLAIM =
    /(?:本文|本工作|该文|该研究|本研究|我们|作者|论文)[^。；]{0,18}?(?:提出|介绍|引入|设计|构建|发布|推出|给出|开发|证明|发现|研究)|\b(?:we|this (?:paper|work|report|article|study))\b[^.;]{0,60}?\b(?:propose|introduce|present|develop|design|release|build|describe|show|prove|find|study|investigate)/i;

function sentences(text: string): string[] {
    // ss=standard：et al.、e.g. 之后不断句
    const locale = HAN.test(text) ? "zh" : "en-u-ss-standard";
    const parts = new Intl.Segmenter(locale, { granularity: "sentence" });
    return Array.from(parts.segment(text), ({ segment }) =>
        segment.trim(),
    ).filter(Boolean);
}

/** 一句话贡献，以及是不是还有别的没说 */
export function gistOf(text: string): { line: string; more: boolean } {
    const list = sentences(text.replace(/\s+/g, " ").trim());
    const line = list.find((one) => CLAIM.test(one)) ?? list[0] ?? "";
    return { line, more: list.length > 1 };
}
