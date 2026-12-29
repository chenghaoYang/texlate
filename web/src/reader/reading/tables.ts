// 表格：三条横线，数字列右对齐，比版面宽时在自己的框里横着滑。

import type { DocBlock } from "../../api/client";
import { el } from "./dom";
import { fill, plain, type Tables } from "./inline";

type Table = Extract<DocBlock, { type: "table" }>;
type Cell = Table["rows"][number]["cells"][number];

/** 数字、百分比、带误差或箭头的结果；空格子和横杠不表态 */
const NUMBER =
    /^[^\p{L}\d]*\d[\d.,:/×x%‰±()\s−–+*†‡↑↓-]*(?:[KMBGTks]|ms|GB|MB)?$/u;
const BLANK = /^[\s–—−\-/✓✗✔✘×]*$/u;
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
            const text = plain(cell.en ?? []).replace(/\\[a-z]+|[{}$_^]/gi, "");
            if (BLANK.test(text)) continue;
            const column = (seen[at.get(cell)!] ??= { numbers: 0, total: 0 });
            column.total++;
            if (NUMBER.test(text.trim())) column.numbers++;
        }
    return new Set(
        [...seen.entries()]
            .filter(([, c]) => c && c.numbers >= c.total * NUMERIC_SHARE)
            .map(([column]) => column),
    );
}

/** 汉字算两格，字母算一格；不超过这么多的格子不折行，模型名不会从连字符处断开 */
const SHORT = 20;
const cells = (text: string): number =>
    text.length + (text.match(/\p{Script=Han}/gu)?.length ?? 0);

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
            if (cells(plain(cell.zh ?? cell.en ?? [])) <= SHORT)
                box.classList.add("short");
            const align = cell.align ?? block.align[column] ?? "l";
            // 横跨几列的表头居中，数字列连同表头靠右
            box.style.textAlign =
                numeric.has(column) && span === 1 ? "end" : ALIGN[align];
            if (row.under?.some(([a, b]) => a <= column && column <= b))
                box.classList.add("under");
            if (cell.zh) {
                box.classList.add("read-pair");
                box.append(
                    fill(el("span"), cell.zh, "zh", tables, cell.seq),
                    fill(el("span"), cell.en ?? [], "en", tables, cell.seq),
                );
            } else if (cell.en)
                box.append(fill(el("span"), cell.en, "en", tables));
            line.append(box);
        }
        parts[head ? 0 : 1].append(line);
    });
    for (const part of parts) if (part.childElementCount) body.append(part);
    const frame = el("div", "read-frame", body);
    frame.tabIndex = 0;
    return frame;
}
