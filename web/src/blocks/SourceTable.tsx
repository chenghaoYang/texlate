// 引文所在的原表，和重排阅读里的一样只有三条横线：表头照旧，正文留引文和前后几行。引文那一行
// 垫淡底，说到的数用强调色，它的表头写深，一眼就能对上是哪一行、哪一列。

import { createEffect, createMemo, For, Show, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";
import type { PassageTable } from "../api/client";
import type { Backed } from "./backing";
import { markedIn, type Origin } from "./evidence";
import { figures, isBlank } from "./grid";
import { mathHtml } from "./prose";
import { s } from "./strings";

type Table = PassageTable["table"];
type Cell = Table["rows"][number]["cells"][number];
type Part = NonNullable<Cell["en"]>[number];

const TAGS: Partial<Record<Exclude<Part, string>["type"], string>> = {
    strong: "strong",
    em: "em",
    code: "code",
    underline: "u",
    strike: "s",
    sup: "sup",
    sub: "sub",
};

/** 格子里的文字，粗体、上下标和公式都照论文里的样子 */
function Text(props: { parts: readonly Part[] }): JSX.Element {
    return (
        <For each={props.parts}>
            {(part) => {
                if (typeof part === "string") return part;
                if (part.type === "math")
                    // KaTeX 自己转义输入，且未开放 \href 等可执行命令
                    // eslint-disable-next-line solid/no-innerhtml
                    return <span innerHTML={mathHtml(part.tex)} />;
                if (part.type === "break") return <br />;
                if ("text" in part) return part.text;
                return (
                    <Dynamic component={TAGS[part.type] ?? "span"}>
                        <Text parts={partsIn(part)} />
                    </Dynamic>
                );
            }}
        </For>
    );
}

const partsIn = (part: Part): readonly Part[] =>
    typeof part === "object" && "children" in part ? (part.children ?? []) : [];

/** 一格写着什么，用来认数字和念给读屏软件听；公式去掉命令 */
const wordsOf = (parts: readonly Part[] = []): string =>
    parts
        .map((part) => {
            if (typeof part === "string") return part;
            if (part.type === "math")
                return part.tex.replace(/\\[a-z]+|[{}$\\]/gi, "");
            return "text" in part ? part.text : wordsOf(partsIn(part));
        })
        .join("")
        .trim();

/** 排好位置的一格：从第几列起，往下并几行 */
interface Placed {
    cell: Cell;
    column: number;
    rows: number;
}

/** 每一格在第几列，要算上面几行往下并过来的；省略号另占一行，跨过它的格子跟着长一行 */
function placed({ table, gaps }: PassageTable): Placed[][] {
    /** 每一列还被上面的格子占着几行 */
    const taken: number[] = [];
    return table.rows.map(({ cells }, y) => {
        let column = 0;
        const row = cells.map((cell) => {
            while (taken[column] > 0) taken[column++]--;
            const at = column;
            const down = cell.rows ?? 1;
            for (let i = cell.span ?? 1; i > 0; i--) taken[column++] = down - 1;
            const crossed = gaps.filter(
                ({ before }) => before > y && before < y + down,
            );
            return { cell, column: at, rows: down + crossed.length };
        });
        for (; column < taken.length; column++)
            if (taken[column] > 0) taken[column]--;
        return row;
    });
}

/** 大半是数字的列靠右，数位上下对齐 */
const NUMERIC = 0.7;
function numericColumns(table: Table, rows: Placed[][]): Set<number> {
    const seen = new Map<number, boolean[]>();
    for (const { cell, column } of rows.slice(table.head).flat()) {
        const text = wordsOf(cell.en);
        if ((cell.span ?? 1) > 1 || isBlank(text)) continue;
        seen.set(column, [...(seen.get(column) ?? []), figures(text)]);
    }
    return new Set(
        [...seen].flatMap(([column, hits]) =>
            hits.filter(Boolean).length >= hits.length * NUMERIC ? column : [],
        ),
    );
}

const ALIGN = { l: "start", c: "center", r: "end" } as const;
/** 不超过这么长的格子不折行，模型名不会从连字符处断开 */
const SHORT = 24;

/** 横着、竖着各滑到看得见这一格；本来就看得见时不动 */
function bring(frame: HTMLElement, cell: HTMLElement) {
    const view = frame.getBoundingClientRect();
    const box = cell.getBoundingClientRect();
    const head = frame.querySelector("thead")?.offsetHeight ?? 0;
    const stub = frame.querySelector<HTMLElement>("tbody .first");
    const left = stub && stub !== cell ? stub.offsetWidth : 0;
    if (box.left < view.left + left || box.right > view.right)
        frame.scrollLeft +=
            box.left - view.left - left - (view.width - left - box.width) / 2;
    if (box.top < view.top + head || box.bottom > view.bottom)
        frame.scrollTop +=
            box.top - view.top - head - (view.height - head - box.height) / 2;
}

export default function SourceTable(props: { origin: Origin; backed: Backed }) {
    let frame!: HTMLDivElement;
    const source = () => props.origin.table;
    const table = () => source().table;
    const rows = createMemo(() => placed(source()));
    const numeric = createMemo(() => numericColumns(table(), rows()));
    const marks = createMemo(() => markedIn(props.origin, props.backed));
    const said = (y: number, x: number) =>
        marks().cells.some(({ row, cell }) => row === y && cell === x);
    const over = (y: number, x: number) =>
        marks().cells.some(({ heads }) =>
            heads.some(({ row, cell }) => row === y && cell === x),
        );
    const align = ({ cell, column }: Placed) =>
        numeric().has(column) && (cell.span ?? 1) === 1
            ? "end"
            : ALIGN[cell.align ?? table().align[column] ?? "l"];
    /** 念给读屏软件听的只有说到的几格：哪一行、哪一列、写着多少 */
    const spoken = () =>
        marks()
            .cells.map(({ row, heads, number }) => {
                const words = (y: number, x: number) =>
                    wordsOf(table().rows[y].cells[x]?.en);
                const name = table()
                    .rows[row].cells.map((_, x) => words(row, x))
                    .find((text) => /\p{L}/u.test(text));
                const above = heads.map((head) => words(head.row, head.cell));
                return (
                    [name, above.join(" ")].filter(Boolean).join(s.pause) +
                    s.colon +
                    number
                );
            })
            .join(s.semicolon);
    createEffect(() => {
        marks();
        const cell = frame.querySelector<HTMLElement>(".said, .quoted > *");
        if (cell) bring(frame, cell);
    });

    const Gap = (gap: { before: number }) => (
        <Show when={source().gaps.some(({ before }) => before === gap.before)}>
            <tr class="gap">
                <td>⋮</td>
            </tr>
        </Show>
    );
    const Rows = (part: { from: number; to: number; tag: "th" | "td" }) => (
        <For each={rows().slice(part.from, part.to)}>
            {(row, i) => {
                const y = () => part.from + i();
                return (
                    <>
                        <Gap before={y()} />
                        <tr
                            classList={{
                                rule: !!table().rows[y()].rule && i() > 0,
                                quoted: marks().rows.includes(y()),
                            }}
                        >
                            <For each={row}>
                                {(at, x) => (
                                    <Dynamic
                                        component={part.tag}
                                        colSpan={at.cell.span ?? 1}
                                        rowSpan={at.rows}
                                        classList={{
                                            first: !at.column,
                                            short:
                                                wordsOf(at.cell.en).length <=
                                                SHORT,
                                            under: table().rows[
                                                y()
                                            ].under?.some(
                                                ([a, b]) =>
                                                    a <= at.column &&
                                                    at.column <= b,
                                            ),
                                            said: said(y(), x()),
                                            over: over(y(), x()),
                                        }}
                                        style={{ "text-align": align(at) }}
                                    >
                                        <span>
                                            <Text parts={at.cell.en ?? []} />
                                        </span>
                                    </Dynamic>
                                )}
                            </For>
                        </tr>
                    </>
                );
            }}
        </For>
    );
    return (
        <>
            <p class="screen-reader">{spoken()}</p>
            <div
                ref={(el) => (frame = el)}
                class="bk-origin"
                lang="en"
                aria-hidden="true"
            >
                <table>
                    <Show when={table().head}>
                        <thead>
                            <Rows from={0} to={table().head} tag="th" />
                        </thead>
                    </Show>
                    <tbody>
                        <Rows from={table().head} to={rows().length} tag="td" />
                        <Gap before={rows().length} />
                    </tbody>
                </table>
            </div>
        </>
    );
}
