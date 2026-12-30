// @vitest-environment jsdom
// 往翻译页拖文件：印着 arXiv 编号的 PDF、还没读完就说开始、译文包，和一次拖进来几个。
import { describe, expect, it, vi } from "vitest";
import type { Found } from "../home/face";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));
const read = vi.hoisted(() => new WeakMap<File, Promise<object>>());
// 认 PDF 要真的 pdf.js，这里由用例说读到了什么；别的文件照常读
vi.mock("../home/readFile", async (original) => {
    const real = await original<typeof import("../home/readFile")>();
    return {
        ...real,
        readFile: (file: File) => read.get(file) ?? real.readFile(file),
    };
});

import { route } from "../router";
import {
    $$,
    choose,
    comeBack,
    dropIn,
    file,
    openTranslate,
    paste,
    phase,
    press,
    queue,
    settle,
    snap,
    text,
    title,
    words,
} from "./_translatepage";

const ID = "2501.12948v1";
const FOUND: Found = {
    title: "DeepSeek-R1: Incentivizing Reasoning",
    authors: [],
    pages: 22,
    arxivId: ID,
};
const DONE = snap("t_00000000000000aa", {
    arxiv_id: ID,
    title: "DeepSeek-R1",
    published_rev: 1,
});

/** 一份 PDF，found 是从它里面读到的；给 Promise 时等到那时才算读完 */
function pdf(name: string, found: Found | Promise<Found> = FOUND): File {
    const made = file(name);
    read.set(made, Promise.resolve(found));
    return made;
}

/** 一份读到一半的 PDF，finish 是读完 */
function slowPdf(name: string) {
    let finish!: (found: Found) => void;
    const made = pdf(name, new Promise((resolve) => (finish = resolve)));
    return {
        file: made,
        async finish(found = FOUND) {
            finish(found);
            await settle();
        },
    };
}

/** 焦点在哪里；按回车就是点它 */
const focused = () => document.activeElement as HTMLElement;
const names = () => queue().map((row) => row.split(" | ")[0]);

// 任务列表读进来过一次，就一直算读进来了，所以这一条放在最前面
it("论文库还没读进来就说了开始，读进来发现译过，停下来让人打开", async () => {
    let load!: () => void;
    const server = await openTranslate({
        tasks: [DONE],
        loading: new Promise((resolve) => (load = resolve)),
    });
    await paste("2501.12948");
    await choose("开始翻译");
    expect(words()).toContain("准备好就开始");
    load();
    await settle();
    expect(words()).toContain("已经译好。");
    expect(text(focused())).toBe("打开");
    expect(server.translate).not.toHaveBeenCalled();
});

