// 查找时怎样看一段文字：大小写、重音、全角半角、看不见的字符和断行先抹平，再记住抹平后的
// 每个字在原文的哪里。对照文件和重排的正文用同一套，在哪里查，算不算命中都一样。

export interface FindRules {
    caseSensitive?: boolean;
    entireWord?: boolean;
    matchDiacritics?: boolean;
}

/** 抹平后的一段文字：`text` 的第 i 个字来自原文的 [starts[i], ends[i]) */
export interface Folded {
    text: string;
    starts: number[];
    ends: number[];
}

/** 原文里的一处，[from, to) */
export interface Span {
    from: number;
    to: number;
}

/** 两段互不相干的文字之间放一个，命中不会跨过去；键盘上打不出这个字符 */
export const GAP = "\u0000";

/** 软连字符、零宽字符和变体选择符只管排版 */
const INVISIBLE = /[\ufe0e\ufe0f\u00ad\u200b-\u200d\u2060\ufeff]/;
const HYPHEN = /[-\u2010\u2011]/;
const SPACE = /\s/;
/** 跟在字母后面的附加符号。假名的浊点、印度系文字的元音不算，去掉就成了别的字 */
// eslint-disable-next-line no-misleading-character-class -- 要找的就是附加符号本身
const ACCENTS = /[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20f0]/g;
// eslint-disable-next-line no-misleading-character-class -- 同上
const ACCENT = new RegExp(`^${ACCENTS.source}`);
/** 附加符号，连同单独占一格的半角浊点，和前面的字合起来看 */
const JOINED = /^[\p{M}\uff9e\uff9f]/u;

