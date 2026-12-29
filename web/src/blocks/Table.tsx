// 对照表：首列固定，最好的加粗。列宽按内容分好，写得下就不滑动；很窄时改成一项一段。

import { createMemo, For, Match, Show, Switch, type JSX } from "solid-js";
import type { TableBlock } from "../api/client";
import { openPaper, peekPaper } from "../explore/papers";
import Title from "../ui/Title";
import { contextMenu } from "../ui/menu";
import { copyImage, copyTable } from "./capture";
import { Key, Notes, Value } from "./Chart";
import CiteChip from "./Cite";
import { paperOf, useBlocks } from "./context";
import { createWidth } from "./focus";
import Heading from "./Heading";
import { Inline } from "./Rich";
import {
    backedIn,
    createSheet,
    gridTable,
    markOf,
    type Column,
    type Sheet,
} from "./sheet";
import { s } from "./strings";

/** 列名；对比论文时点开就是那一篇 */
function Head(props: { column: Column }) {
    const blocks = useBlocks();
    const card = () =>
        props.column.paper ? paperOf(blocks(), props.column.paper) : undefined;
    const label = () => <Title text={props.column.label} />;
    return (
        <Show when={card()} fallback={label()}>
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
                    {label()}
                </button>
            )}
        </Show>
    );
}

/** 一格：有没有的圆点、文字和出处。没提到的写明，不和「没有」混在一起 */
function Cell(props: { sheet: Sheet; x: number; y: number }) {
    const cell = () => props.sheet.cell(props.x, props.y);
    const cite = () => props.sheet.cite(props.x, props.y);
    const backed = () => backedIn(cell()?.text ?? "");
    const naming = () => props.sheet.naming(props.x, props.y);
    const numeric = () => props.sheet.numeric(props.x);
    return (
        <Value doubt={props.sheet.doubts()[props.x][props.y]}>
            <Show when={cell()?.mark}>
                {(mark) => (
                    <span class="bk-mark" data-mark={mark()}>
                        <i aria-hidden="true" />
                        <span classList={{ "screen-reader": !!cell()?.text }}>
                            {markOf(cell())}
                        </span>
                    </span>
                )}
            </Show>
            <Switch
                fallback={
                    <Inline
                        text={cell()!.text}
                        cite={cite()}
                        {...backed()}
                        {...naming()}
                    />
                }
            >
                <Match when={!cell()?.text && !cell()?.mark}>
                    <span
                        class="bk-absent"
                        title={numeric() ? s.unknown : undefined}
                    >
                        {numeric() ? "—" : s.unknown}
                    </span>
                </Match>
                <Match when={numeric()}>
                    {cell()!.text}
                    <Show when={props.sheet.slot(props.x)}>
                        {(slot) => (
                            <span
                                class="bk-slot"
                                style={{ width: `${slot()}px` }}
                            >
                                <Show when={cite()}>
                                    {(cite) => (
                                        <CiteChip
                                            cite={cite()}
                                            {...backed()}
                                            {...naming()}
                                        />
                                    )}
                                </Show>
                            </span>
                        )}
                    </Show>
                </Match>
            </Switch>
        </Value>
    );
}

