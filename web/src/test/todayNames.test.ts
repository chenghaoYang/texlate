// @vitest-environment jsdom
// 今日里论文的叫法：题目里哪一段是名字，一条脉络挂出哪几篇，接着问的话怎么写。
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
    localStorage.setItem("texlate-lang", "zh");
});

import type { Block, Story } from "../api/client";
import { askLabel, splitName, strung } from "../explore/today/names";
import { card } from "./_papers";

/** 一条脉络，每一步写着论文的键与叫法 */
const thread = (...steps: [key: string, title: string][]): Story => ({
    id: "线",
    format: "thread",
    kicker: "",
    title: "",
    dek: "",
    minutes: 1,
    art: { motif: "field", hue: 255, seed: 1 },
    papers: [],
    blocks: [
        {
            type: "timeline",
            omitted: 0,
            items: steps.map(([key, title]) => ({
                date: "",
                title,
                detail: "",
                paper: key,
                cite: null,
            })),
        } as Block,
    ],
    values: [],
    beside: null,
    by: "local",
});

const spc = card("乙", { nick: "SPC", short_zh: "SPC" });
const nameless = card("甲", { short_zh: "自训练与自博弈" });

it("题目开头是论文的名字才拆成两级", () => {
    expect(splitName("SPC：自博弈评审", [nameless, spc])).toEqual({
        name: "SPC",
        rest: "自博弈评审",
    });
    expect(splitName("自博弈：从 SPIN 到 GASP", [nameless, spc])).toBe(
        undefined,
    );
    expect(splitName("知识蒸馏，两篇放在一起看", [spc])).toBe(undefined);
});

it("题目写坏了也不出错，认得出名字的照样拆", () => {
    for (const title of ["", "：", "结论：", "DeepSeek-R1:"])
        expect(splitName(title, [nameless, spc])).toBe(undefined);
    expect(splitName("SPC：", [spc])).toEqual({ name: "SPC", rest: "" });
    expect(splitName("SPC：自博弈评审\n换了一行", [spc])).toEqual({
        name: "SPC",
        rest: "自博弈评审\n换了一行",
    });
});

describe("继续问", () => {
    const ask = (format: Story["format"], ...papers: (typeof spc)[]) =>
        askLabel({ ...thread(), format }, papers);

    it("讲一篇论文的写出它的名字，补一课里引用它的几篇不算", () => {
        expect(ask("cover", spc)).toBe("继续问SPC");
        expect(ask("primer", spc, nameless)).toBe("继续问SPC");
    });

    it("没有名字的论文，借用题目的那一截加引号", () => {
        expect(ask("number", nameless)).toBe("继续问“自训练与自博弈”");
    });

    it("讲一个问题或几篇论文的不点名", () => {
        expect(ask("question", spc)).toBe("就这个问题继续问");
        expect(ask("versus", spc, nameless)).toBe("继续问这几篇");
        expect(ask("thread", spc, nameless)).toBe("继续问这几篇");
        expect(ask("gap", spc)).toBe("继续问这几篇");
    });
});

describe("挂出来的几篇", () => {
    const papers = ["丙", "甲", "乙", "丁", "戊", "外"].map((key) =>
        card(key, {
            published: `2025-0${"甲乙丙丁戊外".indexOf(key) + 1}-01`,
        }),
    );
    const story = thread(
        ...["甲", "乙", "丙", "丁", "戊"].map((key): [string, string] => [
            key,
            key,
        ]),
    );
    const keys = (room: number, from = story) =>
        strung(from, papers, room).map(({ key }) => key);

    it("放不下时两头都留着，中间均匀地挑", () => {
        expect(keys(3)).toEqual(["甲", "丙", "戊"]);
        expect(keys(4)).toEqual(["甲", "乙", "丁", "戊"]);
    });

    it("按发表先后排，只挂脉络里讲到的", () => {
        expect(keys(9)).toEqual(["甲", "乙", "丙", "丁", "戊"]);
        expect(keys(9, thread())).toEqual([..."甲乙丙丁戊外"]);
    });
});
