// 图背后的数据写成一张表。切到数据表、复制数据和复制全文都用它，三处的数因此一致。

import type {
    BarsBlock,
    Cite,
    ExplorerBlock,
    FlowBlock,
    HeatmapBlock,
    LinesBlock,
    ScatterBlock,
} from "../api/client";
import { horizontal } from "./axis";
import { sourcing } from "./backing";
import { bare } from "./naming";
import { areYears, decimals, num, withUnit } from "./numbers";
import {
    acrossOf,
    modelOf,
    show,
    snap,
    tidy,
    valueAt,
    type Values,
} from "./params";
import { distinct } from "./plot";
import { s } from "./strings";

/** 一行的数和它们的出处 */
export interface RowSource {
    cite: Cite | null;
    says: string;
}

export interface DataTable {
    columns: string[];
    rows: string[][];
    /** 每行的数各自出自哪里；都出自一处的写在图下，这里就没有 */
    sources?: RowSource[];
}

const apart = (sources: RowSource[]): RowSource[] | undefined => {
    const { common, some } = sourcing(sources.map(({ cite }) => cite));
    return some && !common ? sources : undefined;
};

/** 没有值的格子 */
const NONE = "—";

export function barsTable({ items, unit }: BarsBlock): DataTable {
    const digits = decimals(items.map(({ value }) => value));
    const groups = distinct(items.map(({ group }) => bare(group)));
    const named = groups.length > 1;
    const bars = groups.flatMap((name) =>
        items.filter(({ group }) => bare(group) === name),
    );
    return {
        columns: [...(named ? [s.group] : []), s.name, unit || s.value],
        rows: bars.map(({ group, label, value }) => [
            ...(named ? [bare(group)] : []),
            bare(label),
            num(value, digits),
        ]),
        sources: apart(
            bars.map(({ cite, value }) => ({ cite, says: `${value}` })),
        ),
    };
}

/** 每个横坐标一行。同一处给了几个值就占几行 */
export function linesTable(block: LinesBlock): DataTable {
    const { series, x_label } = block;
    const digits = decimals(
        series.flatMap(({ points }) => points.map(({ y }) => y)),
    );
    return {
        columns: [x_label || "x", ...series.map(({ name }) => name)],
        rows: horizontal(block).stops.flatMap(({ key, label }) => {
            const values = series.map(({ points }) =>
                points.flatMap(({ x, y }) =>
                    String(x) === key ? [num(y, digits)] : [],
                ),
            );
            const rows = Math.max(...values.map((list) => list.length));
            return Array.from({ length: rows }, (_, i) => [
                label,
                ...values.map((list) => list[i] ?? NONE),
            ]);
        }),
    };
}

export function scatterTable(block: ScatterBlock): DataTable {
    const { points, x_label, y_label } = block;
    const [xs, ys] = [points.map(({ x }) => x), points.map(({ y }) => y)];
    const [across, up] = [decimals(xs), decimals(ys)];
    const calendar = areYears(xs);
    return {
        columns: [s.name, x_label, y_label],
        rows: points.map(({ label, x, y }) => [
            label,
            calendar ? String(x) : num(x, across),
            num(y, up),
        ]),
        sources: apart(
            points.map(({ cite, x, y }) => ({ cite, says: `${x} ${y}` })),
        ),
    };
}

export function heatmapTable(block: HeatmapBlock): DataTable {
    const { unit, values, x_labels, y_labels } = block;
    const cells = y_labels.map((_, y) =>
        x_labels.map((_, x) => values[y]?.[x] ?? null),
    );
    const digits = decimals(cells.flat().filter((value) => value !== null));
    return {
        columns: ["", ...x_labels],
        rows: y_labels.map((label, y) => [
            label,
            ...cells[y].map((value) =>
                value === null ? NONE : withUnit(num(value, digits), unit),
            ),
        ]),
    };
}

/** 一步一行；order 是图上从头到尾的次序，缺省时按给出的次序 */
export function flowTable(
    { nodes, edges }: FlowBlock,
    order: readonly string[] = nodes.map(({ id }) => id),
): DataTable {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    return {
        columns: [s.step, s.kind, s.detail, s.leads],
        rows: order.map((id) => {
            const { label, kind, detail } = byId.get(id)!;
            const next = edges
                .filter(({ source }) => source === id)
                .map(({ target }) => byId.get(target)?.label ?? "");
            return [label, s.kinds[kind], detail, next.join(s.comma)];
        }),
    };
}

/** 现在这组参数算出来的结果；有横轴时沿着它取九处 */
export function explorerTable(block: ExplorerBlock, now: Values): DataTable {
    const { inputs, outputs } = block;
    const [across, result] = [acrossOf(block), modelOf(block)];
    const rows = across
        ? Array.from({ length: 9 }, (_, i) => ({
              ...now,
              [across.id]: snap(across, valueAt(across, i / 8)),
          }))
        : [now];
    return {
        columns: [...inputs, ...outputs].map(({ label }) => label),
        rows: rows.map((values) => [
            ...inputs.map((input) => show(input, values[input.id])),
            ...outputs.map(({ id, unit }) => {
                const value = result(id, values);
                return value === undefined ? NONE : withUnit(tidy(value), unit);
            }),
        ]),
    };
}
