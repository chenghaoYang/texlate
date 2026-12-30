// @vitest-environment jsdom
// 重排阅读的版面：内容块排成的 DOM 里文字、编号和引用都在，读不懂的写法照原样露出来。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DocBlock, DocReference, ReadingDocument } from "../api/client";
import { contentsOf, layOut, mainPart } from "../reader/reading/page";
import { rd } from "../reader/reading/strings";

const text = (en: string, zh: string | null = null, seq = 1) => ({
    seq,
    en: [en],
    zh: zh === null ? null : [zh],
});
const para = (
    id: string,
    body: ReturnType<typeof text>,
): Extract<DocBlock, { type: "para" }> => ({ type: "para", id, text: body });
const reference = (number: number): DocReference => ({
    key: `k${number}`,
    number,
    name: { en: `Author ${number} et al.`, zh: `Author ${number} 等` },
    year: "2024",
    text: [`Entry ${number}`],
});

async function page(blocks: DocBlock[], references: DocReference[] = []) {
    const body = document.createElement("div");
    const doc: ReadingDocument = {
        title: null,
        authors: [],
        published: "",
        blocks,
        references,
        labels: {},
    };
    const done = await layOut(
        doc,
        body,
        () => false,
        () => {},
    );
    return { body, page: done! };
}

describe("段落", () => {
    it("先只写译文，要看原文时再补上，两种语言标着同一个译块", async () => {
        const { body, page: laid } = await page([
            para("b1", text("Trees grow.", "树会生长。", 7)),
        ]);
        const pair = body.querySelector<HTMLElement>(".read-pair")!;
        expect(pair.textContent).toBe("树会生长。");
        laid.sheet.originals.get(pair)!();
        const [zh, en] = [...pair.children] as HTMLElement[];
        expect([zh.lang, zh.dataset.side, zh.dataset.chunk]).toEqual([
            "zh",
            "translated",
            "7",
        ]);
        expect([en.textContent, en.lang, en.dataset.side]).toEqual([
            "Trees grow.",
            "en",
            "original",
        ]);
    });

    it("没有译文的段落直接写原文", async () => {
        const { body } = await page([para("b1", text("Only English."))]);
        expect(body.textContent).toBe("Only English.");
    });

    it("公式里面还套着会自动编号的环境时，只显示论文自己的编号", async () => {
        const inner = "\\begin{align}a &= b \\\\ c &= d\\end{align}";
        const rows = (number: string) => [
            {
                type: "display" as const,
                env: "",
                rows: [{ tex: inner, number }],
            },
        ];
        const { body } = await page([
            {
                type: "para",
                id: "b1",
                text: { seq: 1, en: rows(""), zh: null },
            },
            {
                type: "para",
                id: "b2",
                text: { seq: 2, en: rows("2a"), zh: null },
            },
        ]);
        const [plain, tagged] = body.querySelectorAll(".read-math");
        expect(plain.querySelector(".eqn-num, .katex-tag")).toBeNull();
        expect(tagged.querySelector(".eqn-num")).toBeNull();
        expect(tagged.querySelector(".katex-tag")?.textContent).toBe("(2a)");
    });

    it("独占一行的公式把段落断开，两种语言共用一份，编号留在行末", async () => {
        const formula = {
            type: "display" as const,
            env: "equation",
            rows: [{ tex: "a=b", number: "3" }],
        };
        const { body } = await page([
            {
                type: "para",
                id: "b1",
                text: {
                    seq: 1,
                    en: ["We have ", formula, ", which holds."],
                    zh: ["我们有", formula, "，它成立。"],
                },
            },
        ]);
        expect(body.querySelectorAll(".read-math")).toHaveLength(1);
        expect(body.querySelector(".katex-tag")!.textContent).toContain("3");
        const lines = [...body.querySelectorAll(".read-pair")];
        expect(lines.map((line) => line.textContent)).toEqual([
            "我们有",
            "它成立。",
        ]);
    });

    it("排不出来的公式与命令照原样显示", async () => {
        const { body } = await page([
            {
                type: "para",
                id: "b1",
                text: {
                    seq: 1,
                    en: [
                        { type: "math", tex: "\\frac{1" },
                        { type: "tex", text: "\\mystery{x}" },
                    ],
                    zh: null,
                },
            },
        ]);
        const raw = [...body.querySelectorAll(".read-raw")];
        expect(raw.map((box) => box.textContent)).toEqual([
            "\\frac{1",
            "\\mystery{x}",
        ]);
    });
});

