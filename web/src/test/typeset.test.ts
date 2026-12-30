// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createComponent } from "solid-js";
import { render as renderSolid } from "solid-js/web";
import { tidyCopy } from "../i18n/tidy";
import {
    needsGap,
    spaced,
    tidy,
    tidySpaces,
    titleClauses,
    titleWords,
    typeset,
} from "../text/typeset";
import Title from "../ui/Title";

const render = (html: string) => {
    const root = document.createElement("div");
    root.innerHTML = html;
    typeset(root);
    return root;
};
const math = '<span class="katex"><i>x</i></span>';

describe("tidySpaces", () => {
    it("去掉汉字与字母数字之间的空格，保留英文词间与单位后的空格", () => {
        expect(tidySpaces("用 GPT 4o 生成 120 条数据")).toBe(
            "用GPT 4o生成120条数据",
        );
        expect(tidySpaces("提升 3.2% 以上")).toBe("提升3.2% 以上");
    });

    it("数和单位之间不断行，后面跟着的是一个词就照常断", () => {
        expect(tidySpaces("省了 16 MiB 显存，每步 128.2 ms")).toBe(
            "省了16\u00a0MiB显存，每步128.2\u00a0ms",
        );
        expect(tidySpaces("Top 5 baselines")).toBe("Top\u00a05 baselines");
    });

    it("短书名里的空格不让断行，长英文题名照常断", () => {
        expect(tidySpaces("《Gemma 4》在做后者")).toBe(
            "《Gemma\u00a04》在做后者",
        );
        const long = "《Attention Is All You Need》";
        expect(tidySpaces(long)).toBe(long);
    });

    it("系统菜单里没有样式给间隙，再补成空格，已经有的不重复", () => {
        expect(spaced("为2篇做AI精读")).toBe("为 2 篇做 AI 精读");
        expect(spaced("提升 3.2%以上")).toBe("提升 3.2% 以上");
        expect(spaced("Copy arXiv Link")).toBe("Copy arXiv Link");
    });
});

