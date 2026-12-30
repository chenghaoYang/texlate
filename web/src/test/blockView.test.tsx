// @vitest-environment jsdom
// 陈列页的全部样例在三种宽度下各画一遍：数据再怪，也只影响该写的那句话，不会让整块消失。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ask from "../../fixtures/explore/ask.json";
import { FIGURES } from "../../fixtures/figures";
import { api, type AskThread, type Block, type TreeBlock } from "../api/client";
import BlockView, { type BlockContext } from "../blocks/BlockView";
import { s } from "../blocks/strings";
import { SAMPLES } from "../dev/blockSamples";
import * as papers from "../explore/papers";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

const context: BlockContext = {
    papers: (ask as unknown as AskThread).papers,
};
const at = (width: number) =>
    vi
        .spyOn(HTMLElement.prototype, "clientWidth", "get")
        .mockReturnValue(width);
const draw = async (block: Block, width: number) => {
    at(width);
    mountToBody(() => <BlockView block={block} context={context} />);
    await flush();
    return document.querySelector<HTMLElement>("section.block")!;
};

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
    errors = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(api, "figures").mockResolvedValue({ figures: FIGURES });
});
afterEach(() => {
    vi.restoreAllMocks();
});

describe.each(Object.keys(SAMPLES) as Block["type"][])("%s 块", (type) => {
    it.each(
        SAMPLES[type].flatMap(({ what, block }) =>
            [340, 680, 1000].map((width) => ({
                what,
                width,
                block: block as Block,
            })),
        ),
    )("$what，宽 $width", async ({ block, width }) => {
        const root = await draw(block, width);
        expect(errors.mock.calls).toEqual([]);
        expect(root.textContent?.trim()).toBeTruthy();
        expect(root.innerHTML).not.toMatch(/NaN|undefined|Infinity/);
    });
});

it.each(["stats", "bars", "lines", "scatter", "table", "timeline", "papers"])(
    "%s 太长时只留前面几项，照实写明还有几项",
    async (type) => {
        const [{ block }] = SAMPLES[type as Block["type"]];
        const said = (root: Element) =>
            [...root.querySelectorAll("p")].filter(
                (p) => p.textContent === s.omitted(5),
            ).length;
        expect(said(await draw({ ...block, omitted: 5 } as Block, 680))).toBe(
            1,
        );
    },
);

it.each([
    ["去掉任何一步都掉分。", "去掉任何一步都掉分"],
    ["Every stage counts.", "Every stage counts"],
    ["数据来自 Li et al.", "数据来自 Li et al."],
])("标题写成了一句话时不留末尾的句号：%s", async (title, shown) => {
    const [{ block }] = SAMPLES.bars;
    const root = await draw({ ...block, title } as Block, 680);
    const words = root.querySelector("h3")!.textContent!;
    expect(words.replace(/[\s\u200b\u2060]/g, "")).toBe(
        shown.replaceAll(" ", ""),
    );
});

it.each(["timeline", "tree", "papers", "callout"] as const)(
    "%s 里的话能点回原文",
    async (type) => {
        const root = await draw(SAMPLES[type][0].block, 680);
        expect(root.querySelectorAll(".bk-cite")).toHaveLength(1);
        expect(root.textContent).not.toContain("[1]");
    },
);

// 每层至少要有一栏名字的宽度，才画得成一张谱系图
it.each([
    { levels: 3, width: 680, spread: true },
    { levels: 3, width: 340, spread: false },
    { levels: 6, width: 680, spread: false },
    { levels: 6, width: 1000, spread: true },
])(
    "$levels 层的谱系树宽 $width：摆得下就按层分栏，摆不下改成缩进的大纲",
    async ({ levels, width, spread }) => {
        const down = (left: number): TreeBlock["root"] => ({
            label: `还有 ${left} 层`,
            detail: "",
            paper: "",
            cite: null,
            children: left ? [down(left - 1)] : [],
        });
        const block: TreeBlock = {
            type: "tree",
            title: "一层接一层",
            root: down(levels - 1),
        };
        const tree = (await draw(block, width)).querySelector(".bk-tree")!;
        expect(tree.classList.contains("spread")).toBe(spread);
        expect(tree.querySelectorAll('[role="treeitem"]')).toHaveLength(levels);
    },
);

describe("文字里的论文", () => {
    const [paper] = Object.values(context.papers);
    const named = async (label: string) => {
        const node = { detail: "", cite: null, children: [] };
        const block: TreeBlock = {
            type: "tree",
            title: "名字",
            root: {
                ...node,
                label: "起点",
                paper: "",
                children: [{ ...node, label, paper: paper.key }],
            },
        };
        const root = await draw(block, 680);
        return root.querySelector<HTMLElement>("[role=link]")!;
    };

    it.each([
        ["《自训练与自博弈》", "自训练与自博弈"],
        ["《甲》与《乙》", "《甲》与《乙》"],
    ])("%s 写成 %s：下划线已经说明是论文", async (label, shown) => {
        const link = await named(label);
        expect(link.textContent!.replace(/[\s\u2060]/g, "")).toBe(shown);
    });

    it("用键盘也能打开：回车打开论文，空格先看一眼", async () => {
        const open = vi.spyOn(papers, "openPaper").mockReturnValue();
        const peek = vi.spyOn(papers, "peekPaper").mockReturnValue();
        const link = await named("自训练");
        expect(link.tabIndex).toBe(0);
        const press = (key: string) => {
            const event = new KeyboardEvent("keydown", {
                key,
                bubbles: true,
                cancelable: true,
            });
            link.dispatchEvent(event);
            return event.defaultPrevented;
        };
        expect(press("Enter")).toBe(true);
        expect(open).toHaveBeenCalledWith(paper, link);
        expect(press(" ")).toBe(true);
        expect(peek).toHaveBeenCalledWith(paper, link);
        expect(press("Tab")).toBe(false);
    });
});
