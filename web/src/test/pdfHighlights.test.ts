// @vitest-environment jsdom
// PDF 上的高亮：标一处交一处，再打开时放回原处，译文换了一版也认得出原来的字。

import { describe, expect, it, vi } from "vitest";
import type { PDFDocumentProxy } from "pdfjs-dist";

vi.mock("pdfjs-dist", async () =>
    (await import("./_pdfkit")).pdfjsModule(() => null),
);

import type { Highlight } from "../api/client";
import { keepHighlights } from "../reader/pdf/pdfHighlights";
import { EventBus, FakePdf, line, type Layer, type Line } from "./_pdfkit";
import { flush } from "./_taskkit";

const settle = async () => {
    for (let i = 0; i < 6; i++) await flush();
};
const BOX = [72, 698, 112, 709];

/** 存着的一处，盖住第一页第一行的头四个字 */
const saved = (over: Partial<Highlight> = {}): Highlight => ({
    id: "h1",
    side: "translated",
    version: "v1",
    page: 1,
    rect: BOX,
    rotation: 0,
    color: "#fff066",
    outline: [[72, 698, 72, 709, 112, 709, 112, 698]],
    boxes: BOX,
    text: "视觉语言",
    before: "",
    after: "模型的评测",
    ...over,
});

/** 打开一份 PDF，存档里有 `kept` 这些 */
async function open(
    pages: Line[][],
    {
        kept = [],
        version = "v1",
        notes = [],
    }: { kept?: Highlight[]; version?: string; notes?: object[] } = {},
) {
    const pdf = new FakePdf(pages, notes);
    const bus = new EventBus();
    const change = vi.fn<(put: Highlight[], drop?: string[]) => void>();
    const onLost = vi.fn();
    let count = 0;
    const close = keepHighlights({
        doc: pdf as unknown as PDFDocumentProxy,
        bus: bus as never,
        pages: () => pdf.pages as never,
        side: "translated",
        version,
        shelf: { read: async () => kept, change },
        onCount: (now) => (count = now),
        onLost,
    });
    await settle();
    return {
        pdf,
        close,
        change,
        onLost,
        count: () => count,
        show: async (n: number) => {
            const layer = pdf.show(n, bus);
            await settle();
            return layer;
        },
        /** 交上去的改动合起来，最后剩下的 */
        shelf: () => {
            const all = new Map(kept.map((mark) => [mark.id, mark]));
            for (const [put, drop] of change.mock.calls) {
                for (const mark of put) all.set(mark.id, mark);
                for (const id of drop ?? []) all.delete(id);
            }
            return [...all.values()];
        },
    };
}
const drawn = (layer: Layer) =>
    [...layer.drawn].map((editor) => editor.serialize());

const PAGES = [
    [line("视觉语言模型的评测", 700), line("我们提出一个方法", 688)],
    [line("第二页的字", 700)],
];

describe("标上去", () => {
    it("标一处马上交一处，随后补上前后的字", async () => {
        const now = await open(PAGES);
        const layer = await now.show(1);
        layer.mark("模型", [112, 698, 132, 709]);
        const [[first]] = now.change.mock.calls[0];
        expect(first).toMatchObject({
            side: "translated",
            version: "v1",
            page: 1,
            color: "#fff066",
            boxes: [112, 698, 132, 709],
            text: "模型",
        });
        await settle();
        expect(now.shelf()).toEqual([
            {
                ...first,
                before: "视觉语言",
                after: "的评测我们提出一个方法",
            },
        ]);
        expect(now.count()).toBe(1);
    });

    it("同一个词出现两次，前后的字取自标的那一处", async () => {
        const now = await open([
            [line("模型甲很好", 700), line("模型乙很差", 688)],
        ]);
        (await now.show(1)).mark("模型", [72, 686, 92, 697]);
        await settle();
        expect(now.shelf()[0].after).toBe("乙很差");
    });

    it("删掉就从存档里去掉，撤销之后还是原来那一处", async () => {
        const now = await open(PAGES);
        const layer = await now.show(1);
        const editor = layer.mark("模型", [112, 698, 132, 709]);
        await settle();
        const [{ id }] = now.shelf();
        layer.remove(editor);
        expect([now.shelf(), now.count()]).toEqual([[], 0]);
        layer.add(editor);
        await settle();
        expect(now.shelf().map((mark) => mark.id)).toEqual([id]);
    });

    it("手画的一处也存，直线段的空值留着", async () => {
        const now = await open(PAGES);
        (await now.show(2)).mark("", [10, 20, 30, 40], {
            quadPoints: null,
            outlines: {
                outline: [NaN, NaN, NaN, NaN, 10, 20, 30, 40],
                points: [[10, 20, 30, 40]],
            },
        });
        await settle();
        const [mark] = now.shelf();
        expect(mark).toMatchObject({
            page: 2,
            outline: [[null, null, null, null, 10, 20, 30, 40]],
            stroke: [10, 20, 30, 40],
            width: 12,
        });
        const again = await open(PAGES, { kept: [mark] });
        const [back] = drawn(await again.show(2));
        expect(back.outlines).toEqual({
            outline: [NaN, NaN, NaN, NaN, 10, 20, 30, 40],
            points: [[10, 20, 30, 40]],
        });
    });

    it("页面换了缩放重画一遍，关掉 PDF 时逐处收走，都不算改动", async () => {
        const now = await open(PAGES);
        const layer = await now.show(1);
        const editor = layer.mark("模型", [112, 698, 132, 709]);
        await settle();
        const before = now.change.mock.calls.length;
        await now.show(1);
        now.close();
        layer.remove(editor);
        expect(now.change).toHaveBeenCalledTimes(before);
    });
});

