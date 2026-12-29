// 对照表：三条横线，首列固定，每行最好的加粗。窄处改成一篇一段，不用横着找。

import { createMemo, For, Show } from "solid-js";
import type { TableBlock } from "../api/client";
import { openPaper, peekPaper } from "../explore/papers";
import Title from "../ui/Title";
import { contextMenu } from "../ui/menu";
import { copyImage, copyTable, type DataTable } from "./capture";
import CiteChip from "./Cite";
import { Notes } from "./Chart";
import { paperOf, useBlocks } from "./context";
import { createWidth } from "./focus";
import { betterOf, readNumber, type Better } from "./numbers";
import { Inline } from "./Rich";
import { s } from "./strings";

type Cell = TableBlock["rows"][number]["cells"][number];

/** 除数字外只带单位或误差的格子才算数值，「2023 年提出」不算 */
export const numeric = (text: string): number | undefined =>
    /^[\s~≈<>≤≥+\-−–$¥]*\d[\d.,]*\s*(?:±\s*[\d.]+)?\s*[%‰×xX倍KMBTkGs]?[a-zA-Z/%·]*$/u.test(
        text.trim(),
    )
        ? readNumber(text)
        : undefined;

function winner(cells: (Cell | undefined)[], better: Better): Set<number> {
    const values = cells.map((cell) => numeric(cell?.text ?? ""));
    const known = values.filter(
        (value): value is number => value !== undefined,
    );
    if (!better || known.length < 2) return new Set();
    const best = better === "higher" ? Math.max(...known) : Math.min(...known);
    if (known.every((value) => value === best)) return new Set();
    return new Set(values.flatMap((value, i) => (value === best ? [i] : [])));
}

/** 要加粗的格子，写成「行:列」。行名说得清好坏时按行比，否则看列名 */
export function winners(block: TableBlock): Set<string> {
    const out = new Set<string>();
    block.rows.forEach((row, y) => {
        for (const x of winner(row.cells, betterOf(row.label)))
            out.add(`${y}:${x}`);
    });
    block.columns.forEach((column, x) => {
        const cells = block.rows.map((row) => row.cells[x]);
        for (const y of winner(cells, betterOf(column.label)))
            out.add(`${y}:${x}`);
    });
    return out;
}

const MARKS = { yes: s.yes, partial: s.partial, no: s.no };

function CellView(props: { cell: Cell }) {
    return (
        <>
            <Show when={props.cell.mark}>
                {(mark) => (
                    <span class="bk-mark" data-mark={mark()}>
                        <i aria-hidden="true" />
                        <span
                            classList={{ "screen-reader": !!props.cell.text }}
                        >
                            {MARKS[mark() as keyof typeof MARKS]}
                        </span>
                    </span>
                )}
            </Show>
            <Show
                when={props.cell.text}
                fallback={
                    <Show when={!props.cell.mark}>
                        <span class="bk-absent">{s.unknown}</span>
                    </Show>
                }
            >
                <Inline text={props.cell.text} />
            </Show>
            <Show when={props.cell.cite}>
                {(cite) => <CiteChip cite={cite()} />}
            </Show>
        </>
    );
}

/** 列名；对比论文时点开就是那一篇 */
function Head(props: { label: string; paper: string }) {
    const blocks = useBlocks();
    const card = () =>
        props.paper ? paperOf(blocks(), props.paper) : undefined;
    return (
        <Show when={card()} fallback={props.label}>
            {(paper) => (
                <button
                    type="button"
                    class="bk-paper-link"
                    onClick={(e) => openPaper(paper(), e.currentTarget)}
                    onKeyDown={(e) => {
                        if (e.key !== " ") return;
                        e.preventDefault();
                        peekPaper(paper(), e.currentTarget);
                    }}
                >
                    {props.label}
                </button>
            )}
        </Show>
    );
}

const NARROW = 520;
/** 每列至少这么宽才读得下去 */
const COLUMN_MIN = 92;

