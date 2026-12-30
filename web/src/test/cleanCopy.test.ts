// @vitest-environment jsdom
// 从 PDF 里复制：平时接好断行，⇧⌘C 原样给出；没选着 PDF 里的字，⇧⌘C 归论文的命令。

import { createRoot } from "solid-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanCopies } from "../reader/pdf/cleanCopy";
import { bindCommandKeys, provideCommands } from "../ui/commands";

const written = vi.fn(async (_: string) => undefined);
const arxivLink = vi.fn();
let paper: HTMLElement;
let aside: HTMLElement;
let stop: () => void;

beforeEach(() => {
    document.body.innerHTML =
        '<div class="paper"><p>The trans-\nformer model</p></div><p>侧栏</p>';
    paper = document.querySelector(".paper")!;
    aside = document.body.lastElementChild as HTMLElement;
    vi.stubGlobal("navigator", {
        ...navigator,
        clipboard: { writeText: written },
    });
    stop = createRoot((dispose) => {
        bindCommandKeys();
        provideCommands(() => ({
            commands: [
                {
                    id: "library.link",
                    label: "复制 arXiv 链接",
                    keys: "⇧⌘C",
                    run: arxivLink,
                },
            ],
        }));
        const leave = cleanCopies(paper, (text) => text);
        return () => {
            leave();
            dispose();
        };
    });
});
afterEach(() => {
    stop();
    document.getSelection()?.removeAllRanges();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

const select = (el: Element) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = document.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
};
const press = () => {
    const e = new KeyboardEvent("keydown", {
        key: "C",
        shiftKey: true,
        metaKey: true,
        bubbles: true,
        cancelable: true,
    });
    document.body.dispatchEvent(e);
    return e;
};

it("选着 PDF 里的字按 ⇧⌘C，原样复制，不复制 arXiv 链接", () => {
    select(paper.firstElementChild!);
    expect(press().defaultPrevented).toBe(true);
    expect(written).toHaveBeenCalledWith("The trans-\nformer model");
    expect(arxivLink).not.toHaveBeenCalled();
});

it("没有选中，或选的是别处的字，⇧⌘C 还是复制 arXiv 链接", () => {
    press();
    select(aside);
    press();
    expect(arxivLink).toHaveBeenCalledTimes(2);
    expect(written).not.toHaveBeenCalled();
});

it("平常的复制接好断行", () => {
    select(paper.firstElementChild!);
    const setData = vi.fn();
    const e = new Event("copy", { bubbles: true, cancelable: true });
    Object.assign(e, { clipboardData: { setData } });
    paper.firstElementChild!.dispatchEvent(e);
    expect(setData).toHaveBeenCalledWith("text/plain", "The transformer model");
    expect(e.defaultPrevented).toBe(true);
});