describe("引文与脚注", () => {
    const refs = [1, 2, 3, 4].map(reference);

    it("连着三个以上的编号合成一段，文献表里没有的写出键名", async () => {
        const { body } = await page(
            [
                {
                    type: "para",
                    id: "b1",
                    text: {
                        seq: 1,
                        en: [
                            {
                                type: "cite",
                                style: "paren",
                                keys: ["k4", "k1", "k2", "k3", "gone"],
                            },
                        ],
                        zh: null,
                    },
                },
            ],
            refs,
        );
        expect(body.textContent).toBe("[1–4, gone]");
        const link = body.querySelector<HTMLElement>(".cite-ref")!;
        expect(link.dataset.key).toBe("k1,k2,k3,k4");
    });

    it("脚注通篇编号，全文列在这一章末尾", async () => {
        const note = (words: string) => ({
            type: "note" as const,
            children: [words],
        });
        const { body } = await page([
            {
                type: "para",
                id: "b1",
                text: {
                    seq: 1,
                    en: ["One", note("First.")],
                    zh: ["一", note("第一。")],
                },
            },
            {
                type: "heading",
                id: "b2",
                level: 1,
                number: "2",
                appendix: false,
                text: text("Next", "下一章"),
            },
            para("b3", text("After")),
        ]);
        expect(body.querySelector("sup")!.textContent).toBe("1");
        const notes = body.querySelector(".read-notes")!;
        expect(notes.textContent).toBe("1第一。");
        expect(notes.nextElementSibling!.textContent).toBe("2下一章");
    });
});

describe("图表", () => {
    it("图注在图下，表注在表上，各带编号", async () => {
        const table: DocBlock = {
            type: "table",
            id: "b2",
            head: 1,
            align: ["l", "l"],
            rows: [
                { cells: [{ en: ["Model"] }, { en: ["Score"] }] },
                { cells: [{ en: ["Ours"] }, { en: ["91.2"] }] },
            ],
        };
        const { body } = await page([
            {
                type: "float",
                id: "b1",
                kind: "table",
                number: "4",
                caption: text("Results", "结果"),
                blocks: [table],
            },
        ]);
        const [caption, frame] = body.querySelector("figure")!.children;
        expect(caption.textContent).toBe("表4结果");
        const cells = [...frame.querySelectorAll<HTMLElement>("th, td")];
        expect(cells.map((cell) => cell.textContent)).toEqual([
            "Model",
            "Score",
            "Ours",
            "91.2",
        ]);
        expect(cells.at(-1)!.style.textAlign).toBe("end");
    });

    it("论文自己起了叫法的图按它的叫法写", async () => {
        const { body } = await page([
            {
                type: "float",
                id: "b1",
                kind: "listing",
                name: { en: "Prompt", zh: "Prompt" },
                number: "1",
                caption: text("What we sent", "发送的内容"),
                blocks: [{ type: "code", id: "b2", code: "say hi" }],
            },
        ]);
        const caption = body.querySelector("figcaption")!;
        expect(caption.textContent).toBe("Prompt 1发送的内容");
    });

    it("带误差、单位、强调的数字都算数字，写在一行里并靠右；名字和说明不算", async () => {
        const math = (tex: string) => [{ type: "math" as const, tex }];
        const numbers = [
            math("\\underline{17.5} \\pm 0.9"),
            math("\\mathbf{37.4\\rightarrow39.8\\%}"),
            ["45.5%"],
            ["274 / 276 (99.3%)"],
            ["2961.4 (+2961.4 ms)"],
            ["18B/320B"],
        ];
        const words = [
            ["GPT-5"],
            ["36 vCPUs, 512GB of RAM"],
            ["约 45%"],
            math("\\alpha = 0.1"),
        ];
        const table = (rows: typeof numbers | typeof words): DocBlock => ({
            type: "table",
            id: "b1",
            head: 0,
            align: ["l"],
            rows: rows.map((en) => ({ cells: [{ en }] })),
        });
        const cells = async (rows: typeof numbers | typeof words) => [
            ...(await page([table(rows)])).body.querySelectorAll("td"),
        ];
        for (const cell of await cells(numbers)) {
            expect([...cell.classList], cell.textContent!).toContain("number");
            expect(cell.style.textAlign).toBe("end");
        }
        for (const cell of await cells(words)) {
            expect([...cell.classList]).not.toContain("number");
            expect(cell.style.textAlign).toBe("start");
        }
    });
});