describe("印着 arXiv 编号的 PDF", () => {
    it("arXiv 没有回答，也认得出库里已经译好，回车就是打开它", async () => {
        const server = await openTranslate({ tasks: [DONE] });
        await dropIn([pdf("2501.12948v1.pdf")]);
        expect(words()).toContain("arXiv:2501.12948v1 · 22 页");
        expect(words()).toContain("已经译好。");
        press("Enter", { metaKey: true });
        await settle();
        expect(server.upload).not.toHaveBeenCalled();
        expect(server.translate).not.toHaveBeenCalled();
        focused().click();
        expect(route()).toMatchObject({ page: "reader", taskId: DONE.task_id });
    });

    it("没译过的去取作者的源码，arXiv 没有回答时也一样", async () => {
        const server = await openTranslate();
        await dropIn([pdf("2501.12948v1.pdf")]);
        expect(words()).toContain("会用作者的源码翻译");
        await choose("开始翻译");
        await settle();
        expect(server.translate.mock.calls.map(([id]) => id)).toEqual([ID]);
        expect(server.upload).not.toHaveBeenCalled();
    });

    it("说了只译这个文件，才把文件送上去", async () => {
        const server = await openTranslate({ tasks: [DONE] });
        await dropIn([pdf("2501.12948v1.pdf")]);
        await choose("重新翻译");
        await choose("只译这个文件");
        await choose("开始翻译");
        await settle();
        expect(server.upload.mock.calls.map(([sent]) => sent.name)).toEqual([
            "2501.12948v1.pdf",
        ]);
        expect(server.translate).not.toHaveBeenCalled();
    });

    it("arXiv 的答复只补题目和作者，页数以文件为准", async () => {
        const official = {
            title: "DeepSeek-R1: Incentivizing Reasoning Capability in LLMs",
            authors: ["Daya Guo", "Dejian Yang"],
            published: "2025-01-22",
            pages: 86,
        };
        await openTranslate({ arxiv: { "2501.12949v1": official } });
        await dropIn([pdf("r1.pdf", { ...FOUND, arxivId: "2501.12949v1" })]);
        expect(title()).toBe(official.title);
        expect(words()).toContain("Daya Guo 等 2 人");
        expect(words()).toContain("arXiv:2501.12949v1 · 2025 年 1 月 · 22 页");
    });

    it("六篇一起拖，编号合在一次请求里问，译过的一篇都不重译", async () => {
        const ids = [1, 2, 3, 4, 5, 6].map((n) => `2501.0000${n}`);
        const server = await openTranslate({
            tasks: ids.map((arxiv_id, n) =>
                snap(`t_00000000000000b${n}`, { arxiv_id, published_rev: 1 }),
            ),
        });
        await dropIn(
            ids.map((arxivId) =>
                pdf(`${arxivId}.pdf`, { title: `Paper ${arxivId}`, arxivId }),
            ),
        );
        expect(server.lookUp.mock.calls).toEqual([[ids]]);
        expect(queue()).toEqual(
            ids.map((id) => `Paper ${id} | 已译好 · arXiv:${id}`),
        );
        press("Enter", { metaKey: true });
        await settle();
        expect(server.upload).not.toHaveBeenCalled();
        expect(server.translate).not.toHaveBeenCalled();
    });
});

describe("文件还没读完就说了开始", () => {
    it("按钮留在原处等着，再按也只算一次，读完自动开始", async () => {
        const server = await openTranslate();
        const slow = slowPdf("2501.12948v1.pdf");
        await dropIn([slow.file]);
        expect(words()).toContain("正在读取文件…");
        const button = focused();
        expect(text(button)).toBe("开始翻译");
        button.click();
        button.click();
        await settle();
        expect(text(button)).toBe("准备好就开始");
        expect(focused()).toBe(button);
        expect(server.translate).not.toHaveBeenCalled();
        expect(server.upload).not.toHaveBeenCalled();
        await slow.finish();
        expect(server.translate.mock.calls.map(([id]) => id)).toEqual([ID]);
        expect(server.upload).not.toHaveBeenCalled();
        expect(phase()).toBe("running");
    });

    it("读完发现已经译好，就停下来让人打开", async () => {
        const server = await openTranslate({ tasks: [DONE] });
        const slow = slowPdf("2501.12948v1.pdf");
        await dropIn([slow.file]);
        focused().click();
        await slow.finish();
        expect(words()).toContain("已经译好。");
        expect(text(focused())).toBe("打开");
        expect(server.translate).not.toHaveBeenCalled();
        expect(server.upload).not.toHaveBeenCalled();
    });

    it.each([
        ["点「先不开始」", () => choose("先不开始")],
        ["按 Esc", () => press("Escape")],
    ])("%s就不走了，读完也不走", async (_, callOff) => {
        const server = await openTranslate();
        const slow = slowPdf("2501.12948v1.pdf");
        await dropIn([slow.file]);
        focused().click();
        await callOff();
        await settle();
        expect(text(focused())).toBe("开始翻译");
        await slow.finish();
        expect(server.translate).not.toHaveBeenCalled();
        // 反悔以后还能再说一次
        await choose("开始翻译");
        await settle();
        expect(server.translate).toHaveBeenCalledTimes(1);
    });

    it("几份里有没读完的，清单上写着是哪一份；拿走它，其余的马上开始", async () => {
        const server = await openTranslate();
        const slow = slowPdf("slow.pdf");
        await dropIn([pdf("2501.12948v1.pdf"), slow.file]);
        await choose("翻译这 2 篇");
        expect(queue()).toEqual([
            "DeepSeek-R1: Incentivizing Reasoning | arXiv:2501.12948v1 · 22 页",
            "slow | 正在读取文件…",
        ]);
        expect(server.translate).not.toHaveBeenCalled();
        await choose("不译《slow》");
        await settle();
        expect(server.translate).toHaveBeenCalledTimes(1);
        expect(server.upload).not.toHaveBeenCalled();
    });

    it("这时又来的不算在内，提交完再上台", async () => {
        const server = await openTranslate();
        const slow = slowPdf("2501.12948v1.pdf");
        await dropIn([slow.file]);
        focused().click();
        await dropIn([file("late.tex")]);
        expect(words()).toContain("又收到 1 篇，提交完就放上来");
        await slow.finish();
        expect(server.translate).toHaveBeenCalledTimes(1);
        expect(server.upload).not.toHaveBeenCalled();
        expect(title()).toBe("late");
    });

    it("人去了别的页面，照样接着走", async () => {
        const server = await openTranslate();
        const slow = slowPdf("2501.12948v1.pdf");
        await dropIn([slow.file]);
        focused().click();
        window.location.hash = "#/tasks";
        await slow.finish();
        expect(server.translate).toHaveBeenCalledTimes(1);
        await comeBack();
        expect(phase()).toBe("running");
    });
});

