// 对照表怎样摆：每列多宽，放不下时怎么办，哪几格加粗。不依赖 DOM。

import type { TableBlock } from "../api/client";
import { titleWords } from "../text/typeset";
import { betterOf, comparable, readNumber, type Better } from "./numbers";
import { textWidth } from "./plot";

type Cell = TableBlock["rows"][number]["cells"][number];

/** 除数字外只带单位或误差的格子才算数值，「2023 年提出」不算 */
export const numeric = (text: string): number | undefined =>
    /^[\s~≈<>≤≥+\-−–$¥]*\d[\d.,]*\s*(?:±\s*[\d.]+)?\s*[%‰×xX倍KMBTkGs]?[a-zA-Z/%·]*$/u.test(
        text.trim(),
    )
        ? readNumber(text)
        : undefined;

/** 整格都是数，也算几个数连着写的「78.5% → 75.4% (-3.1)」；日期不算 */
export const figures = (text: string): boolean =>
    numeric(text) !== undefined ||
    /^(?=.*\d)(?!\d{4}-\d)[\d\s.,%‰×+\-−–±~≈<>≤≥$¥→/()（）]+[a-zA-Z/%·]*$/u.test(
        text.trim(),
    );

// ---------------------------------------------------------------- 加粗

/** 没有数的格子：空着、画一条横线，或者写明没有报告 */
export const isBlank = (text: string): boolean =>
    /^(?:[\s—–-]*|n\/?a|[未没](?:有?报告|测))$/iu.test(text);

/** 这几格里最好的；说不清哪边好、不够两个数、单位换算不了或者有一格读不准时返回空 */
function best(
    cells: (Cell | undefined)[],
    better: Better,
): number[] | undefined {
    const written = cells.flatMap((cell, i) =>
        cell && !isBlank(cell.text) ? [{ i, text: cell.text }] : [],
    );
    if (!better || written.length < 2) return undefined;
    const values = comparable(written.map(({ text }) => text));
    if (!values) return undefined;
    const top = better === "higher" ? Math.max(...values) : Math.min(...values);
    return values.every((value) => value === top)
        ? []
        : written.flatMap(({ i }, at) => (values[at] === top ? [i] : []));
}

/** 要加粗的格子，写成「行:列」。整张表只朝一个方向比：看是行名还是列名说得清好坏 */
export function winners({ rows, columns }: TableBlock): Set<string> {
    const across = rows.map((row) => best(row.cells, betterOf(row.label)));
    const down = columns.map((column, x) =>
        best(
            rows.map((row) => row.cells[x]),
            betterOf(column.label),
        ),
    );
    const told = (list: (number[] | undefined)[]) =>
        list.filter(Boolean).length;
    const lead = told(across) - told(down);
    const byRow = lead ? lead > 0 : columns.some((column) => column.paper);
    return new Set(
        byRow
            ? across.flatMap((hits, y) => (hits ?? []).map((x) => `${y}:${x}`))
            : down.flatMap((hits, x) => (hits ?? []).map((y) => `${y}:${x}`)),
    );
}

// ---------------------------------------------------------------- 列宽

/** 一列：列名，是不是数值，每格的文字和它另带的图标、页码标签占的宽度 */
export interface Column {
    name: string;
    numeric: boolean;
    /** 数字后面给标签留的一栏；列名和数字对齐，不占它 */
    slot: number;
    cells: { text: string; extra: number }[];
}
/** 最窄能排成多宽；每格写在一行里要多宽；连列名也写在一行里要多宽 */
interface Span {
    least: number;
    cells: number;
    most: number;
}
export interface Grid {
    /** fit 并排放得下；slide 要左右滑动；cards 一项一段 */
    mode: "fit" | "slide" | "cards";
    /** 各列文字的宽度，有行名时它在最前 */
    widths: number[];
    /** 列与列之间 */
    gap: number;
}

/** 句子折行后每行至少这么宽才读得下去 */
const READ = 160;
/** 短语最多折到这么窄 */
const PHRASE = 72;
/** 行名最多占这么宽，再长就折行；各格都写得下还有富余时，可以放宽到后一个数 */
const LABEL = 200;
const LONG_LABEL = 340;
/** 要滑动时，句子一列给这么宽 */
const ROOMY = 240;
/** 比这窄的地方不左右滑动，改成一项一段 */
const NARROW = 520;
const SIZE = 14;
/** 图标占的宽度 */
export const ICON = 17;

const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
const longest = (text: string) =>
    Math.max(
        0,
        ...titleWords(text)
            .flatMap((word) => word.split(/\s+/))
            .map((word) => textWidth(word, SIZE)),
    );
/** 一句话最窄能折到多宽 */
const folded = (text: string, whole: number) =>
    whole > READ
        ? READ
        : Math.min(whole, Math.max(PHRASE, longest(text) + ICON));

function spanOf(column: Column): Span {
    const name = textWidth(column.name, SIZE) + column.slot;
    const wholes = column.cells.map(
        ({ text, extra }) => textWidth(text, SIZE) + extra,
    );
    const least = Math.max(
        Math.min(READ, longest(column.name)) + column.slot,
        ...wholes.map((whole, i) =>
            column.numeric ? whole : folded(column.cells[i].text, whole),
        ),
    );
    return {
        least,
        cells: Math.max(least, ...wholes),
        most: Math.max(name, ...wholes),
    };
}

/** 各列从最窄起一起加宽，写得下整格的就停；都写得下还有富余时，先补最窄的几列 */
function fill(
    spans: readonly Pick<Span, "least" | "most">[],
    room: number,
): number[] {
    const loose = sum(spans.map(({ most }) => most)) <= room;
    const at = (level: number) =>
        spans.map(({ least, most }) =>
            loose
                ? Math.max(most, level)
                : Math.max(least, Math.min(most, level)),
        );
    let [low, high] = [0, room];
    for (let i = 0; i < 20; i++) {
        const middle = (low + high) / 2;
        if (sum(at(middle)) <= room) low = middle;
        else high = middle;
    }
    return at(low).map(Math.floor);
}

export function gridOf(
    labels: readonly string[],
    columns: readonly Column[],
    room: number,
): Grid {
    const gap = room < 480 ? 14 : 20;
    const labelled = labels.some(Boolean);
    const space = room - gap * (columns.length - (labelled ? 0 : 1));
    const spans = columns.map(spanOf);
    // 行名先写成一行，列名再折
    const spare = space - sum(spans.map(({ cells }) => cells));
    const name = {
        least: Math.min(LABEL, Math.max(...labels.map(longest))),
        most: Math.min(
            Math.max(LABEL, Math.min(spare, LONG_LABEL)),
            Math.max(...labels.map((label) => textWidth(label, SIZE))),
        ),
    };
    const left = space - sum(spans.map(({ least }) => least));
    const wordy = columns.some(
        ({ numeric }, x) => spans[x][numeric ? "cells" : "most"] > READ,
    );
    const lead = labelled ? [Math.min(name.most, Math.max(left, 0))] : [];
    if (left >= (labelled ? name.least : 0))
        return {
            mode: "fit",
            widths: [...lead, ...fill(spans, space - sum(lead))],
            gap,
        };
    return {
        mode: wordy && room < NARROW ? "cards" : "slide",
        widths: [
            ...(labelled ? [Math.min(name.most, room * 0.4)] : []),
            ...spans.map(({ least, most }) =>
                Math.max(least, Math.min(most, ROOMY)),
            ),
        ],
        gap,
    };
}
