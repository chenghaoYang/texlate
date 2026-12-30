// @vitest-environment jsdom
// 论文原图：几幅子图怎样分行，图注写什么。
import { Suspense } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FIGURES } from "../../fixtures/figures";
import { api, type FigureBlock } from "../api/client";
import { BlockList, type BlockContext } from "../blocks/BlockView";
import { panels } from "../blocks/Figure";
import { s } from "../blocks/strings";
import { card } from "./_papers";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

const image = (width: number, height: number) => ({ width, height });
const three = [image(720, 520), image(720, 520), image(720, 520)];

describe("子图分行", () => {
    it("放得下时排成一行，正好占满宽度", () => {
        const { perRow, height } = panels(three, 680);
        expect(perRow).toBe(3);
        const used = 3 * height * (720 / 520) + 3 * 20 + 2 * 12;
        expect(used).toBeLessThanOrEqual(680);
        expect(used).toBeGreaterThan(670);
    });

    it("一行放不下时折行，每幅仍然等高", () => {
        const { perRow, height } = panels(three, 340);
        expect(perRow).toBe(2);
        expect(height).toBeGreaterThanOrEqual(96);
    });

    it("一幅都嫌窄时各占一行", () => {
        expect(panels(three, 200).perRow).toBe(1);
    });

    it("不放得比原图还大", () => {
        expect(panels([image(300, 180)], 1000).height).toBe(180);
    });

    it("尺寸缺失时照样给出能用的高度", () => {
        const { perRow, height } = panels([image(0, 0), image(0, 0)], 680);
        expect(perRow).toBe(2);
        expect(height).toBeGreaterThan(100);
    });
});

describe("原图清单还没取到", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("只空着图的位置，同页的内容照常显示", () => {
        vi.spyOn(api, "figures").mockReturnValue(new Promise(() => {}));
        const paper = card("slow", { task_id: "slow" });
        const block: FigureBlock = {
            type: "figure",
            paper: "slow",
            figure: FIGURES[0].id,
            text: "看图的重点",
        };
        const root = mountToBody(() => (
            <Suspense fallback="整页在加载">
                <BlockList
                    blocks={[block]}
                    context={{ papers: { slow: paper } }}
                />
            </Suspense>
        ));
        expect(root.textContent).toBe("看图的重点");
    });
});

describe("图注", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });
    const papers: BlockContext["papers"] = {
        a: card("a", { short: "LiteFrame", task_id: "a" }),
        b: card("b", { short: "SPIN", task_id: "b" }),
    };
    const figure = (paper: string): FigureBlock => ({
        type: "figure",
        paper,
        figure: FIGURES[0].id,
        text: "",
    });
    const captions = async (blocks: FigureBlock[]) => {
        vi.spyOn(api, "figures").mockResolvedValue({ figures: FIGURES });
        const root = mountToBody(() => (
            <BlockList blocks={blocks} context={{ papers }} />
        ));
        await flush();
        return [...root.querySelectorAll(".bk-caption p")];
    };

    it("只用了一篇论文的图时，图号后面直接是说明", async () => {
        const [caption] = await captions([figure("a")]);
        expect(caption.querySelector("b")).not.toBeNull();
        expect(caption.textContent).not.toContain("LiteFrame");
    });

    it("用了几篇论文的图时，图号后面写明出自哪篇", async () => {
        const names = (await captions([figure("a"), figure("b")])).map(
            (caption) =>
                caption.querySelector("b + .bk-paper-link")?.textContent,
        );
        expect(names).toEqual(["LiteFrame", "SPIN"]);
    });
});

describe("放大看图", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });
    /** 几幅子图的那张图，点开第一幅 */
    const open = async () => {
        const many = FIGURES.find((figure) => figure.images.length > 1)!;
        vi.spyOn(api, "figures").mockResolvedValue({ figures: [many] });
        const root = mountToBody(() => (
            <BlockList
                blocks={[
                    { type: "figure", paper: "a", figure: many.id, text: "" },
                ]}
                context={{ papers: { a: card("a", { task_id: "a" }) } }}
            />
        ));
        await flush();
        const small = root.querySelector<HTMLImageElement>(".bk-figure img")!;
        small.dataset.look = "white";
        small.closest("button")!.click();
        return many;
    };
    const large = () =>
        document.querySelector<HTMLImageElement>(".bk-viewer img")!;

    it("一打开就是页面上那张的样子，不从空白开始", async () => {
        await open();
        expect(large().dataset.look).toBe("white");
    });

    it("换到下一张时另起一张，不带着上一张的样子", async () => {
        const { images } = await open();
        const first = large();
        document
            .querySelector<HTMLElement>(`[title="${s.nextImage}"]`)!
            .click();
        expect(large()).not.toBe(first);
        expect(large().getAttribute("src")).toBe(images[1].url);
        expect(large().dataset.look).toBeUndefined();
    });
});
