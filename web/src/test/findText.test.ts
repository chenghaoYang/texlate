// 查找时怎样看一段文字：哪些写法算同一个词，长短变过之后位置还对不对，中文里的「全词」。

import { describe, expect, it } from "vitest";
import type { DualChunk } from "../api/client";
import { searchBilingualChunks } from "../reader/logic/bilingualSearch";
import { fold, GAP, matcherOf, type FindRules } from "../reader/logic/findText";

/** 找到的几处，照原文写出来 */
const found = (text: string, query: string, rules: FindRules = {}) =>
    matcherOf(
        query,
        rules,
    )?.(fold(text, rules)).map(({ from, to }) => text.slice(from, to));

describe("抹平之后位置还对得上", () => {
    it("小写比原来长的字母后面，位置不往后错", () => {
        expect(found("İİ in İstanbul: LOSS", "loss")).toEqual(["LOSS"]);
        expect(found("İİ in İstanbul", "istanbul")).toEqual(["İstanbul"]);
        const strict = { matchDiacritics: true };
        expect(found("İİ LOSS", "loss", strict)).toEqual(["LOSS"]);
    });

    it("连字拆成几个字母，命中其中一个就是整个连字", () => {
        expect(found("an e\ufb03cient model", "efficient")).toEqual([
            "e\ufb03cient",
        ]);
        expect(found("a \ufb01t", "f")).toEqual(["\ufb01"]);
        expect(found("and so on…", ".")).toEqual(["…"]);
    });

    it("软连字符、零宽字符和行末断开的词都不挡路", () => {
        const broken = "opti\u00admi\u00adza\u200btion";
        expect(found(broken, "optimization")).toEqual([broken]);
        expect(found("optimi-\n  zation", "optimization")).toEqual([
            "optimi-\n  zation",
        ]);
        expect(found("a self-attention layer", "self-attention")).toEqual([
            "self-attention",
        ]);
    });

    it("两个码元的字不会从中间断开", () => {
        expect(found("𝐿 = 𠮷野", "l")).toEqual(["𝐿"]);
        expect(found("𝐿 = 𠮷野", "𠮷")).toEqual(["𠮷"]);
    });
});

describe("哪些写法算同一个词", () => {
    it("全角和半角、弯引号和直引号、长音符与浊点", () => {
        expect(found("ＧＰＴ　４ 与 gpt 4", "GPT 4")).toEqual([
            "ＧＰＴ　４",
            "gpt 4",
        ]);
        expect(found("it’s “new”", 'it\'s "new"')).toEqual(["it’s “new”"]);
        expect(found("ｶﾞｲﾄﾞ と ガイド", "ガイド")).toEqual(["ｶﾞｲﾄﾞ", "ガイド"]);
        expect(found("が か", "か")).toEqual(["か"]);
    });

    it("重音默认不分，要分时合写与分写的仍是同一个", () => {
        const text = "café cafe\u0301 cafe";
        expect(found(text, "cafe")).toHaveLength(3);
        const strict = { matchDiacritics: true };
        expect(found(text, "cafe", strict)).toEqual(["cafe"]);
        expect(found(text, "café", strict)).toEqual(["café", "cafe\u0301"]);
    });

    it("大小写默认不分，词尾的 σ 也认得", () => {
        expect(found("ΟΔΟΣ οδος", "οδοσ")).toHaveLength(2);
        expect(found("Loss LOSS", "Loss", { caseSensitive: true })).toEqual([
            "Loss",
        ]);
    });

    it("汉字旁边有没有空格都一样，西文之间几个空格都算一个", () => {
        expect(found("使用 Nesterov 加速", "使用Nesterov加速")).toHaveLength(1);
        expect(found("使用Nesterov加速", "使用 Nesterov 加速")).toHaveLength(1);
        expect(found("gradient \n descent", "gradient descent")).toHaveLength(
            1,
        );
        expect(found("gradientdescent", "gradient descent")).toEqual([]);
    });

    it("不会跨过隔断；只打了空格时没有要找的词", () => {
        expect(found(`the end${GAP}start here`, "end start")).toEqual([]);
        expect(matcherOf(" \n ", {})).toBeUndefined();
    });
});

describe("全词", () => {
    const word = { entireWord: true };

    it("西文按空格和标点分", () => {
        expect(found("URL, RL; RLHF RL-based", "RL", word)).toHaveLength(2);
        expect(found("attention, attentions", "attention", word)).toEqual([
            "attention",
        ]);
    });

    it("汉字挨着字母就是词的边界，汉字之间不设边界", () => {
        expect(found("用RL方法，不用URL", "RL", word)).toEqual(["RL"]);
        expect(found("自注意力机制", "注意力", word)).toEqual(["注意力"]);
    });
});

describe("译块里用的是同一套", () => {
    const chunks: DualChunk[] = [
        { seq: 1, en: "A naïve RL agent.", zh: "朴素的ＲＬ智能体。" },
        { seq: 2, en: "See the URL.", zh: "见网址。" },
    ];
    const seqs = (query: string, rules: FindRules = {}) =>
        searchBilingualChunks(chunks, query, rules).map(({ seq }) => seq);

    it("大小写、全词、重音的选项都管用，全角的也查得到", () => {
        expect(seqs("rl")).toEqual([1, 2]);
        expect(seqs("rl", { entireWord: true })).toEqual([1]);
        expect(seqs("rl", { caseSensitive: true })).toEqual([]);
        expect(seqs("naive")).toEqual([1]);
        expect(seqs("naive", { matchDiacritics: true })).toEqual([]);
        expect(searchBilingualChunks(chunks, "RL智能体")[0].snippet).toContain(
            "ＲＬ",
        );
    });
});
