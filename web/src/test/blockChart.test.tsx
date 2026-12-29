// @vitest-environment jsdom
// 图表共用的操作：用键盘走到一项，读数写出它；点它或按回车，把它交给所在页面。
import { afterEach, expect, it, vi } from "vitest";
import type { BarsBlock } from "../api/client";
import BlockView, { type BlockContext } from "../blocks/BlockView";
import { flush } from "./_taskkit";
import { mountToBody } from "./helpers";

const bar = (label: string, value: number, highlight = false) => ({
    label,
    value,
    group: "",
    highlight,
    cite: null,
});
const bars: BarsBlock = {
    type: "bars",
    title: "通过率",
    unit: "%",
    better: "higher",
    note: "",
    items: [bar("甲", 40), bar("乙", 62.5, true)],
};
const draw = async (block: BarsBlock, onPick: BlockContext["onPick"]) => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(680);
    mountToBody(() => (
        <BlockView block={block} context={{ papers: {}, onPick }} />
    ));
    await flush();
    return document.querySelector<HTMLElement>(".bk-plot")!;
};
const press = (el: Element, key: string) =>
    el.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );

afterEach(() => {
    vi.restoreAllMocks();
});

it("没指着任何一项时，点图不当作在问哪一项", async () => {
    const onPick = vi.fn();
    const plot = await draw(bars, onPick);
    plot.click();
    expect(onPick).not.toHaveBeenCalled();
});

it("走到一项再按回车或点击，把图名、这一项和数值交给所在页面", async () => {
    const onPick = vi.fn();
    const plot = await draw(bars, onPick);
    plot.focus();
    press(plot, "ArrowDown");
    press(plot, "ArrowDown");
    press(plot, "Enter");
    const item = { title: "通过率", name: "乙", value: "62.5%" };
    expect(onPick).toHaveBeenLastCalledWith(item);
    plot.click();
    expect(onPick).toHaveBeenCalledTimes(2);
});
