// 对照表的内容：每一格写什么、哪几列是数值、出处标在哪里。排法见 grid.ts。

import { createMemo, type Accessor } from "solid-js";
import type { Cite, TableBlock } from "../api/client";
import {
    doubtOf,
    mismatched,
    sourcing,
    type About,
    type Doubt,
    type Sourcing,
} from "./backing";
import { chipWidth } from "./Cite";
import { useBlocks, type Naming } from "./context";
import {
    figures,
    gridOf,
    ICON,
    isBlank,
    numeric,
    winners,
    type Grid,
} from "./grid";
import { bare } from "./naming";
import { textWidth } from "./plot";
import { s } from "./strings";
import type { DataTable } from "./tables";

type Row = TableBlock["rows"][number];
type Cell = Row["cells"][number];
export type Column = TableBlock["columns"][number];

const MARKS = { yes: s.yes, partial: s.partial, no: s.no };
export const markOf = (cell: Cell | undefined): string =>
    cell?.mark ? MARKS[cell.mark] : "";

/** 出处标签旁边已经写着列名和行名 */
const besides = ({ label, paper }: Column, row: Row): Naming => ({
    of: paper,
    beside: [label, row.label],
});

/** 数值格的出处怎样摆；全出自同一页时只在表下写一处 */
export const sourcesIn = ({ rows, columns }: TableBlock): Sourcing =>
    sourcing(
        rows.flatMap(({ cells }) =>
            cells
                .slice(0, columns.length)
                .flatMap(({ text, cite }) =>
                    numeric(text) === undefined ? [] : [cite],
                ),
        ),
    );

/** 这一格的出处替什么作证：数值格是那个数，文字格是那句话 */
export const aboutOf = (text: string): About | undefined =>
    numeric(text) === undefined ? undefined : "number";

/** 整张表写成文字；cited 给一格的出处写几个字，接在这一格后面 */
export function gridTable(
    { rows, columns }: TableBlock,
    cited: (cell: Cell, naming: Naming) => string = () => "",
): DataTable {
    const labelled = rows.some(({ label }) => label);
    return {
        columns: [
            ...(labelled ? [""] : []),
            ...columns.map(({ label }) => bare(label)),
        ],
        rows: rows.map((row) => [
            ...(labelled ? [bare(row.label)] : []),
            ...columns.map((column, x) => {
                const cell = row.cells[x];
                const said = [markOf(cell), cell?.text];
                return (
                    (said.filter(Boolean).join(s.pause) || s.unknown) +
                    (cell ? cited(cell, besides(column, row)) : "")
                );
            }),
        ]),
    };
}

/** 一段里最多并排写几篇；再多就改成一列一段 */
const SIDE_BY_SIDE = 3;

export interface Sheet {
    rows: Accessor<Row[]>;
    columns: Accessor<Column[]>;
    cell(x: number, y: number): Cell | undefined;
    labelled: Accessor<boolean>;
    /** 这一列是不是数值；数值右对齐，不折行 */
    numeric(x: number): boolean;
    align(x: number): Column["align"];
    best(x: number, y: number): boolean;
    /** 标在这一格的出处；没找到出处的数值另画虚线，不在这里 */
    cite(x: number, y: number): Cite | undefined;
    /** 各列各格的数有什么疑问 */
    doubts: Accessor<(Doubt | undefined)[][]>;
    /** 出处标签旁边已经写着什么 */
    naming(x: number, y: number): Naming;
    common: Accessor<Cite[] | undefined>;
    /** 数值列里给标签另留的一栏有多宽，数字才能上下对齐 */
    slot(x: number): number;
    grid: Accessor<Grid>;
    /** 改成一段一段时，按列分段 */
    turned: Accessor<boolean>;
}

export function createSheet(
    block: Accessor<TableBlock>,
    width: Accessor<number>,
): Sheet {
    const blocks = useBlocks();
    const named = <T extends { label: string }>(list: readonly T[]): T[] =>
        list.map((item) => ({ ...item, label: bare(item.label) }));
    const rows = createMemo(() => named(block().rows));
    const columns = createMemo(() => named(block().columns));
    const cell = (x: number, y: number): Cell | undefined => rows()[y].cells[x];
    const down = <T>(read: (y: number) => T): T[] =>
        rows().map((_, y) => read(y));
    const isNumber = (x: number, y: number) =>
        numeric(cell(x, y)?.text ?? "") !== undefined;

    const labelled = () => rows().some((row) => row.label);
    const best = createMemo(() => winners(block()));
    const numbers = createMemo(() =>
        columns().map((_, x) => {
            // 空着的和画了横线的说明不了这一列写的是什么
            const written = down((y) => y).filter((y) => {
                const { mark = "", text = "" } = cell(x, y) ?? {};
                return mark || !isBlank(text);
            });
            const hits = written.filter((y) => figures(cell(x, y)!.text));
            return hits.length > written.length / 2;
        }),
    );
    const sources = createMemo(() => sourcesIn(block()));
    const common = () => sources().common;
    const cite = (x: number, y: number) => {
        const own = cell(x, y)?.cite;
        if (!own || common()?.includes(own)) return undefined;
        return own.found || !isNumber(x, y) ? own : undefined;
    };
    const doubts = createMemo(() =>
        columns().map((_, x) =>
            down((y): Doubt | undefined => {
                const { cite = null } = cell(x, y) ?? {};
                if (isNumber(x, y)) return doubtOf(cite, sources().some);
                return cite && mismatched({ cites: [cite] })
                    ? "mismatch"
                    : undefined;
            }),
        ),
    );
    const naming = (x: number, y: number) => besides(columns()[x], rows()[y]);
    /** 每格的标签占多宽 */
    const chips = createMemo(() =>
        columns().map((_, x) =>
            down((y) => {
                const own = cite(x, y);
                return own ? chipWidth(blocks(), own, naming(x, y)) : 0;
            }),
        ),
    );
    const slot = (x: number) => (numbers()[x] ? Math.max(0, ...chips()[x]) : 0);
    const extra = (x: number, y: number) => {
        const { mark = "", text = "" } = cell(x, y) ?? {};
        const icon = mark ? ICON : 0;
        const word = mark && !text ? textWidth(markOf(cell(x, y)), 14) : 0;
        return icon + word + (slot(x) || chips()[x][y]);
    };
    const grid = createMemo(() =>
        gridOf(
            rows().map((row) => row.label),
            columns().map(({ label }, x) => ({
                name: label,
                numeric: numbers()[x],
                slot: slot(x),
                cells: down((y) => ({
                    text: cell(x, y)?.text ?? "",
                    extra: extra(x, y),
                })),
            })),
            width(),
        ),
    );
    return {
        rows,
        columns,
        cell,
        labelled,
        numeric: (x) => numbers()[x],
        align: (x) =>
            columns()[x].align === "left" && numbers()[x]
                ? "right"
                : columns()[x].align,
        best: (x, y) => best().has(`${y}:${x}`),
        cite,
        doubts,
        naming,
        common,
        slot,
        grid,
        turned: () =>
            columns().length > SIDE_BY_SIDE &&
            (columns().length > rows().length ||
                columns().some((column) => column.paper)),
    };
}
