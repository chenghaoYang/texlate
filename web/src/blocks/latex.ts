// 在公式里给每个符号套上类名，指到符号时公式与含义列表才能一起亮。

const TOKEN = /\\[a-zA-Z]+\*?|\\[\s\S]|\s+|[\s\S]/g;
/** 这些命令的参数是文字或名字，不是数学符号 */
const TEXTUAL =
    /^\\(?:text\w*|mathrm|operatorname\*?|mbox|hbox|label|tag\*?|ref|begin|end|color|textcolor|html\w+|href|url)$/;
/** 单独套起来会改变上下标位置的大算符 */
const OPERATOR =
    /^\\(?:sum|prod|coprod|int|oint|iint|bigcup|bigcap|lim|max|min|sup|inf|arg\w*|limits|nolimits)$/;
const RISKY = /^(?:&|\\\\|\\left|\\right|\\middle|\\begin|\\end|\\hline)$/;

interface Piece {
    text: string;
    /** 在文字类命令的参数里，不参与匹配 */
    quiet: boolean;
}

export const tokens = (latex: string): string[] =>
    (latex.match(TOKEN) ?? []).filter((token) => token.trim() || token === " ");

function pieces(latex: string): Piece[] {
    const out: Piece[] = [];
    let quiet = 0; // 处在几层文字参数里
    let pending = false; // 下一个花括号是文字参数的开头
    const stack: boolean[] = [];
    for (const text of latex.match(TOKEN) ?? []) {
        const blank = !text.trim();
        if (text === "{") {
            stack.push(pending);
            if (pending) quiet++;
            pending = false;
        }
        out.push({ text, quiet: quiet > 0 || TEXTUAL.test(text) });
        if (text === "}" && stack.pop()) quiet--;
        if (TEXTUAL.test(text)) pending = true;
        else if (!blank && text !== "{") pending = false;
    }
    return out;
}

const balanced = (list: string[]) => {
    let depth = 0;
    for (const token of list) {
        if (token === "{") depth++;
        if (token === "}" && --depth < 0) return false;
    }
    return depth === 0;
};

/**
 * 给公式里的每个符号套上 `bk-t<序号>`。长的符号先认，免得 L 抢走 L_\infty；
 * 单个字母后面紧跟下标时是另一个符号，只有找不到别的位置才用它。
 */
export function markTerms(latex: string, symbols: readonly string[]): string {
    const source = pieces(latex);
    const owner: (number | undefined)[] = source.map(() => undefined);
    const opens = new Map<number, number>();
    const closes = new Set<number>();
    const wanted = symbols
        .map((symbol, index) => ({
            index,
            list: (symbol.match(TOKEN) ?? []).filter((token) => token.trim()),
        }))
        .filter(
            ({ list }) =>
                list.length > 0 &&
                balanced(list) &&
                !list.some((token) => RISKY.test(token)) &&
                !OPERATOR.test(list[0]) &&
                !/^[_^}]$/.test(list[0]),
        )
        .sort((a, b) => b.list.length - a.list.length);

    for (const { index, list } of wanted) {
        const hits: { from: number; to: number; partial: boolean }[] = [];
        for (let from = 0; from < source.length; from++) {
            let at = from;
            let taken = 0;
            while (at < source.length && taken < list.length) {
                const piece = source[at];
                if (taken && !piece.text.trim()) {
                    at++;
                    continue;
                }
                if (
                    piece.quiet ||
                    owner[at] !== undefined ||
                    piece.text !== list[taken]
                )
                    break;
                taken++;
                at++;
            }
            if (taken < list.length) continue;
            let next = at;
            while (source[next] && !source[next].text.trim()) next++;
            hits.push({
                from,
                to: at - 1,
                partial: source[next]?.text === "_" && !list.includes("_"),
            });
        }
        const whole = hits.filter((hit) => !hit.partial);
        for (const { from, to } of whole.length ? whole : hits) {
            if (opens.has(from)) continue;
            for (let at = from; at <= to; at++) owner[at] = index;
            opens.set(from, index);
            closes.add(to);
        }
    }
    return source
        .map(
            ({ text }, at) =>
                (opens.has(at) ? `{\\htmlClass{bk-t${opens.get(at)}}{` : "") +
                text +
                (closes.has(at) ? "}}" : ""),
        )
        .join("");
}
