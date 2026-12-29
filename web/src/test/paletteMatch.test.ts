// @vitest-environment jsdom
// 命令面板：一段输入和一个名字对不对得上，以及谁排在前面。
import { beforeEach, describe, expect, it } from "vitest";
import {
    forget,
    habit,
    remember,
    resetHabits,
} from "../shell/palette/frecency";
import { firstShown, match, prepare, readQuery } from "../shell/palette/match";
import { pinyin } from "../shell/palette/pinyin";
import {
    byRank,
    rate,
    searchAll,
    type Kind,
    type Result,
} from "../shell/palette/results";

const find = (typed: string, name: string) =>
    match(readQuery(typed), prepare(name));
/** 名字里加粗的那几个字 */
const hit = (typed: string, name: string) =>
    find(typed, name)
        ?.marks.map((i) => name[i])
        .join("");

describe("拼音", () => {
    it("常用字都读得出，随浏览器自带的排序表走样会在这里露馅", () => {
        const read = (text: string) =>
            [...text].map((char) => pinyin(char)[0]).join(" ");
        expect(read("论文阅读翻译分组设置今日星图提问榜单稍后")).toBe(
            "lun wen yue du fan yi fen zu she zhi jin ri xing tu ti wen bang dan shao hou",
        );
        expect(read("模型注意力扩散蒸馏强化学习推理视频图像语言代理基准")).toBe(
            "mo xing zhu yi li kuo san zheng liu qiang hua xue xi tui li shi pin tu xiang yu yan dai li ji zhun",
        );
        expect(read("啊吖坐做座作嘬齄")).toBe("a a zuo zuo zuo zuo zuo zha");
    });

    it("多音字两种读法都认，ü 写作 v", () => {
        expect(pinyin("长")).toEqual(expect.arrayContaining(["zhang"]));
        expect(pinyin("长")).toEqual(expect.arrayContaining(["chang"]));
        expect(pinyin("率")).toEqual(expect.arrayContaining(["lv", "shuai"]));
        expect(pinyin("女")).toContain("nv");
    });

    it("不是汉字时没有读音", () => {
        expect(pinyin("a")).toEqual([]);
        expect(pinyin("，")).toEqual([]);
    });
});

describe("对不对得上", () => {
    it("原文不分大小写和全半角", () => {
        expect(hit("ＶＩＤＥＯ", "Long Video Benchmarks")).toBe("Video");
    });

    it("拼音可以打全拼、首字母，也可以混着打，最后一个音节打到一半也算", () => {
        const name = "高效推理";
        expect(hit("gaoxiaotuili", name)).toBe(name);
        expect(hit("gxtl", name)).toBe(name);
        expect(hit("gaoxtuili", name)).toBe(name);
        expect(hit("gao xiao tui", name)).toBe("高效推");
        expect(hit("gaoxiaotu", name)).toBe("高效推");
        expect(hit("tuili", name)).toBe("推理");
        expect(hit("tl", name)).toBe("推理");
    });

    it("中英夹杂的名字顺着打", () => {
        expect(hit("vlmyushipin", "VLM 与视频理解")).toBe("VLM与视频");
        expect(hit("shipin", "VLM 与视频理解")).toBe("视频");
    });

    it("音节的次序不对就不算", () => {
        expect(find("litui", "推理")).toBeUndefined();
        expect(find("tuilix", "推理")).toBeUndefined();
    });

    it("只打一个字母时只看第一个字，免得什么都对上", () => {
        expect(hit("t", "推理")).toBe("推");
        expect(find("l", "推理")).toBeUndefined();
    });

    it("几个词可以不按次序打", () => {
        expect(hit("decoding speculative", "Speculative Decoding")).toBe(
            "SpeculativeDecoding",
        );
        expect(find("decoding video", "Speculative Decoding")).toBeUndefined();
    });

    it("全等好过开头，开头好过中间，词首好过词中", () => {
        expect(find("推理", "推理")!.level).toBe(3);
        expect(find("推理", "推理细节")!.level).toBe(2);
        expect(find("推理", "高效推理")!.level).toBe(1);
        expect(find("fast", "How Fast")!.score).toBeGreaterThan(
            find("fast", "Breakfast")!.score,
        );
        // 同样的字出现两次时，加粗词首的那一处
        expect(find("ent", "Efficient Entity")!.marks[0]).toBe(10);
    });
});

