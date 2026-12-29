// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { tidySpaces, titleWords, typeset } from "../text/typeset";

const render = (html: string) => {
    const root = document.createElement("div");
    root.innerHTML = html;
    typeset(root);
    return root;
};

describe("tidySpaces", () => {
    it("去掉汉字与字母数字之间的空格，保留英文词间空格", () => {
        expect(tidySpaces("用 GPT 4o 生成 120 条数据")).toBe(
            "用GPT 4o生成120条数据",
        );
        expect(tidySpaces("提升 3.2% 以上")).toBe("提升3.2%以上");
    });
});

describe("titleWords", () => {
    it("合起来仍是原标题", () => {
        const title = "把推理（Reasoning）写进大语言模型：一种自回归方法";
        expect(titleWords(title).join("")).toBe(title);
    });

    it("标点不落在段首，左括号不落在段尾", () => {
        const parts = titleWords("稀疏注意力（MoE）为何有效？《综述》与实验");
        expect(parts.some((part) => /^[）？》]/.test(part))).toBe(false);
        expect(parts.some((part) => /[（《]$/.test(part))).toBe(false);
    });

    it("纯英文标题不切", () => {
        expect(titleWords("Attention Is All You Need")).toHaveLength(1);
    });
});

describe("typeset", () => {
    it("汉字后面的行内英文在开头补间隙，结尾由浏览器处理", () => {
        const b = render("使用<b>Adam</b>优化").querySelector("b")!;
        expect(b.className).toBe("gap-s");
    });

    it("嵌套的行内元素只在最外层补一次", () => {
        const root = render("见<a><b>Table 2</b></a>所示");
        expect(root.querySelectorAll(".gap-s")).toHaveLength(1);
        expect(root.querySelector("a")!.className).toBe("gap-s");
    });

    it("公式两侧挨着汉字时都补，挨着标点时不补", () => {
        const math = '<span class="katex"><i>x</i></span>';
        const both = render(`令${math}为输入`).querySelector(".katex")!;
        expect(both.classList.contains("gap-s")).toBe(true);
        expect(both.classList.contains("gap-e")).toBe(true);
        const none = render(`（${math}，其余不变`).querySelector(".katex")!;
        expect(none.className).toBe("katex");
    });

    it("脚注上标与换段不补", () => {
        expect(
            render("见正文<sup>12</sup>").querySelector(".gap-s"),
        ).toBeNull();
        expect(
            render("<p>正文</p><p><b>Adam</b></p>").querySelector(".gap-s"),
        ).toBeNull();
    });

    it("相邻的全角标点收半个字，文字内容不变，重复调用结果相同", () => {
        const root = render("如《综述》（见附录）。“好”，完。");
        const marks = [...root.querySelectorAll(".squeeze")].map(
            (el) => el.textContent,
        );
        expect(marks).toEqual(["》", "）"]);
        const html = root.innerHTML;
        typeset(root);
        expect(root.innerHTML).toBe(html);
        expect(root.textContent).toBe("如《综述》（见附录）。“好”，完。");
    });

    it("代码里不动", () => {
        const root = render(
            "<pre>f（《a》）</pre><p>调用<code>f（《a》）</code></p>",
        );
        expect(root.querySelector(".squeeze")).toBeNull();
    });
});
