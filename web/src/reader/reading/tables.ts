// 表格：三条横线，数字列右对齐，比版面宽时在自己的框里横着滑。

import type { DocBlock, DocInline } from "../../api/client";
import { wrap } from "../../text/typeset";
import { el } from "./dom";
import { fill, plain, type Lang, type Tables } from "./inline";

type Table = Extract<DocBlock, { type: "table" }>;
type Cell = Table["rows"][number]["cells"][number];

/* 公式的源码比印出来的长得多，认数字、量长短都要先还原：管字体的命令不占地方，
   运算和箭头是一个符号，其余命令（希腊字母之类）当一个字母看。 */
const STYLE = /\\(?:text|math|bold|under|over|bm|bf|rm)[a-z]*|\\[,;:!]/gi;
const SIGN =
    /\\(?:pm|mp|times|cdot|sim|approx|[lg]eq?|ll|gg|to|ast|d?dagger|infty|checkmark|[a-z]*arrow)(?![a-z])/gi;
const printed = (parts: readonly DocInline[]): string =>
    plain(parts)
        .replace(STYLE, "")
        .replace(SIGN, "·")
        .replace(/\\[a-z]+/gi, "x")
        .replace(/[\\{}$_^]/g, "")
        .trim();

/** 有数字，除了紧跟着的单位没有别的字母：百分比、误差、前后对比都算 */
const UNIT = /(?<=\d\s?)(?:[KMBGTkmsx]|ms|GB|MB|pp)(?!\p{L})/gu;
const isNumber = (text: string): boolean =>
    /\d/.test(text) && !/\p{L}/u.test(text.replace(UNIT, ""));
/** 空格子、横杠和对错号不表态 */
const BLANK = /^[\s–—−\-/✓✗✔✘×·]*$/u;
const NUMERIC_SHARE = 0.7;

/** 每一格落在第几列，要算上面几行向下合并过来的 */
function place(rows: Table["rows"]): Map<Cell, number> {
    const at = new Map<Cell, number>();
    const taken: number[] = [];
    for (const row of rows) {
        let column = 0;
        for (const cell of row.cells) {
            while (taken[column] > 0) taken[column++]--;
            at.set(cell, column);
            for (let i = cell.span ?? 1; i > 0; i--)
                taken[column++] = (cell.rows ?? 1) - 1;
        }
        while (column < taken.length) {
            if (taken[column] > 0) taken[column]--;
            column++;
        }
    }
    return at;
}

/** 大半是数字的列 */
function numericColumns(table: Table, at: Map<Cell, number>): Set<number> {
    const seen: { numbers: number; total: number }[] = [];
    for (const row of table.rows.slice(table.head))
        for (const cell of row.cells) {
            if ((cell.span ?? 1) > 1) continue;
            const text = printed(cell.en ?? []);
            if (BLANK.test(text)) continue;
            const column = (seen[at.get(cell)!] ??= { numbers: 0, total: 0 });
            column.total++;
            if (isNumber(text)) column.numbers++;
        }
    return new Set(
        [...seen.entries()]
            .filter(([, c]) => c && c.numbers >= c.total * NUMERIC_SHARE)
            .map(([column]) => column),
    );
}

/** 汉字算两格，字母算一格；不超过这么多的格子尽量不折行，模型名不会从连字符处断开 */
const SHORT = 20;
const cells = (text: string): number =>
    text.length + (text.match(/\p{Script=Han}/gu)?.length ?? 0);

const BRACKETED = /（[^（）]+）/g;

const ALIGN = { l: "start", c: "center", r: "end" } as const;

export function table(block: Table, tables: Tables): HTMLElement {
    const at = place(block.rows);
    const numeric = numericColumns(block, at);
    const body = el("table");
    const parts = [el("thead"), el("tbody")];
    block.rows.forEach((row, index) => {
        const head = index < block.head;
        const line = el("tr");
        if (row.rule && index && index !== block.head) line.className = "rule";
        if (row.tint) line.classList.add("tint");
        for (const cell of row.cells) {
            const column = at.get(cell)!;
            const span = cell.span ?? 1;
            const box = el(head ? "th" : "td");
            if (span > 1) box.colSpan = span;
            if ((cell.rows ?? 1) > 1) box.rowSpan = cell.rows!;
            if (cell.tint) box.classList.add("tint");
            if (!column) box.classList.add("first");
            const text = printed(cell.zh ?? cell.en ?? []);
            if (isNumber(text)) box.classList.add("number");
            else if (cells(text) <= SHORT) box.classList.add("short");
            const align = cell.align ?? block.align[column] ?? "l";
            // 横跨几列的表头居中，数字列连同表头靠右
            box.style.textAlign =
                numeric.has(column) && span === 1 ? "end" : ALIGN[align];
            if (row.under?.some(([a, b]) => a <= column && column <= b))
                box.classList.add("under");
            // 先放进格子再写：格子里的公式断行的规矩和正文不同
            const write = (
                parts: DocInline[],
                lang: Lang,
                seq?: number | null,
            ) => {
                const side = el("span");
                box.append(side);
                fill(side, parts, lang, tables, seq);
            };
            if (cell.zh) {
                box.classList.add("read-pair");
                write(cell.zh, "zh", cell.seq);
                write(cell.en ?? [], "en", cell.seq);
            } else if (cell.en) write(cell.en, "en");
            // 收紧的表按词换行，WebKit 会在左括号后面断开
            if (box.matches(".short")) wrap(box, BRACKETED, () => "glue");
            line.append(box);
        }
        parts[head ? 0 : 1].append(line);
    });
    for (const part of parts) if (part.childElementCount) body.append(part);
    const frame = el("div", "read-frame", body);
    frame.tabIndex = 0;
    return frame;
}