describe("长标题里的命中处", () => {
    const title =
        "Give the Drafter a Second Chance to Guess: Parallel Reconsideration for Speculative Decoding";
    const shown = (typed: string, text: string) =>
        text.slice(firstShown(text, find(typed, text)!.marks));

    it("落在省略号后面时，从它前面一点的地方开始显示，不切开单词", () => {
        const rest = shown("speculative decoding", title);
        expect(rest).toMatch(/^[A-Z][a-z]+ .*Speculative Decoding$/);
        expect(rest.length).toBeLessThanOrEqual(56);
        expect(title).toContain(` ${rest}`);
    });

    it("本来就看得见的从头显示", () => {
        expect(shown("drafter", title)).toBe(title);
        expect(shown("tuili", "LLM / VLM 高效推理")).toBe("LLM / VLM 高效推理");
        expect(firstShown(title, [])).toBe(0);
    });
});

describe("排序", () => {
    const item = (
        label: string,
        over: Partial<Result> = {},
        kind: Kind = "command",
    ): Result => ({ id: label, kind, label, run: () => {}, ...over });
    const order = (typed: string, ...items: Result[]) =>
        items
            .flatMap((each) => rate(readQuery(typed), each) ?? [])
            .sort(byRank)
            .map((found) => found.result.label);
    const NOW = 1_800_000_000_000;
    const DAY = 86_400_000;

    beforeEach(() => {
        localStorage.clear();
        resetHabits();
    });

    it("名字对得越准越靠前，关键词排在名字后面", () => {
        expect(
            order(
                "video",
                item("Speculative Decoding", { words: ["video"] }),
                item("Long Video Models"),
                item("Video Models"),
                item("Video"),
            ),
        ).toEqual([
            "Video",
            "Video Models",
            "Long Video Models",
            "Speculative Decoding",
        ]);
    });

    it("靠别的叫法找到时写出是哪个叫法；名字本身就对上时不写", () => {
        const command = item("移到分组…", { names: ["归类", "移动"] });
        expect(rate(readQuery("归类"), command)!.via).toBe("归类");
        expect(rate(readQuery("移"), command)!.via).toBeUndefined();
    });

    it("同样对得上时常用的靠前，很久没用的渐渐让出来", () => {
        const both = [item("Copy Link"), item("Copy Title")];
        expect(order("copy", ...both)[0]).toBe("Copy Link");
        remember("", "Copy Title", Date.now());
        expect(order("copy", ...both)[0]).toBe("Copy Title");

        remember("x", "old", NOW - 80 * DAY);
        remember("x", "new", NOW);
        expect(habit("x", "new", NOW)).toBeGreaterThan(habit("x", "old", NOW));
        expect(habit("x", "old", NOW + 30 * DAY)).toBe(0);
    });

    it("同一个输入反复选同一个，它会越过名字更像的；重置后回到原样", () => {
        const both = [item("Read"), item("Mark as Read")];
        expect(order("read", ...both)[0]).toBe("Read");
        for (let i = 0; i < 4; i++) remember("read", "Mark as Read");
        remember("read", "Mark as Read");
        // 全等的仍在更高一档，只比它低一档的会被越过
        expect(order("rea", ...both)[0]).toBe("Read");
        const near = [item("Read Now"), item("Mark as Read")];
        expect(order("read", ...near)[0]).toBe("Mark as Read");
        forget("Mark as Read");
        expect(order("read", ...near)[0]).toBe("Read Now");
    });

    it("记录写坏了也照常工作", () => {
        localStorage.setItem("texlate-palette-uses", "{oops");
        resetHabits();
        expect(habit("read", "x")).toBe(0);
        remember("read", "x");
        resetHabits();
        expect(habit("read", "x")).toBeGreaterThan(0);
    });

    it("别的论文里同名的章节再像，也排在论文和分组后面；正在读的这篇不受限", () => {
        const paper = item("高效推理综述", {}, "paper");
        const group = item("LLM 高效推理", {}, "group");
        const far = item("推理", { id: "far" }, "chapter");
        const near = item("推理", { id: "near", near: true }, "chapter");
        const kinds = (...items: Result[]) =>
            searchAll(readQuery("tuili"), items, new Set()).map(
                ({ kind }) => kind,
            );
        expect(kinds(far, group, paper).at(-1)).toBe("chapter");
        expect(kinds(near, group, paper)[0]).toBe("chapter");
    });

    it("每类先列几条，只多出一条时直接列出来", () => {
        const papers = (n: number) =>
            Array.from({ length: n }, (_, i) =>
                item(`Video ${i}`, {}, "paper"),
            );
        const [few] = searchAll(readQuery("video"), papers(7), new Set());
        expect([few!.rows.length, few!.more]).toEqual([7, 0]);
        const [many] = searchAll(readQuery("video"), papers(9), new Set());
        expect([many!.rows.length, many!.more]).toEqual([6, 3]);
        const [all] = searchAll(
            readQuery("video"),
            papers(9),
            new Set(["paper"]),
        );
        expect([all!.rows.length, all!.more]).toEqual([9, 0]);
    });
});
