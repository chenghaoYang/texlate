// @vitest-environment jsdom
// 拿到一个文件先认出是哪篇：TeX 与压缩包里的源码、Word、EPUB、译文包，以及 PDF 首页上的字。
import { deflateRawSync, gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { ACCEPTED, readFile, refusal } from "../home/readFile";
import { headlineOf, stampOf, type Run } from "../home/readPdf";
import { plainTex, readTex } from "../home/tex";

const bytes = (text: string) => new TextEncoder().encode(text);

function joined(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
    const all = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
    let at = 0;
    for (const part of parts) {
        all.set(part, at);
        at += part.length;
    }
    return all;
}

/** 小端写几个数，每项是 [字节数, 值] */
function numbers(...fields: [2 | 4, number][]): Uint8Array {
    const out = new Uint8Array(fields.reduce((n, [size]) => n + size, 0));
    const view = new DataView(out.buffer);
    let at = 0;
    for (const [size, value] of fields) {
        if (size === 2) view.setUint16(at, value, true);
        else view.setUint32(at, value, true);
        at += size;
    }
    return out;
}

/** 做一个 zip；末尾可以带注释 */
function zip(
    files: Record<string, string>,
    note = "",
): Uint8Array<ArrayBuffer> {
    const body: Uint8Array[] = [];
    const index: Uint8Array[] = [];
    let at = 0;
    for (const [name, text] of Object.entries(files)) {
        const title = bytes(name);
        const plain = bytes(text);
        // 短的存原样，长的压缩，两种都要读得出
        const packed = plain.length > 40 ? deflateRawSync(plain) : plain;
        const how = packed === plain ? 0 : 8;
        const sizes: [2 | 4, number][] = [
            [4, 0],
            [4, packed.length],
            [4, plain.length],
            [2, title.length],
        ];
        const local = joined([
            numbers([4, 0x04034b50], [2, 20], [2, 0], [2, how], [4, 0]),
            numbers(...sizes, [2, 3]),
            title,
            bytes("ext"),
            packed,
        ]);
        index.push(
            numbers([4, 0x02014b50], [2, 20], [2, 20], [2, 0], [2, how]),
            numbers([4, 0], ...sizes, [2, 0], [2, 0], [2, 0], [2, 0]),
            numbers([4, 0], [4, at]),
            title,
        );
        body.push(local);
        at += local.length;
    }
    const table = joined(index);
    const count = Object.keys(files).length;
    return joined([
        ...body,
        table,
        numbers([4, 0x06054b50], [2, 0], [2, 0], [2, count], [2, count]),
        numbers([4, table.length], [4, at], [2, note.length]),
        bytes(note),
    ]);
}

function tar(files: Record<string, string>): Uint8Array<ArrayBuffer> {
    const parts = Object.entries(files).flatMap(([name, text]) => {
        const content = bytes(text);
        const head = new Uint8Array(512);
        head.set(bytes(name), 0);
        head.set(bytes(content.length.toString(8).padStart(11, "0")), 124);
        head.set(bytes("0"), 156);
        head.set(bytes("ustar"), 257);
        const padded = new Uint8Array(Math.ceil(content.length / 512) * 512);
        padded.set(content);
        return [head, padded];
    });
    return joined([...parts, new Uint8Array(1024)]);
}

const given = (name: string, body: Uint8Array<ArrayBuffer>) =>
    ({ name, arrayBuffer: () => Promise.resolve(body.buffer) }) as File;

const PAPER = String.raw`
\documentclass{article}
\newcommand{\ours}{\textsc{Look}Ahead}
% \title{An Old Title}
\title[Short]{\ours: Planning in \\ Tiny Transformers\thanks{Equal work.}}
\begin{document}
\begin{abstract}
We show that \ours~plans $k$ steps ahead~\cite{vaswani2017}. % 注释
\end{abstract}
\end{document}`;

describe("能不能翻译", () => {
    const of = (name: string, size = 1) => refusal({ name, size } as File);

    it("几种后缀都收，大小写不论，共享包也算", () => {
        for (const kind of [...ACCEPTED, "PDF", "tar.gz", "share.zip"])
            expect(of(`paper.${kind}`)).toBe("");
    });

    it("别的后缀和超过 80 MB 的不收，各说各的原因", () => {
        const [kind, size] = [of("table.xlsx"), of("a.pdf", 80 * 2 ** 20 + 1)];
        expect(kind).toBeTruthy();
        expect(size).toBeTruthy();
        expect(kind).not.toBe(size);
        expect(of("a.pdf", 80 * 2 ** 20)).toBe("");
    });
});

describe("TeX 源码", () => {
    it("题目去掉排版命令、脚注和注释，自己定义的缩写换成原文", () => {
        expect(readTex(PAPER)).toEqual({
            title: "LookAhead: Planning in Tiny Transformers",
            abstract: "We show that LookAhead plans $k$ steps ahead.",
        });
    });

    it("公式原样留着，重音字母写成一个字", () => {
        expect(
            plainTex(
                String.raw`{\bf Schr\"{o}dinger} Bridges for $\mathcal{O}(n^2)$ Costs \& \LaTeX{} --- \emph{100\%}`,
            ),
        ).toBe(
            "Schrödinger Bridges for $\\mathcal{O}(n^2)$ Costs & LaTeX – 100%",
        );
    });

    it("摘要写在别的文件里时不拿文件名充数", () => {
        expect(
            readTex(
                String.raw`\title{T}\begin{abstract}\input{sections/abstract}\end{abstract}`,
            ).abstract,
        ).toBe("");
    });
});

describe("源码包", () => {
    const files = {
        "sections/long.tex": `\\section{A}${"正文".repeat(400)}`,
        "supplement.tex": PAPER.replace("Planning", "More on Planning").repeat(
            3,
        ),
        "main.tex": PAPER,
        "__MACOSX/main.tex": "\\documentclass{x}\\begin{document}",
    };
    const title = "LookAhead: Planning in Tiny Transformers";

    it("zip、tar.gz 和单个文件的 .gz 都认得，主文件优先", async () => {
        const zipped = given("source.zip", zip(files, "made by hand"));
        const tarred = given(
            "source.tar.gz",
            new Uint8Array(gzipSync(tar(files))),
        );
        const alone = given("2501.gz", new Uint8Array(gzipSync(bytes(PAPER))));
        for (const file of [zipped, tarred, alone])
            expect(await readFile(file)).toMatchObject({ title });
    });

    it("包里没有能单独排版的文件时，什么都不说", async () => {
        const file = given("parts.zip", zip({ "a.tex": "\\section{A}" }));
        expect(await readFile(file)).toEqual({});
    });
});

describe("Word、EPUB 与译文包", () => {
    it("Word 的题目在属性里；属性没有填好时取正文第一段", async () => {
        const core = (title: string) =>
            `<cp xmlns:dc="d"><dc:title>${title}</dc:title><dc:creator>Ada Lin; Ben Ortiz</dc:creator></cp>`;
        const body = `<w:document xmlns:w="w"><w:p/><w:p><w:t>Notes on</w:t><w:t>Decoding</w:t></w:p></w:document>`;
        const read = (title: string) =>
            readFile(
                given(
                    "notes.docx",
                    zip({
                        "docProps/core.xml": core(title),
                        "docProps/app.xml": "<P><Pages>12</Pages></P>",
                        "word/document.xml": body,
                    }),
                ),
            );
        expect(await read("Speculative Decoding")).toEqual({
            title: "Speculative Decoding",
            authors: ["Ada Lin", "Ben Ortiz"],
            pages: 12,
        });
        expect((await read("Document1")).title).toBe("Notes on Decoding");
    });

    it("EPUB 的题目、作者和封面图", async () => {
        const made = vi.fn(() => "blob:book");
        vi.stubGlobal("URL", { ...URL, createObjectURL: made });
        const book = await readFile(
            given(
                "guide.epub",
                zip({
                    "META-INF/container.xml": `<c><rootfile full-path="OEBPS/book.opf"/></c>`,
                    "OEBPS/book.opf": `<package xmlns:dc="d"><dc:title>A Field Guide</dc:title><dc:creator>Mira K</dc:creator><item properties="cover-image" href="img/front.png" media-type="image/png"/></package>`,
                    "OEBPS/img/front.png": "png",
                }),
            ),
        );
        expect(book).toMatchObject({
            title: "A Field Guide",
            authors: ["Mira K"],
        });
        expect(await book.cover).toBe("blob:book");
        vi.unstubAllGlobals();
        expect(made).toHaveBeenCalledWith(
            expect.objectContaining({ type: "image/png" }),
        );
    });

    // 应用自己下载的、存在本机的，和别人改过名字的
    it.each(["texlate-2501.12948-share.zip", "deepseek.share.zip", "给你.zip"])(
        "译文包 %s 看清单认得出来，清单里写着是哪篇",
        async (name) => {
            const manifest = {
                share_key: "0f3a",
                key_parts: { arxiv_id: "2501.12948" },
            };
            const pack = zip({
                "translated.pdf": "%PDF",
                "manifest.json": JSON.stringify(manifest),
            });
            expect(await readFile(given(name, pack))).toEqual({
                shared: true,
                arxivId: "2501.12948",
            });
        },
    );

    it("名字像译文包、里面却是源码的，还是源码", async () => {
        const source = zip({
            "manifest.json": '{"name": "figures"}',
            "main.tex": PAPER,
        });
        const found = await readFile(given("market-share.zip", source));
        expect(found.shared).toBeUndefined();
        expect(found.title).toBe("LookAhead: Planning in Tiny Transformers");
    });

    it("损坏了打不开的压缩包，看名字猜是不是译文包", async () => {
        const broken = (name: string) => readFile(given(name, bytes("PK")));
        expect(await broken("texlate-2501.12948-share.zip")).toEqual({
            shared: true,
        });
        expect(await broken("source.zip")).toEqual({ shared: false });
    });
});

describe("PDF 首页上的字", () => {
    const run = (str: string, size: number, y: number, tilt = 0): Run => ({
        str,
        transform: tilt
            ? [0, size, -size, 0, 20, y]
            : [size, 0, 0, size, 90, y],
    });

    it("题目是上半页里字号最大的几行，只有一个字的刊物标志不算", () => {
        expect(
            headlineOf(
                [
                    run("ICLR", 30, 760),
                    run("Learning to Look", 17.2, 700),
                    run("Three Steps Ahead", 17.2, 680),
                    run("Nora Feld", 11, 650),
                    run("下半页的大字不算题目", 24, 200),
                ],
                800,
            ),
        ).toBe("Learning to Look Three Steps Ahead");
    });

    it("左侧竖着印的 arXiv 编号才算，正文里引用的不算", () => {
        const stamp = run("arXiv:2605.17260v2  [cs.CV]", 20, 240, 1);
        const cited = run("see arXiv:1706.03762", 10, 500);
        expect(stampOf([cited, stamp])).toBe("2605.17260v2");
        expect(stampOf([cited])).toBeUndefined();
    });
});
