// @vitest-environment jsdom
// 陈列页的全部样例在三种宽度下各画一遍：数据再怪，也只影响该写的那句话，不会让整块消失。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ask from "../../fixtures/explore/ask.json";
import { FIGURES } from "../../fixtures/figures";
import { api, type AskThread, type Block } from "../api/client";
import BlockView, { type BlockContext } from "../blocks/BlockView";
import { SAMPLES } from "../dev/blockSamples";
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

it.each(["timeline", "tree", "papers", "callout"] as const)(
    "%s 里的话能点回原文",
    async (type) => {
        const root = await draw(SAMPLES[type][0].block, 680);
        expect(root.querySelectorAll(".bk-cite")).toHaveLength(1);
        expect(root.textContent).not.toContain("[1]");
    },
);