it("读屏软件念标住的字，不念 PDF.js 自带的英文说明", async () => {
    const now = await open(PAGES, { kept: [saved()] });
    const layer = await now.show(1);
    layer.mark("模型", [112, 698, 132, 709]);
    expect(
        [...layer.drawn].map(({ div }) => [
            div.getAttribute("aria-label"),
            div.getAttribute("role"),
            div.dataset.l10nId,
        ]),
    ).toEqual([
        ["视觉语言", "mark", undefined],
        ["模型", "mark", undefined],
    ]);
});

describe("再打开", () => {
    it("回到原来的页和位置，不抢焦点，也不再存一遍", async () => {
        const now = await open(PAGES, { kept: [saved()] });
        expect(now.count()).toBe(1);
        const layer = await now.show(1);
        const [editor] = layer.drawn;
        expect(editor.serialize()).toMatchObject({
            pageIndex: 0,
            rect: BOX,
            color: [255, 240, 102],
            quadPoints: [72, 709, 112, 709, 72, 698, 112, 698],
        });
        expect(editor.div.dataset.fresh).toBeUndefined();
        expect(now.change).not.toHaveBeenCalled();
    });

    it("没在批注时，不挡着下面的字和链接，按 Tab 也不停在它上面", async () => {
        const now = await open(PAGES, { kept: [saved()] });
        const [{ div }] = (await now.show(1)).drawn;
        expect([div.className, div.tabIndex]).toEqual(["disabled", -1]);
    });

    it("还没翻到那一页就下载，带批注的 PDF 里也有它；翻到之后只算一处", async () => {
        const now = await open(PAGES, { kept: [saved({ page: 2 })] });
        expect([...now.pdf.stored.values()]).toMatchObject([{ pageIndex: 1 }]);
        await now.show(2);
        expect(now.pdf.stored.size).toBe(1);
    });

    it("删掉放回去的那一处，存档里也去掉", async () => {
        const now = await open(PAGES, { kept: [saved()] });
        const layer = await now.show(1);
        layer.remove([...layer.drawn][0]);
        expect(now.shelf()).toEqual([]);
    });

    it("原文上标的不会画到译文上", async () => {
        const now = await open(PAGES, { kept: [saved({ side: "original" })] });
        expect(drawn(await now.show(1))).toEqual([]);
        expect(now.count()).toBe(0);
    });
});

describe("译文换了一版", () => {
    const text = { text: "视觉语言模型", before: "我们研究", after: "的评测" };

    it("到别的页、断成两行，也找得回来，连同新位置存一次", async () => {
        const now = await open(
            [
                [line("新加的一页", 700)],
                [line("摘要：我们研究视觉", 700), line("语言模型的评测", 680)],
            ],
            { version: "v2", kept: [saved(text)] },
        );
        expect(now.change).toHaveBeenCalledTimes(1);
        const [mark] = now.shelf();
        expect(mark).toMatchObject({
            id: "h1",
            version: "v2",
            page: 2,
            rect: [72, 677.8, 162, 708.8],
        });
        expect(mark.outline).toHaveLength(2);
        expect(drawn(await now.show(2))).toHaveLength(1);
        expect(now.onLost).not.toHaveBeenCalled();
    });

    it("同样的字有好几处，按前后的字认", async () => {
        const now = await open(
            [
                [line("别人做过视觉语言模型的训练", 700)],
                [line("我们研究视觉语言模型的评测", 700)],
            ],
            { version: "v2", kept: [saved(text)] },
        );
        expect(now.shelf()[0].page).toBe(2);
    });

    it("找不到的留着不画，说一次有几处，同一版里不再说", async () => {
        const hand = saved({
            id: "h2",
            text: "",
            after: "",
            boxes: undefined,
            stroke: [1, 2, 3, 4],
        });
        const word = saved({
            id: "h3",
            text: "模型",
            before: "大",
            after: "们",
        });
        const pages = [[line("这一版改写过，模型还在", 700)]];
        const now = await open(pages, {
            version: "v2",
            kept: [saved(text), hand, word],
        });
        expect(now.onLost.mock.calls).toEqual([[3]]);
        expect(drawn(await now.show(1))).toEqual([]);
        // 只记下在这一版里没找到，原来的位置和字都没有动
        expect(now.shelf()).toEqual(
            [saved(text), hand, word].map((mark) => ({ ...mark, lost: "v2" })),
        );
        const again = await open(pages, { version: "v2", kept: now.shelf() });
        expect(again.onLost).not.toHaveBeenCalled();
        expect(again.change).not.toHaveBeenCalled();
    });

    it("再换一版又找到了，就照常显示", async () => {
        const now = await open([[line("我们研究视觉语言模型的评测", 700)]], {
            version: "v3",
            kept: [saved({ ...text, lost: "v2" })],
        });
        expect(now.shelf()[0]).toMatchObject({ version: "v3", page: 1 });
        expect(now.shelf()[0].lost).toBeUndefined();
    });
});

it("文件里本来就有的批注只看不改", async () => {
    const now = await open(PAGES, { notes: [{ id: "9R", isEditable: true }] });
    const page = (await now.pdf.getPage(1)) as {
        getAnnotations(): Promise<object[]>;
    };
    expect(await page.getAnnotations()).toEqual([
        { id: "9R", isEditable: false },
    ]);
});