describe("中文文案", () => {
    it("写的时候打了空格，取用时都去掉，插值后的结果也一样", () => {
        const s = tidyCopy({
            one: "这台 Mac 上",
            some: (n: number) => `约 ${n} 秒`,
            deep: { list: ["第 1 页", "Aa"] },
        });
        expect(s.one).toBe("这台Mac上");
        expect(s.some(3)).toBe("约3秒");
        expect(s.deep.list).toEqual(["第1页", "Aa"]);
    });

    it("花括号里填好数字以后，两旁也不留空格；英文的照旧", async () => {
        const wording = async (lang: string) => {
            localStorage.setItem("texlate-lang", lang);
            vi.resetModules();
            const { fmt, t } = await import("../i18n");
            return fmt(t.pane.addBookmark, { n: 3 });
        };
        onTestFinished(() => localStorage.removeItem("texlate-lang"));
        expect(await wording("zh")).toBe("收藏第3页");
        expect(await wording("en")).toBe("Bookmark page 3");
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

    it("引号里的短语和不长的书名整个留在一行", () => {
        expect(titleWords("收益来自记住“试过什么”，还是归因正确？")).toContain(
            "“试过什么”，",
        );
        expect(titleWords("《自训练与自博弈》都谈到蒸馏")).toContain(
            "《自训练与自博弈》",
        );
    });

    it("纯英文标题不切", () => {
        expect(titleWords("Attention Is All You Need")).toHaveLength(1);
    });

    it("词典拆成单字的词不从中间断开，虚词前后仍可断", () => {
        const title = "面向自动化AI研究的具备反思式搜索能力的模块化智能体";
        const parts = titleWords(title);
        expect(parts.join("")).toBe(title);
        expect(parts.some((part) => part.includes("反思式"))).toBe(true);
        expect(parts.some((part) => part.includes("模块化"))).toBe(true);
        expect(titleWords("搜索与学习")).toEqual(["搜索", "与", "学习"]);
        const model = titleWords("把推理写进大语言模型");
        expect(model.some((part) => part.startsWith("大语言"))).toBe(true);
    });

    it("助词跟着前一个词，不单独落到行首", () => {
        const parts = titleWords("验证器自己答错了，多想还有用吗");
        expect(parts.some((part) => /^[了吗]/.test(part))).toBe(false);
    });

    it.each([
        ["近端策略优化算法", "近端|策略|优化|算法"],
        ["推理与测试时算力", "推理|与|测试时|算力"],
        ["思维链提示激发大语言模型的推理能力", "大语言模型的"],
        ["冻结图像编码器的图文预训练", "图文|预训练"],
        ["无需微调的两比特键值缓存量化", "两比特|键值|缓存|量化"],
        ["《FlashAttention》的算子与硬件", "》的|算子|与|硬件"],
        ["第3页的高分辨率图像", "第3页的|高分辨率|图像"],
        ["智能体的上下文学习，值不值", "智能体的|上下文|学习，|值|不值"],
        ["它们省的是哪一步，这一步值不值", "是|哪一步，|这一步"],
        ["省约三成编码加prefill时延", "prefill|时延"],
        ["验证器的强弱决定了一场博弈", "决定了|一场|博弈"],
        ["梯度的后验形式", "梯度的|后验|形式"],
        ["有助于摆脱冷启动", "有助于|摆脱|冷启动"],
        ["并提出新的集合级目标", "并提出|新的|集合级|目标"],
        ["结果见表7的上半部分", "表7的"],
        // 几个词的边上正好拼得出别的词
        ["生成对抗网络", "生成|"],
        ["直接对数据集去重", "对|数据"],
        ["先生成再验证", "先生成|再验证"],
    ])("分词器切碎的术语接回原样：%s", (title, cut) => {
        expect(titleWords(title).join("")).toBe(title);
        expect(titleWords(title).join("|")).toContain(cut);
    });
});

describe("titleClauses", () => {
    it("在逗号、句号处分句，合起来仍是原标题", () => {
        const title = "验证器自己答错了，多想还有用吗";
        const clauses = titleClauses(title).map((words) => words.join(""));
        expect(clauses).toEqual(["验证器自己答错了，", "多想还有用吗"]);
    });

    it("没有停顿的标题只有一句", () => {
        expect(titleClauses("GRPO真的需要那么多技巧吗")).toHaveLength(1);
        expect(titleClauses("Attention Is All You Need")).toHaveLength(1);
    });
});

describe("needsGap", () => {
    it("汉字与字母、数字、单位相接时留空，与标点相接时不留", () => {
        expect(needsGap("使用", "Adam")).toBe(true);
        expect(needsGap("72.4%", "提高")).toBe(true);
        expect(needsGap("使用", "（Adam")).toBe(false);
        expect(needsGap("使用", "优化")).toBe(false);
    });
});

describe("typeset", () => {
    it("行内英文挨着汉字的两侧都补间隙", () => {
        const b = render("使用<b>Adam</b>优化").querySelector("b")!;
        expect(b.className).toBe("gap-s gap-e");
    });

    it("嵌套的行内元素只在最外层补一次", () => {
        const root = render("见<a><b>Table 2</b></a>所示");
        expect(root.querySelector("a")!.className).toBe("gap-s gap-e");
        expect(root.querySelector("b")!.className).toBe("");
    });

    it("相邻的两个行内元素之间只留一次", () => {
        const root = render("<b>方法</b><i>Adam</i>");
        expect(root.querySelector("b")!.className).toBe("");
        expect(root.querySelector("i")!.className).toBe("gap-s");
    });

    it("公式两侧挨着汉字时都补，挨着标点时不补", () => {
        const both = render(`令${math}为输入`).querySelector(".katex")!;
        expect(both.className).toBe("katex gap-s gap-e");
        const none = render(`（${math}，其余不变`).querySelector(".katex")!;
        expect(none.className).toBe("katex");
    });

    it("脚注上标紧跟正文", () => {
        const sup = render("见正文<sup>12</sup>所述").querySelector("sup")!;
        expect(sup.className).toBe("gap-0");
    });

    it("脚注号里面是一个链接时，链接两侧也不留", () => {
        const root = render("正文<sup><a>12</a></sup>所述");
        expect(root.querySelector("sup")!.className).toBe("gap-0");
        expect(root.querySelector("a")!.className).toBe("");
    });

    it("换段后重新开始", () => {
        const root = render("<p>正文</p><p><b>Adam</b></p>");
        expect(root.querySelector("b")!.className).toBe("");
    });

    it("相邻的全角标点收半个字，单位后留空，重复调用结果相同", () => {
        const text = "如《综述》（见附录）。“好”，提升3.2%以上。";
        const root = render(text);
        const of = (name: string) =>
            [...root.querySelectorAll(name)].map((el) => el.textContent);
        expect(of(".squeeze")).toEqual(["》", "）"]);
        expect(of(".gap-e")).toEqual(["%"]);
        const html = root.innerHTML;
        typeset(root);
        expect(root.innerHTML).toBe(html);
        expect(root.textContent).toBe(text);
    });

    it("词与词之间的断点不占位置，间隙照样补上", () => {
        const root = render("使用<wbr><b>Adam</b><wbr>优化");
        expect(root.querySelector("b")!.className).toBe("gap-s gap-e");
        expect(root.querySelector("wbr")!.className).toBe("");
    });

    it("前一个词末尾已经带着间隙时，不再给后一个词补", () => {
        const root = render(
            '从<span class="gap-e">约</span><wbr><span class="gap-e">212.8到</span><wbr>128.2',
        );
        expect(
            [...root.querySelectorAll("span")].map((el) => el.className),
        ).toEqual(["gap-e", "gap-e"]);
    });

    it("代码里不动", () => {
        const root = render(
            "<pre>f（《a》）</pre><p>调用<code>f（《a》）</code></p>",
        );
        expect(root.querySelector(".mark")).toBeNull();
    });
});

describe("tidy", () => {
    const tidied = (html: string) => {
        const root = document.createElement("div");
        root.innerHTML = html;
        tidy(root);
        return root.textContent;
    };

    it("空格落在加粗的边上也去掉，数和单位之间换成不断行的", () => {
        expect(tidied("用 <b>Adam</b> 训练，占 <b>80 GB</b> 显存")).toBe(
            "用Adam训练，占80\u00a0GB显存",
        );
        expect(tidied("运行 <code>sleep 5 s</code> 之后")).toBe(
            "运行sleep 5 s之后",
        );
    });

    it("数写成公式时，后面的单位一样跟着它", () => {
        const number = '<span class="katex">13.7</span>';
        expect(tidied(`从${number} s降到`)).toBe("从13.7\u00a0s降到");
        expect(tidied(`设${math} is`)).toBe("设x is");
    });
});

/** 几块拼成的公式，块与块之间可以换行；写法和 KaTeX 一样 */
const formula = (...pieces: string[]) =>
    `<span class="katex"><span class="katex-html">${pieces
        .map((piece) => `<span class="katex-base">${piece}</span>`)
        .join("")}</span></span>`;

describe("公式的换行", () => {
    /** 写在一行里的几段，公式里照旧能断的地方写成 | */
    const kept = (html: string) => {
        const root = render(html);
        return [...root.querySelectorAll(".glue")]
            .filter((el) => !el.parentElement?.closest(".glue"))
            .map((el) => {
                const line = el.cloneNode(true) as Element;
                for (const free of line.querySelectorAll(".glue-free"))
                    for (const piece of [...free.children]) piece.before("|");
                return line.textContent;
            });
    };
    const long = formula("s(x)=", "f(x_1,x_2)+", "g(y_1,y_2)");
    const x = formula("x");

    it.each([
        ["两边的括号", `精度（${x}）很高`, ["（x）"]],
        ["前面的引号", `称为“${x}”。`, ["“x”。"]],
        ["收过空的括号和它后面的逗号", `（${x}），其余`, ["（x），"]],
        ["脚注号和后面的标点", `最大值${x}<sup>3</sup>：`, ["x3："]],
        ["连着写的字母、数字和连字符", `按top-${x}取`, ["-x"]],
        ["一整个小数", `快<b>2.85${x}</b>，`, ["2.85x，"]],
        [
            "不换行的空格连着的几个词",
            `用${x}H100\u00a0GPU。`,
            ["xH100\u00a0GPU。"],
        ],
        ["前一个公式", `在（${x}${x}）内`, ["（xx）"]],
        ["英文里的括号和句号", `it holds (${x}). Next`, ["(x)."]],
        ["英文里的词尾", `${x}’s, and ${x}-shot-only`, ["x’s,", "x-shot-"]],
    ])("%s和公式写在一行", (_, html, lines) => {
        expect(kept(html)).toEqual(lines);
    });

    it("旁边是空格、汉字，或是另起头的标点时，照常可以换行", () => {
        expect(kept(`令${x}为输入，${x}（见图）“${x} 等”`)).toEqual(["“x"]);
        expect(kept(`用${x}，Adam优化`)).toEqual(["x，"]);
    });

    it("短的公式不从中间拆开，长的从第二块起还能断", () => {
        expect(kept(`设${formula("b=", "64")}时`)).toEqual(["b=64"]);
        expect(kept(`设${long}时`)).toEqual([]);
        expect(kept(`（${long}）`)).toEqual([
            "（s(x)=|f(x_1,x_2)+|g(y_1,y_2)）",
        ]);
    });

    it("表格里的短公式照旧能断，格子才收得窄", () => {
        expect(
            kept(
                `<table><tr><td>${formula("b=", "64")}</td></tr></table>（${formula("b=", "64")}）`,
            ),
        ).toEqual(["（b=64）"]);
    });

    it("拆开的地方原来有间隙的，补在外面那层上", () => {
        const classes = (html: string) => {
            const root = render(html);
            return [".glue", ".katex"].map(
                (name) => root.querySelector(name)!.className,
            );
        };
        expect(classes(`约3${x}快`)).toEqual(["glue gap-s", "katex gap-e"]);
        expect(classes(`第${x}th个`)).toEqual(["glue gap-e", "katex gap-s"]);
        expect(classes(`令${x}，再`)).toEqual(["glue", "katex gap-s"]);
    });

    it("文字不变，重复调用结果相同", () => {
        const html = `约3${x}，“${x}”（${long}），见<b>${x}</b>。`;
        const root = render(html);
        const plain = document.createElement("div");
        plain.innerHTML = html;
        expect(root.textContent).toBe(plain.textContent);
        const once = root.innerHTML;
        typeset(root);
        expect(root.innerHTML).toBe(once);
    });
});

/** 把题目渲染出来，| 是可以换行的地方，~ 是标点后面被接住、不许换行的地方 */
function breaksOf(text: string, clauses = false): string {
    const root = document.createElement("h1");
    const dispose = renderSolid(
        () => createComponent(Title, { text, clauses }),
        root,
    );
    const drawn = root.innerHTML
        .replace(/<wbr>/g, "|")
        .replace(/<span class="ui-join[^>]*>/g, "~")
        .replace(/<[^>]+>/g, "")
        .replaceAll("&nbsp;", "\u00a0")
        .replaceAll("&amp;", "&");
    expect(root.textContent).toBe(drawn.replace(/[|~]/g, ""));
    dispose();
    return drawn;
}

describe("Title", () => {
    it("读出来是完整标题，中西相接处的间隙放在前一个词末尾", () => {
        const root = document.createElement("h1");
        const text = "把 GPT-4 的准确率提升 72.4%以上";
        const dispose = renderSolid(
            () => createComponent(Title, { text }),
            root,
        );
        expect(root.textContent).toBe("把GPT-4的准确率提升72.4%以上");
        const gaps = [...root.querySelectorAll(".gap-e")];
        expect(gaps.map((el) => el.textContent)).toEqual([
            "把",
            "提升",
            "72.4%",
        ]);
        dispose();
    });

    it.each([
        ["分数和区间", "成本降至原来的1/100：3-5步采样", "1/~100：|3-~5步"],
        ["小数和版本号", "从v1.5升到v2.0，提升12.5%。", "v1.~5"],
        ["百分号和句号", "延迟最多降了30%。", "30%~。"],
        ["@ 后面的数", "实现了33.69%的pass@20，高于Recall@5。", "pass@~20，"],
        ["千分位", "审计了3,611条记录", "3,~611"],
        ["误差", "达到88.0%±2.9%才算稳", "88.~0%~±~2.~9%"],
        ["倍数和比值", "快2.15×，占10:1", "2.~15×~，|占10:~1"],
        ["很短的缩写", "按i.i.d.采样的Q&A", "i.~i.~d."],
        ["半角括号", "用大语言模型 (LLMs) 来做", "(~LLMs)"],
        ["全角括号", "先看（A），再看结果有多好", "（~A）~，"],
        ["书名号里的省略号", "《模型应以多快的速度…》等5篇都引用了它", "…~》"],
        ["短引语", "收益来自记住“试过什么”，还是归因正确？", "“~试过什么”~，"],
    ])("不从中间断开：%s", (_, text, kept) => {
        expect(breaksOf(text)).toContain(kept);
    });

    it("长的引语可以拆，引号跟着挨着的词", () => {
        const drawn = breaksOf(
            "收益来自记住“以前试过哪些做法和结果”，还是运气？",
        );
        expect(drawn).toContain("|“~以前|试过|");
        expect(drawn).toMatch(/\|结果”~，\|/);
    });

    it("不长的名字带着版本号，长名字后面可以断开，窄处不至于整串放不下", () => {
        expect(breaksOf("给Gemini Omni 1.1加示例")).toContain("Omni\u00a01.~1");
        expect(breaksOf("EmbeddingGemma 2：统一的嵌入")).toContain(
            "EmbeddingGemma 2：",
        );
    });

    it("不许换行的只有一两个字，放不下的时候总有地方可断", () => {
        const root = document.createElement("h1");
        const text =
            "《超越组相对策略优化》：Llama-3.1-70B-Instruct（v1.5）省约30%";
        const dispose = renderSolid(
            () =>
                createComponent(Title, {
                    text,
                    get children() {
                        return document.createElement("button");
                    },
                }),
            root,
        );
        const stiff = [...root.querySelectorAll(".ui-open, .ui-last")];
        expect(stiff.map((el) => el.textContent)).toEqual(["《", "（", "0%"]);
        dispose();
    });

    it("很长的模型名放不下时在连字符后面断，短的整个留着", () => {
        const drawn = breaksOf(
            "换成Llama-3.1-70B-Instruct以后，Image-First更快",
        );
        expect(drawn).toContain("Llama-|3.~1-|70B-|Instruct");
        expect(drawn).toContain("Image-First");
    });

    it("前括号左边的空要收掉，在行首时才和别的行对齐；前面是外文时也能另起一行", () => {
        const root = document.createElement("h1");
        const text = "用MoE（混合专家）与《超越组相对策略优化》比";
        const dispose = renderSolid(
            () => createComponent(Title, { text }),
            root,
        );
        expect(
            [...root.querySelectorAll(".ui-open")].map((el) => el.textContent),
        ).toEqual(["（", "《"]);
        dispose();
        expect(breaksOf(text)).toContain("MoE|（~");
    });

    it("右括号紧跟着逗号时，收掉两个标点之间多出的半个字", () => {
        const root = document.createElement("p");
        const text = "这是一个大型语言模型（LLM），《它》。也叫（R1）模型";
        const dispose = renderSolid(
            () => createComponent(Title, { text }),
            root,
        );
        expect(
            [...root.querySelectorAll(".squeeze")].map((el) => el.textContent),
        ).toEqual(["LLM）", "它》"]);
        dispose();
    });

    it("换行写的标题照样换行，每行各自分句", () => {
        const root = document.createElement("h1");
        const text = "先看编码器。\n再看免训练版，\n  会不会掉？";
        const dispose = renderSolid(
            () => createComponent(Title, { text, clauses: true }),
            root,
        );
        expect(
            [...root.querySelectorAll("br, .ui-clause")].map(
                (el) => el.textContent,
            ),
        ).toEqual(["先看编码器。", "", "再看免训练版，", "", "会不会掉？"]);
        dispose();
    });

    it("跟在标题后面的标签和最后两个字连在一起，中文外文都一样", () => {
        const kept = (text: string, clauses: boolean) => {
            const root = document.createElement("h1");
            const dispose = renderSolid(
                () =>
                    createComponent(Title, {
                        text,
                        clauses,
                        get children() {
                            const chip = document.createElement("button");
                            chip.textContent = "p.8";
                            return chip;
                        },
                    }),
                root,
            );
            const whole = root.querySelector("button")!.parentElement!;
            const kept = [whole.className, whole.textContent];
            expect(root.textContent).toBe(`${text}p.8`);
            dispose();
            return kept;
        };
        expect(kept("对比着总结教训，奖牌比例达到一半", true)).toEqual([
            "ui-last",
            "一半p.8",
        ]);
        expect(kept("Beats every baseline tested", false)).toEqual([
            "ui-last",
            "edp.8",
        ]);
    });

    it("说明文字的最后一行不会只剩一两个字", () => {
        const last = (text: string) => breaksOf(text).split("|").at(-1);
        expect(last("比原版省约三成编码加prefill时延，均分仅略升。")).toBe(
            "均分仅略升。",
        );
        expect(last("我们又重新做了一遍长期对弈。")).toBe("长期对弈。");
        // 末一个词够长就不再往前连
        expect(last("现在换成了LiteFrame。")).toBe("LiteFrame。");
        // 连上前一个词就太长时不连
        expect(last("推理时延低于Llama-3.1-70B-Instruct吗")).toBe("Instruct吗");
        // 本来就很短的字，不连到只在第一行剩一两个字
        expect(breaksOf("8B教师，写代码")).toBe("8B|教师，|写代码");
        expect(breaksOf("大模型蒸馏")).toBe("大模型|蒸馏");
        // 题目照旧，每句内由浏览器匀开
        expect(breaksOf("我们又重新做了一遍长期对弈。", true)).toContain(
            "长期|",
        );
    });
});
