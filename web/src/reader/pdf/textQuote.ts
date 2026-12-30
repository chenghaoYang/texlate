// 在 PDF 一页的文字里找一句话，再算出它盖住哪几行。译文重新排版后页码和行都会变，
// 高亮靠原来的字找回位置。

import type { TextContent } from "pdfjs-dist/types/src/display/api";

/** 连着的一段字：起笔处、宽和字号，都是 PDF 的页面坐标 */
interface Run {
    str: string;
    x: number;
    y: number;
    width: number;
    size: number;
    font: string;
}

export interface PageText {
    /** 一页的字，按 `squash` 收过 */
    text: string;
    runs: Run[];
    /** `text` 里每个字在哪一段、从段里的第几个写起 */
    spots: [run: number, at: number][];
}

export interface Quote {
    text: string;
    before: string;
    after: string;
}

export interface Hit {
    /** 在 `PageText.text` 里从第几个字起 */
    at: number;
    /** 前后文对得上几个字 */
    agree: number;
}

/** 一行字占的地方，以字号计：基线以上和以下各多少 */
const ABOVE = 0.88;
const BELOW = 0.22;
/** 同一行里隔着这么宽的空还算连着，以字号计；公式两边常有小空 */
const GAP = 2;
/** 前后各记这么多字，足够认出是哪一处 */
const CONTEXT = 24;

/** 只留下字：换行处的空白和连字符，重新排版后都会变 */
export const squash = (text: string): string =>
    text.normalize("NFKD").replace(/[\s\u00ad\u2010\u2011-]+/g, "");

export function readPage({ items, styles }: TextContent): PageText {
    const page: PageText = { text: "", runs: [], spots: [] };
    for (const item of items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const [, slant, , , x, y] = item.transform as number[];
        const size = Math.hypot(
            item.transform[2] as number,
            item.transform[3] as number,
        );
        // 竖着的字是页边的 arXiv 编号，不在正文里
        if (Math.abs(slant) > 0.1 * size) continue;
        const run =
            page.runs.push({
                str: item.str,
                x,
                y,
                width: item.width,
                size,
                font: styles[item.fontName]?.fontFamily ?? "serif",
            }) - 1;
        let at = 0;
        for (const char of item.str) {
            for (const said of squash(char)) {
                page.text += said;
                page.spots.push([run, at]);
            }
            at += char.length;
        }
    }
    return page;
}

/** 两串从头数起有几个字相同 */
const shared = (one: string, two: string): number => {
    let n = 0;
    while (n < one.length && one[n] === two[n]) n += 1;
    return n;
};
const reversed = (text: string): string => [...text].reverse().join("");

/** 这句话在一页里的每一处 */
export function findQuote(page: PageText, quote: Quote): Hit[] {
    const want = squash(quote.text);
    const before = reversed(squash(quote.before));
    const after = squash(quote.after);
    const hits: Hit[] = [];
    if (!want) return hits;
    let at = page.text.indexOf(want);
    while (at >= 0) {
        const lead = page.text.slice(Math.max(0, at - before.length), at);
        const rest = page.text.slice(at + want.length);
        hits.push({
            at,
            agree: shared(before, reversed(lead)) + shared(after, rest),
        });
        at = page.text.indexOf(want, at + 1);
    }
    return hits;
}

/** 这一处前后各几个字，留着以后认 */
export const around = (page: PageText, at: number, length: number) => ({
    before: page.text.slice(Math.max(0, at - CONTEXT), at),
    after: page.text.slice(at + length, at + length + CONTEXT),
});

let pen: CanvasRenderingContext2D | null | undefined;

/** 一串字的宽，只用来分配一段里各字占多少，单位无所谓 */
function widthOf(text: string, font: string): number {
    if (pen === undefined)
        pen = document.createElement("canvas").getContext("2d") ?? null;
    if (pen) {
        pen.font = `100px ${font}`;
        return pen.measureText(text).width;
    }
    let width = 0;
    for (const char of text) width += char > "\u2e7f" ? 1 : 0.5;
    return width;
}

/** 从第 `at` 个字起的 `length` 个字盖住的地方，一行四个数：左、下、右、上 */
export function boxesOf(page: PageText, at: number, length: number): number[] {
    const first = page.spots[at];
    const last = page.spots[at + length - 1];
    const lines: number[][] = [];
    for (let i = first[0]; i <= last[0]; i++) {
        const { str, x, y, width, size, font } = page.runs[i];
        const from = i === first[0] ? first[1] : 0;
        const to = i === last[0] ? last[1] + 1 : str.length;
        const whole = widthOf(str, font) || 1;
        const edge = (end: number) =>
            x + (width * widthOf(str.slice(0, end), font)) / whole;
        const box = [edge(from), y - BELOW * size, edge(to), y + ABOVE * size];
        const line = lines.at(-1);
        // 上下标和正文高低不同，和这一行有交叠、又紧接在后面的就算同一行
        const beside =
            line &&
            box[1] < line[3] &&
            box[3] > line[1] &&
            box[0] > line[2] - size &&
            box[0] < line[2] + GAP * size;
        if (!beside) {
            lines.push(box);
            continue;
        }
        line[1] = Math.min(line[1], box[1]);
        line[2] = Math.max(line[2], box[2]);
        line[3] = Math.max(line[3], box[3]);
    }
    // 行与行不交叠：重叠的地方颜色会更深，存进 PDF 时还会漏空
    lines.forEach((line, i) => {
        const above = lines[i - 1];
        if (!above || line[3] <= above[1] || line[1] >= above[1]) return;
        line[3] = above[1] = (line[3] + above[1]) / 2;
    });
    return lines.flat();
}
