// @vitest-environment jsdom
// 正文的排版：出处标签跟着谁、段末怎样收、英文段落怎样标。
import { describe, expect, it, vi } from "vitest";
import type { Cite, ProseBlock } from "../api/client";
import BlockView from "../blocks/BlockView";
import { mountToBody } from "./helpers";

const cite = (page: number): Cite => ({
    paper: "arxiv:1",
    page,
    quote: "A sentence from the paper.",
    found: true,
    numbers: false,
    said: [],
});
const draw = (text: string, pages: number[] = []) => {
    const block: ProseBlock = { type: "prose", text, cites: pages.map(cite) };
    mountToBody(() => <BlockView block={block} context={{ papers: {} }} />);
    return document.querySelector<HTMLElement>(".bk-prose")!;
};
const texts = (root: Element, selector: string) =>
    [...root.querySelectorAll(selector)].map((el) => el.textContent);
/** 看得见的字；标签前面那个只管折行的零宽空格不算 */
const words = (el: Element) => el.textContent.replaceAll("\u200b", "");
/** 每个标签和它同在一行、不会拆开的那几个字 */
const seats = (root: Element) =>
    [...root.querySelectorAll(".bk-cite")].map((chip) =>
        words(chip.closest(".bk-keep")!),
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
        const root = draw("采样 64 次 [1]，每题耗时 2.4 s [2]", [2, 3]);
        expect(seats(root)).toEqual(["64次 p.2，", "2.4\u00a0s p.3"]);
    });

    it("和后面那句之间留空，段末不留", () => {
        const root = draw("甲方更强。[1]乙方更快。[2]", [1, 2]);
        expect(root.querySelectorAll(".bk-gap")).toHaveLength(1);
        expect(words(root)).toBe("甲方更强。p.1 乙方更快。p.2");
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

describe("尖括号", () => {
    it.each([
        "模型先输出 <think> 再写答案，最后用 </think> 收尾。",
        "把图片换成 <image> 占位符，开头是 <s>。",
        "返回 Vec<T> 类型。",
        "当 a<b 且 c>d 时成立。",
        "x<b and c>d",
        "<think>\n先想一想\n</think>",
        "<answer>42</answer> 写在最后。",
    ])("%j 照原样写出来", (source) => {
        const bare = (value: string) => value.replace(/\s/g, "");
        expect(bare(draw(source).textContent)).toBe(bare(source));
    });

    it("只管样式的标签不写出来，<br> 换行", () => {
        const root = draw('H<sub>2</sub>O<br>第二行<span class="x">字</span>');
        expect(root.textContent).toBe("H2O第二行字");
        expect(root.querySelectorAll("br")).toHaveLength(1);
        expect(root.querySelector("[class=x]")).toBeNull();
    });

    it("尖括号里的内容不会变成元素", () => {
        const root = draw(
            '<img src=x onerror="alert(1)"> 和 <script>x</script>',
        );
        expect(root.querySelector("img, script")).toBeNull();
        expect(root.textContent).toContain("<script>x</script>");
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

    it.each([
        ["横线", "- DAPO\n-《超越》：先训教师\n•“自评”", "ul > li", 3],
        ["序号", "1、先训教师\n2、再蒸给学生", "ol > li", 2],
        ["小数和负数不是列表", "3.5 倍的速度\n\n-2 分", "li", 0],
    ])("列表的符号紧挨着中文写，也认得是列表：%s", (_, text, item, count) => {
        expect(draw(text).querySelectorAll(item)).toHaveLength(count);
    });

    it("写在正文里的表格照原样列出，字不会丢", () => {
        const root = draw("| 方法 | 分数 |\n| --- | --- |\n| 甲 | 50 |");
        expect(root.textContent).toContain("| 甲 | 50 |");
    });

    it("直接写在正文里的网址不写协议", () => {
        const link = draw("见 https://www.example.com/a/b").querySelector("a")!;
        expect(link.textContent).toBe("example.com/a/b");
        expect(link.getAttribute("href")).toBe("https://www.example.com/a/b");
    });
});

describe("公式的位置", () => {
    // 摆上页面排过一次再改，WebKit 会把公式留在改之前的位置，压在后面的字上
    it("间隙和标点在摆上页面以前就补好", () => {
        const placed: boolean[] = [];
        const split = Text.prototype.splitText;
        vi.spyOn(Text.prototype, "splitText").mockImplementation(function (
            this: Text,
            at,
        ) {
            placed.push(this.isConnected);
            return split.call(this, at);
        });
        const root = draw("误差（见附录）；聚类$95\\%$置信区间。");
        vi.restoreAllMocks();
        expect(root.querySelector(".squeeze")).not.toBeNull();
        expect(
            root.querySelector(".gap-s .katex, .gap-s.katex"),
        ).not.toBeNull();
        expect(placed.length).toBeGreaterThan(0);
        expect(placed).not.toContain(true);
    });
});
