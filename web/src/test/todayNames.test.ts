// 今日里论文的叫法：题目里的短名、故事里的叫法，以及一条脉络挂出哪几篇。
import { describe, expect, it } from "vitest";
import type { Block, Story } from "../api/client";
import { namesIn, splitName, strung } from "../explore/today/names";
import { card } from "./_papers";

const paper = (key: string, title: string, nick = "") =>
    card(key, { title, nick });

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
            items: steps.map(([key, title]) => ({
                date: "",
                title,
                detail: "",
                paper: key,
                cite: null,
            })),
        } as Block,
    ],
    by: "local",
});

describe("论文叫什么", () => {
    const spin = paper("甲", "Self-Play Fine-Tuning Converts Weak Models");
    const spc = paper("乙", "SPC: Evolving Self-Play Critic", "SPC");

    it("没有通行名字时用故事里的叫法", () => {
        const nameOf = namesIn(thread(["甲", "SPIN"], ["乙", "自博弈评审"]));
        expect(nameOf(spin)).toBe("SPIN");
        expect(nameOf(spc)).toBe("SPC");
    });

    it("故事里写的是一句话时不当成名字", () => {
        const nameOf = namesIn(thread(["甲", "第一次让模型自己和自己下棋"]));
        expect(nameOf(spin)).toBe("");
        expect(namesIn(thread())(spin)).toBe("");
    });

    it("题目开头是论文的名字才拆成两级", () => {
        expect(splitName("SPC：自博弈评审", [spin, spc])).toEqual({
            name: "SPC",
            rest: "自博弈评审",
        });
        expect(splitName("自博弈：从 SPIN 到 GASP", [spin, spc])).toBe(
            undefined,
        );
        expect(splitName("知识蒸馏，两篇放在一起看", [spc])).toBe(undefined);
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