function Grid(props: { sheet: Sheet; title: string }) {
    const grid = () => props.sheet.grid();
    const columns = () => props.sheet.columns();
    const slides = () => grid().mode === "slide";
    const hint = () => s.slide(columns().length);
    /** 各列连同右边的空 */
    const tracks = createMemo(() => {
        const { widths, gap } = grid();
        return widths.map((width, i) =>
            i < widths.length - 1 ? width + gap : width,
        );
    });
    const extent = () => tracks().reduce((sum, width) => sum + width, 0);
    return (
        <>
            <div class="bk-table-frame">
                <div
                    class="bk-table-scroll"
                    classList={{ slides: slides() }}
                    tabindex={slides() ? 0 : undefined}
                    role={slides() ? "region" : undefined}
                    aria-label={
                        slides()
                            ? [props.title, hint()].filter(Boolean).join(" · ")
                            : undefined
                    }
                >
                    <table
                        style={{
                            width: slides() ? `${extent()}px` : "100%",
                            "--gap": `${grid().gap}px`,
                        }}
                    >
                        <colgroup>
                            <For each={tracks()}>
                                {(width) => (
                                    <col style={{ width: `${width}px` }} />
                                )}
                            </For>
                        </colgroup>
                        <thead>
                            <tr>
                                <Show when={props.sheet.labelled()}>
                                    <td class="bk-stub" />
                                </Show>
                                <For each={columns()}>
                                    {(column, x) => (
                                        <th
                                            scope="col"
                                            data-align={props.sheet.align(x())}
                                            style={{
                                                "--slot": `${props.sheet.slot(x())}px`,
                                            }}
                                        >
                                            <Head column={column} />
                                        </th>
                                    )}
                                </For>
                            </tr>
                        </thead>
                        <tbody>
                            <For each={props.sheet.rows()}>
                                {(row, y) => (
                                    <tr classList={{ lead: row.highlight }}>
                                        <Show when={props.sheet.labelled()}>
                                            <th scope="row" class="bk-stub">
                                                <Title text={row.label} />
                                            </th>
                                        </Show>
                                        <For each={columns()}>
                                            {(_, x) => (
                                                <td
                                                    data-align={props.sheet.align(
                                                        x(),
                                                    )}
                                                    classList={{
                                                        best: props.sheet.best(
                                                            x(),
                                                            y(),
                                                        ),
                                                    }}
                                                >
                                                    <Cell
                                                        sheet={props.sheet}
                                                        x={x()}
                                                        y={y()}
                                                    />
                                                </td>
                                            )}
                                        </For>
                                    </tr>
                                )}
                            </For>
                        </tbody>
                    </table>
                </div>
            </div>
            <Show when={slides()}>
                <p class="bk-note bk-table-slide" data-no-copy>
                    {hint()}
                </p>
            </Show>
        </>
    );
}

/** 一段里的一行：左边或上面是名字，后面是那一格 */
function Line(props: {
    sheet: Sheet;
    x: number;
    y: number;
    children: JSX.Element;
}) {
    return (
        <div>
            <dt>{props.children}</dt>
            <dd classList={{ best: props.sheet.best(props.x, props.y) }}>
                <Cell sheet={props.sheet} x={props.x} y={props.y} />
            </dd>
        </div>
    );
}

/** 很窄时：一项一段，几篇上下排，好对着看；列多的一列一段 */
function Cards(props: { sheet: Sheet }) {
    return (
        <Show
            when={props.sheet.turned()}
            fallback={
                <For each={props.sheet.rows()}>
                    {(row, y) => (
                        <section
                            class="bk-table-card"
                            classList={{ lead: row.highlight }}
                        >
                            <Show when={row.label}>
                                <h4>
                                    <Title text={row.label} />
                                </h4>
                            </Show>
                            <dl>
                                <For each={props.sheet.columns()}>
                                    {(column, x) => (
                                        <Line
                                            sheet={props.sheet}
                                            x={x()}
                                            y={y()}
                                        >
                                            <Head column={column} />
                                        </Line>
                                    )}
                                </For>
                            </dl>
                        </section>
                    )}
                </For>
            }
        >
            <For each={props.sheet.columns()}>
                {(column, x) => (
                    <section class="bk-table-card turned">
                        <h4>
                            <Head column={column} />
                        </h4>
                        <dl>
                            <For each={props.sheet.rows()}>
                                {(row, y) => (
                                    <Line sheet={props.sheet} x={x()} y={y()}>
                                        <Title text={row.label} />
                                    </Line>
                                )}
                            </For>
                        </dl>
                    </section>
                )}
            </For>
        </Show>
    );
}

export default function Table(props: { block: TableBlock }) {
    let root!: HTMLElement;
    const sheet = createSheet(
        () => props.block,
        createWidth(() => root, 720),
    );
    /** 有成句的格子时行与行之间画细线 */
    const wordy = createMemo(() =>
        props.block.rows.some((row) =>
            row.cells.some((cell) => cell.text.length > 14),
        ),
    );
    return (
        <figure
            ref={(el) => (root = el)}
            class="bk-table"
            classList={{ wordy: wordy() }}
            onContextMenu={contextMenu(() => [
                {
                    label: s.copyImage,
                    icon: "image",
                    run: () => void copyImage(root),
                },
                {
                    label: s.copyData,
                    icon: "copy",
                    run: () => void copyTable(gridTable(props.block)),
                },
            ])}
        >
            <Heading text={props.block.title} />
            <Show
                when={sheet.grid().mode === "cards"}
                fallback={<Grid sheet={sheet} title={props.block.title} />}
            >
                <Cards sheet={sheet} />
            </Show>
            <Notes
                note={props.block.note}
                cite={sheet.common()}
                about="number"
            />
            <Key doubts={sheet.doubts().flat()} />
        </figure>
    );
}