export default function Table(props: { block: TableBlock }) {
    let root!: HTMLElement;
    const width = createWidth(() => root, 720);
    const best = createMemo(() => winners(props.block));
    const columns = () => props.block.columns;
    const labelled = () => props.block.rows.some((row) => row.label);
    /** 并排放不下的多列对比改成逐列一段 */
    const stacked = () =>
        width() < NARROW && columns().length > 2 && labelled();
    const align = createMemo(() =>
        columns().map((column, x) => {
            if (column.align !== "left") return column.align;
            const cells = props.block.rows.map((row) => row.cells[x]);
            const numbers = cells.filter(
                (cell) => numeric(cell?.text ?? "") !== undefined,
            ).length;
            return numbers > cells.length / 2 ? "right" : "left";
        }),
    );
    const plain = (cell: Cell | undefined) =>
        [
            cell?.mark ? MARKS[cell.mark as keyof typeof MARKS] : "",
            cell?.text ?? "",
        ]
            .filter(Boolean)
            .join(" ") || s.unknown;
    const data = (): DataTable => ({
        columns: [
            ...(labelled() ? [""] : []),
            ...columns().map((column) => column.label),
        ],
        rows: props.block.rows.map((row) => [
            ...(labelled() ? [row.label] : []),
            ...columns().map((_, x) => plain(row.cells[x])),
        ]),
    });
    return (
        <figure
            ref={(el) => (root = el)}
            class="bk-table"
            onContextMenu={contextMenu(() => [
                {
                    label: s.copyImage,
                    icon: "image",
                    run: () => void copyImage(root),
                },
                {
                    label: s.copyData,
                    icon: "copy",
                    run: () => void copyTable(data()),
                },
            ])}
        >
            <Show when={props.block.title}>
                <h3 class="ui-headline">
                    <Title text={props.block.title} />
                </h3>
            </Show>
            <Show
                when={!stacked()}
                fallback={
                    <For each={columns()}>
                        {(column, x) => (
                            <section class="bk-table-card">
                                <h4>
                                    <Head
                                        label={column.label}
                                        paper={column.paper}
                                    />
                                </h4>
                                <dl>
                                    <For each={props.block.rows}>
                                        {(row, y) => (
                                            <div>
                                                <dt>{row.label}</dt>
                                                <dd
                                                    classList={{
                                                        best: best().has(
                                                            `${y()}:${x()}`,
                                                        ),
                                                    }}
                                                >
                                                    <CellView
                                                        cell={row.cells[x()]}
                                                    />
                                                </dd>
                                            </div>
                                        )}
                                    </For>
                                </dl>
                            </section>
                        )}
                    </For>
                }
            >
                <div
                    class="bk-table-scroll"
                    tabindex="0"
                    role="region"
                    aria-label={props.block.title || undefined}
                >
                    <table
                        style={{
                            "min-width": `${columns().length * COLUMN_MIN + (labelled() ? 110 : 0)}px`,
                        }}
                    >
                        <thead>
                            <tr>
                                <Show when={labelled()}>
                                    <td />
                                </Show>
                                <For each={columns()}>
                                    {(column, x) => (
                                        <th
                                            scope="col"
                                            data-align={align()[x()]}
                                        >
                                            <Head
                                                label={column.label}
                                                paper={column.paper}
                                            />
                                        </th>
                                    )}
                                </For>
                            </tr>
                        </thead>
                        <tbody>
                            <For each={props.block.rows}>
                                {(row, y) => (
                                    <tr classList={{ lead: row.highlight }}>
                                        <Show when={labelled()}>
                                            <th scope="row">{row.label}</th>
                                        </Show>
                                        <For each={columns()}>
                                            {(_, x) => (
                                                <td
                                                    data-align={align()[x()]}
                                                    classList={{
                                                        best: best().has(
                                                            `${y()}:${x()}`,
                                                        ),
                                                    }}
                                                >
                                                    <Show when={row.cells[x()]}>
                                                        {(cell) => (
                                                            <CellView
                                                                cell={cell()}
                                                            />
                                                        )}
                                                    </Show>
                                                </td>
                                            )}
                                        </For>
                                    </tr>
                                )}
                            </For>
                        </tbody>
                    </table>
                </div>
            </Show>
            <Notes note={props.block.note} />
        </figure>
    );
}
