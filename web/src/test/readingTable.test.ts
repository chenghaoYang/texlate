// @vitest-environment jsdom
// 重排页的表格配上真样式表：哪种视图里每一格都还是表格的一格，数字不会落到别的列。

import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";

import type { DocBlock, ReadingDocument } from "../api/client";
import { layOut } from "../reader/reading/page";
import { VIEWS } from "../typography/table";

type Cell = Extract<
    DocBlock,
    { type: "table" }
>["rows"][number]["cells"][number];
const both = (en: string, zh: string): Cell =>
    ({ en: [en], zh: [zh], seq: 1 }) as Cell;
const only = (en: string): Cell => ({ en: [en] }) as Cell;

const paper: ReadingDocument = {
    title: null,
    authors: [],
    published: "",
    blocks: [
        {
            type: "table",
            id: "t1",
            align: ["l", "r"],
            head: 1,
            rows: [
                { cells: [only("Agent"), both("Bronze", "铜牌")] },
                { cells: [both("MARS (ours)", "MARS（我们）"), only("11.6")] },
            ],
        } as DocBlock,
        {
            type: "para",
            id: "p1",
            text: { seq: 2, en: ["Trees grow."], zh: ["树会生长。"] },
        },
    ],
    references: [],
    labels: {},
};

const css = readFileSync("src/reader/reading/reading.css", "utf8");
/** jsdom 不认容器查询，照“窗口够宽”来算 */
const wide = css.replaceAll(/@container \(min-width: \d+px\)/g, "@media all");

let page: HTMLElement;
beforeEach(async () => {
    document.head.innerHTML = "<style></style>";
    document.querySelector("style")!.textContent = wide;
    document.body.innerHTML =
        '<section class="read-type"><div class="read-page"></div></section>';
    page = document.querySelector("section")!;
    const laid = await layOut(
        paper,
        page.firstElementChild as HTMLElement,
        () => false,
        () => {},
    );
    for (const write of laid!.sheet.originals.values()) write();
});
const shown = (selector: string) =>
    [...page.querySelectorAll(selector)].map(
        (box) => getComputedStyle(box).display,
    );

it("短格子放不下时从括号前面断，括号里的几个字不拆开", () => {
    const kept = [...page.querySelectorAll("td .glue")];
    expect(kept.map((box) => box.textContent)).toEqual(["（我们）"]);
});

describe("对照着看的表格", () => {
    it("左右对照时段落分成两栏，表格的格子不分", () => {
        page.dataset.view = "side";
        expect(shown(".read-p .read-pair")).toEqual(["grid"]);
        expect(shown(".read-pair:is(th, td)")).toHaveLength(2);
        expect(new Set(shown("th, td"))).toEqual(new Set(["table-cell"]));
    });

    it.each(VIEWS)("视图 %s 里每一格都是表格的一格", (view) => {
        page.dataset.view = view;
        expect(new Set(shown("th, td"))).toEqual(new Set(["table-cell"]));
    });

    it.each(["pair", "side"])("视图 %s 里格子的原文写在译文下一行", (view) => {
        page.dataset.view = view;
        const original = ':is(th, td).read-pair > [lang="en"]';
        expect(shown(original)).toEqual(["block", "block"]);
    });
});
