// 标签文字：先在画布上量好宽度、断好行，再写进页面。标签有多大事先就知道，
// 避让不必反复读取页面尺寸。

import { tidySpaces, titleWords } from "../../text/typeset";

export interface Block {
    lines: string[];
    width: number;
}

const HAN = /\p{Script=Han}/u;
const SEAM =
    /\p{Script=Han}(?=[\p{Script=Latin}\p{Nd}])|[\p{Script=Latin}\p{Nd}](?=\p{Script=Han})/gu;
/** 中西文之间由 text-autospace 加的空隙，画布量不到，按八分之一字宽补上 */
const SEAM_EM = 0.125;

let ruler: CanvasRenderingContext2D | null | undefined;
/** 键里写着字体，换了字体不会用错；离开再回来不必重新量 */
const cache = new Map<string, Block>();
/** 同一个词在许多题目里出现，量一次就够 */
const words = new Map<string, number>();

function widthOf(text: string, font: string): number {
    ruler ??= document.createElement("canvas").getContext("2d");
    const size = Number(/([\d.]+)px/.exec(font)?.[1] ?? 12);
    // 测试环境没有画布，按汉字一格、字母半格估算
    if (!ruler)
        return [...text].reduce(
            (sum, char) => sum + size * (HAN.test(char) ? 1 : 0.55),
            0,
        );
    ruler.font = font;
    return (
        ruler.measureText(text).width +
        (text.match(SEAM)?.length ?? 0) * size * SEAM_EM
    );
}
const wordWidth = (word: string, font: string): number => {
    const id = `${font}|${word}`;
    let width = words.get(id);
    if (width === undefined) words.set(id, (width = widthOf(word, font)));
    return width;
};

/** 可以断行的位置：中文按词，西文按空格 */
const pieces = (text: string): string[] =>
    titleWords(tidySpaces(text)).flatMap((word) => word.split(/(?<=\s)/));

/** 逐行排满；最后一行收下剩余的全部 */
function wrap(
    parts: readonly string[],
    font: string,
    room: number,
    rows: number,
): string[] {
    const lines: string[] = [];
    let line = "";
    let width = 0;
    for (const part of parts) {
        const wide = width + wordWidth(part.trimEnd(), font);
        if (line && wide > room && lines.length < rows - 1) {
            lines.push(line.trimEnd());
            line = "";
            width = 0;
        }
        line += part;
        width += wordWidth(part, font);
    }
    lines.push(line.trimEnd());
    return lines;
}

/** 从末尾一个词一个词地去掉，直到连省略号也放得下；只剩一个长词时才在词里截断 */
function cut(line: string, font: string, room: number): string {
    const fits = (text: string) => widthOf(`${text}…`, font) <= room;
    const words = pieces(line);
    while (words.length > 1 && !fits(words.join("").trimEnd())) words.pop();
    let rest = words.join("").replace(/[\s，、；：,;:]+$/, "");
    while (rest && !fits(rest)) rest = rest.slice(0, -1).trimEnd();
    return `${rest}…`;
}

/** 断成不超过 rows 行，放不下的以省略号收尾；放得下时各行长短相近 */
export function breakLines(
    text: string,
    font: string,
    room: number,
    rows: number,
): Block {
    const id = `${font}|${room}|${rows}|${text}`;
    const known = cache.get(id);
    if (known) return known;
    const parts = pieces(text);
    let lines = wrap(parts, font, room, rows);
    const last = lines.pop()!;
    if (widthOf(last, font) > room) lines.push(cut(last, font, room));
    else {
        lines.push(last);
        // 收窄行宽，直到再窄就要多出一行
        let low = room / 2;
        let high = room;
        for (let i = 0; i < 5 && lines.length > 1; i++) {
            const middle = (low + high) / 2;
            const next = wrap(parts, font, middle, rows + 1);
            if (next.length > lines.length) low = middle;
            else {
                high = middle;
                lines = next;
            }
        }
    }
    // 断在间隔号那里的，不留下它
    lines = lines.map((line) => line.replace(/^· | ·$/g, ""));
    const block = {
        lines,
        width: Math.ceil(Math.max(...lines.map((l) => widthOf(l, font)))),
    };
    cache.set(id, block);
    return block;
}