it("论文送走以后才查到的题目、才画好的首页，补到正在翻译的那一篇上", async () => {
    const server = await openTranslate();
    let answer!: (found: never) => void;
    server.lookUp.mockReturnValueOnce(
        new Promise((resolve) => (answer = resolve)),
    );
    let drawn!: (image: string) => void;
    const cover = new Promise<string>((resolve) => (drawn = resolve));
    const arxivId = "2501.12950";
    await dropIn([pdf("scan.pdf", { title: "", arxivId, cover })]);
    await choose("开始翻译");
    await settle();
    expect(title()).toBe(`arXiv:${arxivId}`);
    answer({
        papers: { [arxivId]: { arxiv_id: arxivId, title: "R1" } },
    } as never);
    drawn("blob:front");
    await settle();
    expect(title()).toBe("R1");
    const front = $$<HTMLImageElement>(".home-sheets img")[0];
    expect(front.src).toBe("blob:front");
});

describe("译文包", () => {
    it.each(["deepseek.share.zip", "texlate-2501.12948-share.zip"])(
        "%s 说明是什么，照原样导入",
        async (name) => {
            const server = await openTranslate();
            await dropIn([file(name)]);
            await vi.waitFor(() =>
                expect(words()).toContain("导入后不用再译一遍"),
            );
            await choose("导入");
            await settle();
            expect(server.shareImport.mock.calls[0][0].name).toBe(name);
            expect(server.upload).not.toHaveBeenCalled();
        },
    );
});

describe("一次拖进几个文件", () => {
    it("各种文件都收，不能翻译的说明原因，其余照常", async () => {
        const server = await openTranslate();
        const { over } = await dropIn([
            file("notes.tex"),
            file("pack.share.zip"),
            file("table.xlsx"),
            file("scan.pdf", "", 81 * 1024 * 1024),
        ]);
        expect(over.defaultPrevented).toBe(true);
        await vi.waitFor(() => expect(names()).toEqual(["notes", "pack"]));
        expect(words()).toContain(
            "table.xlsx、scan.pdf：不支持这种文件。可以换成 PDF、TeX、Word 或 EPUB。",
        );
        await choose("翻译这 2 篇");
        await vi.waitFor(() =>
            expect(server.shareImport).toHaveBeenCalledTimes(1),
        );
        expect(server.upload.mock.calls.map(([sent]) => sent.name)).toEqual([
            "notes.tex",
        ]);
    });

    it("超过大小的文件单独说明", async () => {
        await openTranslate();
        await dropIn([file("scan.pdf", "", 81 * 1024 * 1024)]);
        expect(words()).toContain("scan.pdf：文件超过 80 MB");
        expect(phase()).toBe("idle");
    });

    it("选中文字拖过来不算文件，页面不理会", async () => {
        await openTranslate();
        const over = new Event("dragover", {
            bubbles: true,
            cancelable: true,
        });
        Object.defineProperty(over, "dataTransfer", {
            value: { types: ["text/plain"], files: [] },
        });
        $$("main.home")[0].dispatchEvent(over);
        expect(over.defaultPrevented).toBe(false);
        expect($$(".home-stage")[0].dataset.dropping).toBeUndefined();
    });
});
