// @vitest-environment jsdom
// 中文界面里，逐句阅读时读屏软件念的话也是中文。

import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => localStorage.setItem("texlate-lang", "zh"));

import { makeCursor, segmentDoc, type Cursor } from "../reader/cmd/cursor";

let cursor: Cursor;
let said: string[];
const press = (key: string) =>
    document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );

beforeEach(() => {
    document.body.innerHTML = `<div id="pane" class="pane" tabindex="0" data-side="translated">
        <div class="pane-html-body"><p data-chunk="S0">甲一。 乙二。</p></div>
    </div>`;
    Element.prototype.scrollIntoView = () => {};
    const pane = document.getElementById("pane")!;
    const body = pane.querySelector(".pane-html-body")!;
    said = [];
    cursor = makeCursor({
        pane,
        body,
        sents: segmentDoc(body, "zh"),
        hooks: {
            act: (kind, detail) => {
                if (kind === "say") said.push((detail as { msg: string }).msg);
            },
        },
    });
    pane.focus();
});
afterEach(() => {
    cursor.dispose();
    document.body.innerHTML = "";
});

it("走到哪一句、选中、没有对应的句子、结束，都用中文说", () => {
    for (const key of ["v", "j", "Enter", "Enter", "t", "Escape"]) press(key);
    expect(said).toHaveLength(6);
    expect(said[0]).toBe("第1句，共2句：甲一。");
    for (const words of said) expect(words).not.toMatch(/[a-z]/i);
});
