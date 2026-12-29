// @vitest-environment jsdom
// 正文的排版：出处标签跟着谁、段末怎样收、英文段落怎样标。
import { describe, expect, it } from "vitest";
import type { Cite, ProseBlock } from "../api/client";
import BlockView from "../blocks/BlockView";
import { mountToBody } from "./helpers";

const cite = (page: number): Cite => ({
    paper: "arxiv:1",
    page,
    quote: "A sentence from the paper.",
    found: true,
    numbers: false,
});
const draw = (text: string, pages: number[] = []) => {
    const block: ProseBlock = { type: "prose", text, cites: pages.map(cite) };
    mountToBody(() => <BlockView block={block} context={{ papers: {} }} />);
    return document.querySelector<HTMLElement>(".bk-prose")!;
};
const texts = (root: Element, selector: string) =>
    [...root.querySelectorAll(selector)].map((el) => el.textContent);
/** 每个标签和它同在一行、不会拆开的那几个字 */
const seats = (root: Element) =>
    [...root.querySelectorAll(".bk-cite")].map(
        (chip) => chip.closest(".bk-keep")!.textContent,
    );

describe("出处标签", () => {
    it("跟前面的词写在同一行，句号右边的空收掉", () => {
        const root = draw("最强的对照是另一种方法。[1]", [8]);
        expect(seats(root)).toEqual(["方法。p.8"]);
        expect(texts(root, ".bk-keep .squeeze")).toEqual(["。"]);
    });

    it("标签前面连着几个标点时，每个右边的空都收掉", () => {
        const root = draw("只训了八百轮（见附录）。[1]", [19]);
        expect(texts(root, ".bk-keep .squeeze")).toEqual(["）", "。"]);
    });

    it("前面是数时，数和单位都带上", () => {
        const root = draw("每题固定采样 64 次 [1]", [2]);
        expect(seats(root)).toEqual(["64次 p.2"]);
    });

    it("和后面那句之间留空，段末不留", () => {
        const root = draw("甲方更强。[1]乙方更快。[2]", [1, 2]);
        expect(root.querySelectorAll(".bk-gap")).toHaveLength(1);
        expect(root.textContent).toBe("甲方更强。p.1 乙方更快。p.2");
    });

    it("后面紧跟着标点时，标点和标签在同一行，不另留空", () => {
        const root = draw("可能已经出现在语料里 [1]，所以要打折扣。", [12]);
        expect(seats(root)).toEqual(["语料里 p.12，"]);
        expect(root.querySelector(".bk-gap")).toBeNull();
    });

    it("并列几处时，词跟着第一个，标点跟着最后一个", () => {
        const root = draw("两组结果一致 [1][2]。", [3, 9]);
        expect(seats(root)).toEqual(["一致 p.3", "p.9。"]);
    });

    it("后面是全角括号时，括号自己带着空，不再加", () => {
        const root = draw("甲方更强。[1]（只比较小模型）", [1]);
        expect(root.querySelector(".bk-gap")).toBeNull();
    });

    it("加粗的结论后面跟标签，标签仍然跟着结论的最后一个词", () => {
        const root = draw("**先看题目难不难。**[1] 简单题不必多想。", [1]);
        expect(seats(root)).toEqual(["难不难。p.1"]);
        expect(texts(root, ".bk-keep strong")).toEqual(["难不难。"]);
    });

    it("没有对应的出处时照原样写出", () => {
        expect(draw("这句话 [4]，没有出处。").textContent).toBe(
            "这句话[4]，没有出处。",
        );
    });
});

describe("段落", () => {
    it("最后一个词不拆开，免得末行只剩一个字", () => {
        const root = draw("再按难度挑比例：\n\n- 每步取 256 条；");
        expect(texts(root, ".bk-keep")).toEqual(["比例：", "256条；"]);
    });

    it("汉字与数字、百分号之间手打的空格收掉，西文之间的留着", () => {
        const root = draw("准确率从 44% 升到 63%，用 beam search 时。");
        expect(root.textContent).toBe("准确率从44%升到63%，用beam search时。");
    });

    it("数和它的单位不拆到两行", () => {
        const root = draw("端到端从 516.4 ms 降到 314.9 ms，一共 32 frames。");
        expect(root.textContent).toBe(
            "端到端从516.4\u00a0ms降到314.9\u00a0ms，一共32 frames。",
        );
    });

    it("整段英文标明语言，中英夹杂的不标", () => {
        const root = draw(
            "Easy questions gain more.\n\n用 beam search 时更明显。\n\n- One item\n- 一条",
        );
        expect(
            [...root.querySelectorAll("p, li")].map((el) =>
                el.getAttribute("lang"),
            ),
        ).toEqual(["en", null, "en", null]);
    });

    it("几乎全是汉字的段落两端对齐，夹着长英文名或西文太多的靠左", () => {
        const han =
            "先把每一帧各自编码，再用一个很小的网络把相邻几帧合在一起，这样编码器只要跑一遍就够了";
        const root = draw(
            [
                `${han}，耗时少了 40%。`,
                `${han}，它不动 Image-FirstEncoder。`,
                "从 669.8 减到 327.4 ms，比 SPIN 和 MARS 都快。",
            ].join("\n\n"),
        );
        expect(
            [...root.querySelectorAll("p")].map((p) =>
                p.classList.contains("bk-even"),
            ),
        ).toEqual([true, false, false]);
    });

    it("段首加粗、后面空一格的几个字是写在段里的小标题", () => {
        const root = draw(
            "**怎么做** 先分段再打分。\n\n**先分段**再打分。\n\n**《甲书》** 是一本。",
        );
        expect(texts(root, ".bk-lead")).toEqual(["怎么做", "《甲书》"]);
        expect(root.querySelectorAll(".bk-lead.hollow")).toHaveLength(1);
        expect(texts(root, "p > strong:not(.bk-lead)")).toEqual(["先分段"]);
    });

    it("一段只有一句加粗时是小标题，写成整句的仍是正文", () => {
        const root = draw("**怎么做**\n\n先分段。\n\n**先分段，再打分。**");
        expect(texts(root, "h3")).toEqual(["怎么做"]);
        expect(root.querySelectorAll("p")).toHaveLength(2);
    });

    it("段首的左括号收掉左边空着的半个字", () => {
        const root = draw(
            "（只比较小模型）结论一样。\n\n**「甲」** 说的是乙。",
        );
        expect(texts(root, ".bk-open")).toEqual(["（", "「"]);
    });

    it("直接写在正文里的网址不写协议", () => {
        const link = draw("见 https://www.example.com/a/b").querySelector("a")!;
        expect(link.textContent).toBe("example.com/a/b");
        expect(link.getAttribute("href")).toBe("https://www.example.com/a/b");
    });
});