const isHan = (code: number): boolean => code >= 0x3400 && code <= 0x9fff;
/** 全角的字母和数字，除了宽一些和半角的没有两样 */
const WIDE = /[\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/;

/** 汉字、假名和全角标点：旁边有没有空格都是一个意思 */
function isCjk(char: string): boolean {
    const c = char.charCodeAt(0);
    return (
        (c >= 0x3000 && c <= 0x30ff) ||
        isHan(c) ||
        (c >= 0xf900 && c <= 0xfaff) ||
        (c >= 0xff00 && c <= 0xffef && !WIDE.test(char))
    );
}

/** 从 `at` 开始的一个字，连同它的附加符号，到哪里为止 */
function charEnd(text: string, at: number): number {
    let end = at + ((text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1);
    for (;;) {
        const code = text.charCodeAt(end);
        if (!(code >= 0x300) || isHan(code) || !JOINED.test(text[end]))
            return end;
        end++;
    }
}

const known = new Map<string, string>();

/**
 * 一个字抹平后的样子，长短可能和原来不同：ﬁ 是两个字母，İ 的小写也是两个。全角换成半角，弯
 * 引号换成直的，与 PDF.js 的查找一致。
 */
function plainChar(char: string, rules: FindRules): string {
    const key = `${rules.caseSensitive ? 1 : 0}${rules.matchDiacritics ? 1 : 0}${char}`;
    let out = known.get(key);
    if (out !== undefined) return out;
    out = char.normalize("NFKC");
    if (!rules.matchDiacritics)
        out = out.normalize("NFD").replace(ACCENTS, "").normalize("NFC");
    if (!rules.caseSensitive) out = out.toLowerCase().replace(/ς/g, "σ");
    out = out
        .replace(/[\u2018-\u201b]/g, "'")
        .replace(/[\u201c-\u201f]/g, '"')
        .replace(HYPHEN, "-");
    known.set(key, out);
    return out;
}

/**
 * 抹平一段文字。行末的连字符和换行一起去掉，词拼回原样；汉字旁边的空白不算，其余的空白不管
 * 多长都当一个空格。
 */
export function fold(source: string, rules: FindRules = {}): Folded {
    const out: string[] = [];
    const starts: number[] = [];
    const ends: number[] = [];
    const put = (text: string, from: number, to: number) => {
        for (let i = 0; i < text.length; i++) {
            out.push(text[i]);
            starts.push(from);
            ends.push(to);
        }
    };
    const skip = (from: number, over: RegExp): number => {
        let at = from;
        while (
            at < source.length &&
            (over.test(source[at]) || INVISIBLE.test(source[at]))
        )
            at++;
        return at;
    };
    /** 上一个看得见的字；开头和隔断之后没有 */
    let last = "";
    let at = 0;
    while (at < source.length) {
        const char = source[at];
        const code = source.charCodeAt(at);
        const end = charEnd(source, at);
        // 字母、数字和汉字占了绝大多数，一眼就能认出来，不用逐条规则去试
        const latin = code >= 0x30 && code < 0x80;
        if ((latin || isHan(code)) && end === at + 1) {
            const kept = !latin || rules.caseSensitive;
            put(kept ? char : char.toLowerCase(), at, end);
            last = char;
            at = end;
            continue;
        }
        if (INVISIBLE.test(char)) {
            at++;
            continue;
        }
        if (char === GAP) {
            put(GAP, at, at + 1);
            last = "";
            at++;
            continue;
        }
        if (SPACE.test(char)) {
            const after = skip(at, SPACE);
            const next = source[after] ?? GAP;
            if (last && next !== GAP && !isCjk(last) && !isCjk(next)) {
                put(" ", at, after);
                last = " ";
            }
            at = after;
            continue;
        }
        if (HYPHEN.test(char)) {
            const after = skip(at + 1, SPACE);
            if (/[\r\n]/.test(source.slice(at + 1, after))) {
                at = after;
                continue;
            }
        }
        put(plainChar(source.slice(at, end), rules), at, end);
        last = char;
        at = end;
    }
    return { text: out.join(""), starts, ends };
}

/** 词与词之间不写空格的文字 */
const UNSPACED =
    "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー\\p{Script=Thai}";
const TAIL = new RegExp(`(?![${UNSPACED}])[\\p{L}\\p{N}\\p{M}_]$`, "u");
const HEAD = new RegExp(`^(?![${UNSPACED}])[\\p{L}\\p{N}\\p{M}_]`, "u");

/** 在抹平的文字里找，命中处按先后给出，互不重叠；`most` 是最多要几处 */
export type Matcher = (folded: Folded, most?: number) => Span[];

/**
 * 准备好要找的词；只有空白时没有。
 *
 * 「全词」只管写空格的文字：查 RL 不要 URL，可「RL方法」算，汉字挨着字母就是词的边界。汉字
 * 之间没有边界可认，查「注意力」照样能找到「自注意力」，漏掉比多找到更糟。
 */
export function matcherOf(
    query: string,
    rules: FindRules,
): Matcher | undefined {
    const wanted = fold(query.replaceAll(GAP, " "), rules).text;
    if (!wanted) return;
    const [opens, closes] = [HEAD.test(wanted), TAIL.test(wanted)];
    const fits = (text: string, at: number, end: number): boolean => {
        // 要分清重音时，「e」不该停在「e」和它的附加符号中间
        if (rules.matchDiacritics && ACCENT.test(text.charAt(end)))
            return false;
        if (!rules.entireWord) return true;
        const before = text.slice(Math.max(at - 2, 0), at);
        const after = text.slice(end, end + 2);
        return !(opens && TAIL.test(before)) && !(closes && HEAD.test(after));
    };
    return ({ text, starts, ends }, most = Infinity) => {
        const spans: Span[] = [];
        let at = text.indexOf(wanted);
        while (at >= 0 && spans.length < most) {
            const end = at + wanted.length;
            const [from, to] = [starts[at], ends[end - 1]];
            // 「…」抹平后是三个点，查一个点只算一处
            const again = from < (spans.at(-1)?.to ?? 0);
            const fit = !again && fits(text, at, end);
            if (fit) spans.push({ from, to });
            at = text.indexOf(wanted, fit ? end : at + 1);
        }
        return spans;
    };
}