describe("读不懂的一块", () => {
    /** 种类没有见过的插图，里面有一段文字，图注是第 `seq` 个译块 */
    const strange = (id: string, seq: number): DocBlock =>
        ({
            type: "float",
            id,
            kind: "prompt",
            number: "1",
            caption: text("A prompt", "一段提示词", seq),
            blocks: [{ type: "code", id: `${id}-inner`, code: "say hi" }],
        }) as unknown as DocBlock;
    const lost = rd.lost + rd.toOriginal;

    beforeEach(() => {
        vi.spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    it("只有这一块换成说明，前后照常排，记着它是哪一块、哪一段", async () => {
        const { body, page: laid } = await page([
            para("b1", text("Before.", "前面。")),
            strange("b2", 4),
            para("b3", text("After.", "后面。")),
        ]);
        const boxes = [...body.children] as HTMLElement[];
        expect(boxes.map((box) => box.textContent)).toEqual([
            "前面。",
            lost,
            "后面。",
        ]);
        expect(boxes[1].dataset).toMatchObject({ block: "b2", chunk: "4" });
        expect([...laid.sheet.places.keys()]).toEqual(["b1", "b2", "b3"]);
    });

    it("夹在证明里时，证明的其余部分还在", async () => {
        const { body } = await page([
            {
                type: "proof",
                id: "b1",
                title: null,
                blocks: [
                    para("b2", text("Assume so.", "假设如此。")),
                    strange("b3", 4),
                    para("b4", text("Done.", "证毕。")),
                ],
            } as unknown as DocBlock,
        ]);
        expect(body.textContent).toBe(`证明假设如此。${lost}证毕。`);
    });

    it("只有原文写不出来时译文照看，切到对照才看见说明", async () => {
        const { body, page: laid } = await page([
            {
                type: "para",
                id: "b1",
                text: { seq: 1, en: [{ type: "cite" }], zh: ["译文。"] },
            } as unknown as DocBlock,
        ]);
        expect(body.textContent).toBe("译文。");
        for (const write of laid.sheet.originals.values()) write();
        const [zh, en] = body.querySelector(".read-pair")!
            .children as unknown as HTMLElement[];
        expect([zh.textContent, en.textContent]).toEqual(["译文。", lost]);
        expect(en.lang).toBe("en");
    });
});

describe("目录", () => {
    const heading = (
        id: string,
        level: number,
        appendix = false,
    ): DocBlock => ({
        type: "heading",
        id,
        level,
        number: "",
        appendix,
        text: text(id),
    });

    it("只列到二级标题，进度算到附录之前", () => {
        const blocks = [
            heading("a", 1),
            heading("a1", 2),
            heading("a2", 3),
            para("p", text("Body")),
            heading("z", 1, true),
        ];
        expect(contentsOf(blocks).map(({ id }) => id)).toEqual([
            "a",
            "a1",
            "z",
        ]);
        expect(mainPart(blocks).at(-1)!.id).toBe("p");
    });
});
