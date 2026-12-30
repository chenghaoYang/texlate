// 引文所在原表的样例。数字都是编的，只用来核对版面。

import type { PassageTable } from "../src/api/types.ts";

type Row = PassageTable["table"]["rows"][number];
type Cell = Row["cells"][number];

const cell = (text: string, more: Partial<Cell> = {}): Cell => ({
    en: [text],
    ...more,
});
const GROUPS = [
    { name: "Llama-3.1-8B", first: 0 },
    { name: "Llama-3.1-70B", first: 4 },
];
const BODY = [
    ["Greedy decoding", "1", "71.3", "21.9", "44.0", "8.7", "1.2"],
    ["Majority voting", "64", "84.0", "31.6", "55.5", "17.3", "3.1"],
    ["Uniform budget", "64", "86.2", "36.4", "59.2", "19.8", "3.4"],
    [
        "Budget by difficulty (ours)",
        "64",
        "90.1",
        "53.8",
        "71.2",
        "31.5",
        "2.4",
    ],
    ["Greedy decoding", "1", "88.0", "49.7", "67.8", "23.3", "4.9"],
    ["Majority voting", "64", "92.4", "58.1", "74.6", "33.7", "11.8"],
];
const HEAD: Row[] = [
    {
        cells: [
            cell("Method", { rows: 2 }),
            cell("Samples", { rows: 2 }),
            cell("MATH-500", { span: 3, align: "c" }),
            cell("AIME24", { rows: 2 }),
            cell("Latency (s)", { rows: 2 }),
        ],
        under: [[2, 4]],
    },
    { cells: [cell("Easy"), cell("Hard"), cell("All")] },
];
/** 第几列的表头在第二行的第几格；其余的都在第一行 */
const SECOND = [2, 3, 4];

/** 几句引文所在的那张表；不全在这张表里时返回空 */
export function tableWith(
    page: number,
    quotes: readonly string[],
): PassageTable | undefined {
    const at = quotes.map((quote) =>
        BODY.findIndex((row) => row.join(" ").includes(quote)),
    );
    if (page !== 9 || at.includes(-1)) return undefined;
    const rows: Row[] = [...HEAD];
    const gaps: PassageTable["gaps"] = [];
    const place = new Map<number, number>();
    for (const { name, first } of GROUPS) {
        rows.push({ cells: [cell(name, { span: 7 })], rule: first > 0 });
        for (let i = first; i < Math.min(first + 4, BODY.length); i++) {
            place.set(i, rows.length);
            rows.push({
                cells: BODY[i].map((text) =>
                    text.endsWith("(ours)")
                        ? { en: [{ type: "strong", children: [text] }] }
                        : cell(text),
                ),
            });
        }
    }
    gaps.push({ before: rows.length, rows: 2 });
    return {
        kind: "table",
        name: null,
        number: "6",
        caption: null,
        table: {
            type: "table",
            id: "tab6",
            align: ["l", "r", "r", "r", "r", "r", "r"],
            head: 2,
            rows,
        },
        gaps,
        quoted: [...new Set(at.map((row) => place.get(row)!))],
        cells: quotes.flatMap((quote, i) =>
            BODY[at[i]].flatMap((number, column) => {
                const once = quote.split(number).length === 2;
                if (!column || !once) return [];
                const second = SECOND.indexOf(column);
                const heads =
                    second < 0
                        ? [{ row: 0, cell: column < 2 ? column : column - 2 }]
                        : [
                              { row: 0, cell: 2 },
                              { row: 1, cell: second },
                          ];
                const row = place.get(at[i])!;
                return [{ quote: i, number, row, cell: column, heads }];
            }),
        ),
    };
}
