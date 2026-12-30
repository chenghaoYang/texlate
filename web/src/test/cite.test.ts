// @vitest-environment jsdom
// 复制论文的 BibTeX 引用：条目怎么写，作者要现查时怎么等，查不到时不动剪贴板。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

import { api, type ArxivPaper } from "../api/client";
import { bibtexOf, copyCitations } from "../paper/cite";
import { toast } from "../stores/toastStore";

const paper = (arxiv_id: string, over: Partial<ArxivPaper> = {}) => ({
    arxiv_id,
    title: "A Paper",
    authors: ["Ada Lovelace"],
    published: "2024-05-01",
    ...over,
});
/** 只看题目、作者这样的一项 */
const field = (name: string, over: Partial<ArxivPaper>): string =>
    new RegExp(`^  ${name} = \\{(.*)\\},?$`, "m").exec(
        bibtexOf([paper("2405.00001", over)]),
    )![1];
const nameFor = (author: string, title: string): string =>
    /^@misc\{(.*),$/m.exec(
        bibtexOf([paper("2405.00001", { authors: [author], title })]),
    )![1];

describe("一篇的 BibTeX", () => {
    it("写齐 arXiv 给出的各项，年份是首次投稿那年，编号不带版本", () => {
        expect(
            bibtexOf([
                paper("1706.03762v7", {
                    title: "Attention Is All You Need",
                    authors: ["Ashish Vaswani", "Noam Shazeer"],
                    published: "2017-06-12",
                    category: "cs.CL",
                }),
            ]),
        ).toBe(`@misc{vaswani2017attention,
  title = {Attention Is All You Need},
  author = {Ashish Vaswani and Noam Shazeer},
  year = {2017},
  eprint = {1706.03762},
  archivePrefix = {arXiv},
  primaryClass = {cs.CL},
  url = {https://arxiv.org/abs/1706.03762}
}
`);
    });

    it("名字是姓、年份和题目的第一个实词，只用英文字母", () => {
        expect(nameFor("Jonas Hübotter", "On the Efficiency of Search")).toBe(
            "hubotter2024efficiency",
        );
        expect(nameFor("Kaj Søgaard", "How to Train Your ViT?")).toBe(
            "sogaard2024train",
        );
        expect(nameFor("DeepSeek-AI", "DeepSeek-R1: Reasoning")).toBe(
            "deepseekai2024deepseek",
        );
        expect(nameFor("Kevin Black", "$\\pi_0$: A Vision Model")).toBe(
            "black2024vision",
        );
    });

    it("题目里的缩写、型号和公式护住，不会被排成小写；特殊字符写成 LaTeX", () => {
        const title = (text: string) => field("title", { title: text });
        expect(title("Scaling LLMs to 3D with $O(n)$ Cost")).toBe(
            "Scaling {LLMs} to {3D} with {$O(n)$} Cost",
        );
        expect(title("DeepSeek-R1 & R\\&D: 90% of Test-Time Compute")).toBe(
            "{DeepSeek}-{R1} \\& {R}\\&{D}: 90\\% of Test-Time Compute",
        );
        expect(title("What \\LaTeX Hides from a BERT_base")).toBe(
            "What \\LaTeX Hides from a {BERT}\\_base",
        );
    });

    it("团队的名字整个护住，不会被缩写成人名", () => {
        const authors = ["Qwen Team", "OpenAI", "Qingyao Ai"];
        expect(field("author", { authors })).toBe(
            "{Qwen Team} and OpenAI and Qingyao Ai",
        );
    });

    it("几篇一起时空一行隔开，重名的加上字母", () => {
        const names = bibtexOf([
            paper("2405.00001"),
            paper("2405.00002"),
            paper("2405.00003"),
        ])
            .split("\n\n")
            .map((entry) => entry.slice(0, entry.indexOf(",")));
        expect(names).toEqual([
            "@misc{lovelace2024paper",
            "@misc{lovelace2024paperb",
            "@misc{lovelace2024paperc",
        ]);
    });
});

describe("复制", () => {
    const written = vi.fn().mockResolvedValue(true);
    const notes = () =>
        toast.toasts().map(({ kind, text }) => `${kind} ${text}`);
    const arxiv = (papers: Record<string, ArxivPaper>) =>
        vi.spyOn(api, "arxivPapers").mockResolvedValue({ papers });
    beforeEach(() => {
        toast.clear();
        written.mockClear();
        vi.stubGlobal("webkit", {
            messageHandlers: { clipboard: { postMessage: written } },
        });
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("一次问齐，说复制了几篇；没查到作者的另外说明", async () => {
        const ask = arxiv({
            "2405.10001": paper("2405.10001"),
            "2405.10002": paper("2405.10002", { authors: [] }),
            "2405.10003": paper("2405.10003", { title: "Engines" }),
        });
        await copyCitations(["2405.10001", "2405.10002", "2405.10003"]);
        expect(ask).toHaveBeenCalledTimes(1);
        const [{ text }] = written.mock.calls[0];
        expect(text).toContain("@misc{lovelace2024paper,");
        expect(text).toContain("@misc{lovelace2024engines,");
        expect(text).not.toContain("2405.10002");
        expect(notes()).toEqual([
            "ok 已复制 2 篇的 BibTeX 引用，另外 1 篇没有查到作者",
        ]);
        await copyCitations(["2405.10001"]);
        expect(notes().at(-1)).toBe("ok 已复制 BibTeX 引用");
    });

    it("一篇都没有查到时，剪贴板里原来的内容不动", async () => {
        arxiv({});
        await copyCitations(["2405.20001"]);
        expect(written).not.toHaveBeenCalled();
        expect(notes()).toEqual([
            "err 没有从 arXiv 查到作者和年份，过一会儿再试",
        ]);
    });

    it("等了一秒才说在等什么；说了不等，后来的回答不再写进剪贴板", async () => {
        vi.useFakeTimers();
        let answer!: (papers: { papers: Record<string, ArxivPaper> }) => void;
        vi.spyOn(api, "arxivPapers").mockReturnValue(
            new Promise((done) => (answer = done)),
        );
        const copying = copyCitations(["2405.30001"]);
        await vi.advanceTimersByTimeAsync(900);
        expect(notes()).toEqual([]);
        await vi.advanceTimersByTimeAsync(200);
        expect(notes()).toEqual(["wait 正在向 arXiv 查作者和年份…"]);
        toast.act(toast.toasts()[0].id);
        answer({ papers: { "2405.30001": paper("2405.30001") } });
        await copying;
        expect(written).not.toHaveBeenCalled();
        expect(notes()).toEqual([]);
    });

    it("在浏览器里先占住剪贴板，等查到了再写进去", async () => {
        vi.stubGlobal("webkit", undefined);
        const items: Record<string, Promise<Blob>>[] = [];
        vi.stubGlobal(
            "ClipboardItem",
            class {
                constructor(data: Record<string, Promise<Blob>>) {
                    items.push(data);
                }
            },
        );
        const write = vi.fn(async () => void (await items[0]["text/plain"]));
        vi.stubGlobal("navigator", { clipboard: { write } });
        arxiv({ "2405.40001": paper("2405.40001") });
        const copying = copyCitations(["2405.40001"]);
        // 点击的当下就写，这时 arXiv 还没有回答
        expect(write).toHaveBeenCalledTimes(1);
        await copying;
        const blob = await items[0]["text/plain"];
        expect(blob.type).toBe("text/plain");
        expect(notes()).toEqual(["ok 已复制 BibTeX 引用"]);
    });
});
