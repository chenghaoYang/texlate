// 从 PDF 里读出一条文献，给没有重排稿的论文（多半是用户自己上传的 PDF）显示卡片。
//
// hyperref 把 `cite.<key>` 的落点抬高了大约一行：和落点一样高的是上一条的末行，它下面那行
// 才是这一条的首行（32 份样例 PDF 里都在首行上方 7 到 14 点）。从首行往下收，收到同一栏里
// 下一条的落点为止。

import { destPointOf, type PdfDocLike } from "./citations";

interface Line {
    x: number;
    y: number;
    size: number;
    end: number;
    text: string;
}

/** 坐标的误差 */
const SAME = 1.5;
/** 首行最多在落点下面这么远 */
const REACH = 40;
/** 同一栏里各行左边缘最多差这么多：文献都用悬挂缩进 */
const INDENT = 60;
/** 不知道下一条在哪里时，最多收这么多行 */
const MOST_LINES = 14;
const LABEL = /^\s*(\[[^\]]{1,60}\]|\d{1,3}\.(?=\s))\s*/;

type Items = { str: string; transform: number[]; width?: number }[];

/** 高度相同、紧接着的字是一行，上下标也算；隔得远的是另一栏 */
function linesOf(items: Items): Line[] {
    const lines: Line[] = [];
    for (const { str, transform, width = 0 } of items) {
        const [, , , scale, x, y] = transform;
        const last = lines.at(-1);
        if (
            last &&
            Math.abs(last.y - y) < Math.max(2.5, last.size / 2) &&
            x >= last.x &&
            x - last.end < 30
        ) {
            last.text += str;
            if (str.trim()) last.end = x + width;
        } else if (str.trim()) {
            const size = Math.abs(scale);
            lines.push({ x, y, size, end: x + width, text: str });
        }
    }
    return lines.sort((a, b) => b.y - a.y);
}

/** 行尾断开的词接回去 */
const joined = (lines: Line[]) =>
    lines
        .map((line) => line.text.trim())
        .reduce((all, next) =>
            /\p{L}-$/u.test(all) && /^\p{Ll}/u.test(next)
                ? all.slice(0, -1) + next
                : `${all} ${next}`,
        )
        .replace(/\s{2,}/g, " ");

const samePage = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);

/** 同一页同一栏里，下一条文献的落点有多高 */
async function nextEntry(
    doc: PdfDocLike,
    at: { ref: unknown; x: number | null; y: number },
): Promise<number | undefined> {
    const all = (await doc.getDestinations?.()) ?? new Map<string, unknown[]>();
    const below = [...all]
        .filter(([name]) => name.startsWith("cite."))
        .map(([, dest]) => destPointOf(dest))
        .filter(
            (one) =>
                one?.y != null &&
                one.y < at.y - SAME &&
                samePage(one.ref, at.ref) &&
                Math.abs((one.x ?? 0) - (at.x ?? 0)) < INDENT,
        )
        .map((one) => one!.y!);
    return below.length ? Math.max(...below) : undefined;
}

/** `label` 是印着的编号，作者年份式的文献表没有；读不出来时为空 */
export async function printedEntry(
    doc: PdfDocLike,
    name: string,
): Promise<{ label: string; text: string } | null> {
    try {
        const at = destPointOf(await doc.getDestination(name));
        if (at?.y == null) return null;
        const { ref, x, y } = { ...at, y: at.y };
        const page = await doc.getPage((await doc.getPageIndex(ref)) + 1);
        const { items } = await page.getTextContent();
        const lines = linesOf(items).filter(
            (line) =>
                line.y < y + SAME &&
                (x == null || (line.x > x - 5 && line.x < x + INDENT)),
        );

        // 少数 PDF 没有抬高落点，那时和落点一样高的就是首行：带编号，或者比下一行靠左
        let raised = true;
        const [first, second] = lines;
        if (first && Math.abs(first.y - y) <= SAME) {
            const plain = !second || !LABEL.test(second.text);
            raised =
                !!second &&
                !(plain && (LABEL.test(first.text) || first.x < second.x - 3));
            if (raised) lines.shift();
        }
        if (!lines.length || y - lines[0].y > REACH) return null;

        const next = await nextEntry(doc, { ref, x, y });
        const picked = [lines[0]];
        for (const line of lines.slice(1)) {
            const last = picked.at(-1)!;
            if (next != null) {
                if (line.y < next + (raised ? -SAME : SAME)) break;
            } else {
                const usual =
                    picked.length > 1 ? picked[0].y - picked[1].y : Infinity;
                if (last.y - line.y > usual * 1.7) break;
                if (LABEL.test(line.text)) break;
                if (line.x < picked[0].x - 3) break;
                if (picked.length === MOST_LINES) break;
            }
            picked.push(line);
        }
        const text = joined(picked);
        const label = LABEL.exec(text)?.[0] ?? "";
        return { label: label.trim(), text: text.slice(label.length) };
    } catch {
        // 换篇时文档会被关掉，正在读的页随之失败
        return null;
    }
}
